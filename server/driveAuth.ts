import express from 'express';
import crypto from 'node:crypto';

// Google Drive stays connected per browser: the refresh token from a one-time
// consent is kept in an encrypted, HttpOnly cookie, and the client trades it
// for short-lived access tokens. Without these env vars the client falls back
// to the Firebase sign-in popup.
const DRIVE_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/drive.file',
];
const DRIVE_COOKIE = 'vt_drive';
const DRIVE_STATE_COOKIE = 'vt_drive_state';
const DRIVE_COOKIE_PATH = '/api/drive';
const DRIVE_COOKIE_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

interface DriveSession {
  rt: string;
  email: string | null;
  iap: string;
}

class DriveTokenError extends Error {
  readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

function driveOAuthConfig(): {
  clientId: string;
  clientSecret: string;
  key: Buffer;
} | null {
  const clientId = process.env.DRIVE_OAUTH_CLIENT_ID?.trim();
  const clientSecret = process.env.DRIVE_OAUTH_CLIENT_SECRET?.trim();
  const sessionKey = process.env.DRIVE_SESSION_KEY?.trim();
  if (!clientId || !clientSecret || !sessionKey) return null;
  const key = Buffer.from(sessionKey, 'base64');
  if (key.length !== 32) return null;
  return { clientId, clientSecret, key };
}

function sealDriveSession(session: DriveSession, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([
    cipher.update(JSON.stringify(session), 'utf8'),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}

function openDriveSession(sealed: string, key: Buffer): DriveSession | null {
  try {
    const raw = Buffer.from(sealed, 'base64url');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      raw.subarray(0, 12)
    );
    decipher.setAuthTag(raw.subarray(12, 28));
    const data = Buffer.concat([
      decipher.update(raw.subarray(28)),
      decipher.final(),
    ]);
    const parsed = JSON.parse(data.toString('utf8')) as Partial<DriveSession>;
    if (typeof parsed.rt !== 'string' || typeof parsed.iap !== 'string') {
      return null;
    }
    return { rt: parsed.rt, email: parsed.email ?? null, iap: parsed.iap };
  } catch {
    return null;
  }
}

function readCookie(req: express.Request, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1 && part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

// Set by IAP on Cloud Run; empty when running locally or in AI Studio.
function iapUserEmail(req: express.Request): string {
  return (req.get('x-goog-authenticated-user-email') ?? '')
    .replace(/^accounts\.google\.com:/, '')
    .toLowerCase();
}

function driveCookieOptions(
  req: express.Request,
  maxAge = DRIVE_COOKIE_MAX_AGE_MS
): express.CookieOptions {
  return {
    httpOnly: true,
    secure: req.secure,
    sameSite: 'lax',
    path: DRIVE_COOKIE_PATH,
    maxAge,
  };
}

function readDriveSession(
  req: express.Request,
  key: Buffer
): DriveSession | null {
  const sealed = readCookie(req, DRIVE_COOKIE);
  const session = sealed ? openDriveSession(sealed, key) : null;
  // A cookie only works for the IAP user who connected it.
  if (!session || (session.iap && session.iap !== iapUserEmail(req))) {
    return null;
  }
  return session;
}

async function googleTokenRequest(params: Record<string, string>): Promise<{
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  id_token?: string;
}> {
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const data = (await resp.json()) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
    id_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!resp.ok || !data.access_token) {
    throw new DriveTokenError(
      data.error_description ||
        data.error ||
        `Token request failed (${resp.status})`,
      data.error
    );
  }
  return {
    access_token: data.access_token,
    expires_in: data.expires_in ?? 3600,
    refresh_token: data.refresh_token,
    id_token: data.id_token,
  };
}

// The ID token comes straight from Google's token endpoint over TLS, so its
// claims can be read without verifying the signature.
function emailFromIdToken(idToken?: string): string | null {
  try {
    const payload = JSON.parse(
      Buffer.from(idToken?.split('.')[1] ?? '', 'base64url').toString('utf8')
    ) as { email?: string };
    return payload.email ?? null;
  } catch {
    return null;
  }
}

function driveCallbackPage(connected: boolean): string {
  const message = connected
    ? 'Google Drive connected. You can close this window.'
    : 'Google Drive sign-in did not complete. Close this window and try again.';
  // Google's sign-in pages sever window.opener, so report back over a
  // same-origin BroadcastChannel instead of postMessage.
  return `<!doctype html><meta charset="utf-8"><title>VeloTrace</title><p style="font:14px system-ui,sans-serif;margin:2rem">${message}</p><script>try{new BroadcastChannel('velotrace-drive').postMessage(${JSON.stringify(
    connected ? 'connected' : 'failed'
  )})}catch(e){}window.close();</script>`;
}

export const driveRouter = express.Router();

driveRouter.get('/api/drive/login', (req, res) => {
  const cfg = driveOAuthConfig();
  if (!cfg) {
    res.status(501).send('Google Drive sign-in is not configured.');
    return;
  }
  const state = crypto.randomBytes(16).toString('base64url');
  res.cookie(
    DRIVE_STATE_COOKIE,
    state,
    driveCookieOptions(req, 10 * 60 * 1000)
  );
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: `${req.protocol}://${req.get('host')}/api/drive/callback`,
    response_type: 'code',
    scope: DRIVE_SCOPES.join(' '),
    // Offline access + forced consent guarantees a refresh token.
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  const iapEmail = iapUserEmail(req);
  if (iapEmail) params.set('login_hint', iapEmail);
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
});

driveRouter.get('/api/drive/callback', async (req, res) => {
  const cfg = driveOAuthConfig();
  const expectedState = readCookie(req, DRIVE_STATE_COOKIE);
  res.clearCookie(DRIVE_STATE_COOKIE, { path: DRIVE_COOKIE_PATH });
  res.set('Cache-Control', 'no-store');

  const code = typeof req.query.code === 'string' ? req.query.code : '';
  if (!cfg || !code || !expectedState || req.query.state !== expectedState) {
    res.status(400).type('html').send(driveCallbackPage(false));
    return;
  }

  try {
    const tokens = await googleTokenRequest({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: `${req.protocol}://${req.get('host')}/api/drive/callback`,
      grant_type: 'authorization_code',
    });
    if (!tokens.refresh_token) {
      throw new DriveTokenError('Google did not return a refresh token.');
    }
    const session: DriveSession = {
      rt: tokens.refresh_token,
      email: emailFromIdToken(tokens.id_token),
      iap: iapUserEmail(req),
    };
    res.cookie(
      DRIVE_COOKIE,
      sealDriveSession(session, cfg.key),
      driveCookieOptions(req)
    );
    res.type('html').send(driveCallbackPage(true));
  } catch (err: unknown) {
    console.error('Drive OAuth callback failed:', err);
    res.status(502).type('html').send(driveCallbackPage(false));
  }
});

driveRouter.post('/api/drive/token', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const cfg = driveOAuthConfig();
  if (!cfg) {
    res.status(501).json({ error: 'Google Drive sign-in is not configured.' });
    return;
  }
  const session = readDriveSession(req, cfg.key);
  if (!session) {
    res.clearCookie(DRIVE_COOKIE, { path: DRIVE_COOKIE_PATH });
    res.status(401).json({ error: 'Google Drive is not connected.' });
    return;
  }

  try {
    const tokens = await googleTokenRequest({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: session.rt,
      grant_type: 'refresh_token',
    });
    // Slide the expiry so a browser in regular use stays connected.
    res.cookie(
      DRIVE_COOKIE,
      sealDriveSession(session, cfg.key),
      driveCookieOptions(req)
    );
    res.json({
      accessToken: tokens.access_token,
      expiresIn: tokens.expires_in,
      email: session.email,
    });
  } catch (err: unknown) {
    if (err instanceof DriveTokenError && err.code === 'invalid_grant') {
      // Revoked, expired or otherwise unusable: make the user reconnect.
      res.clearCookie(DRIVE_COOKIE, { path: DRIVE_COOKIE_PATH });
      res.status(401).json({ error: 'Google Drive access expired.' });
      return;
    }
    console.error('Drive token refresh failed:', err);
    res.status(502).json({ error: 'Could not refresh Google Drive access.' });
  }
});

// Forgets this browser only; other browsers stay connected. Access can be
// revoked everywhere from the Google Account permissions page.
driveRouter.post('/api/drive/logout', (_req, res) => {
  res.clearCookie(DRIVE_COOKIE, { path: DRIVE_COOKIE_PATH });
  res.status(204).end();
});
