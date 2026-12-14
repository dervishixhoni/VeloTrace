import express from 'express';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_MAPS_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'google.com',
  'www.google.com',
  'maps.google.com',
]);

function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (
      normalized === '::' ||
      normalized === '::1' ||
      normalized.startsWith('fe80:') ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('::ffff:127.') ||
      normalized.startsWith('::ffff:10.') ||
      normalized.startsWith('::ffff:169.254.') ||
      normalized.startsWith('::ffff:192.168.')
    ) {
      return true;
    }
    return false;
  }

  return true;
}

function isAllowedGoogleMapsHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, '');
  if (ALLOWED_MAPS_HOSTS.has(lower)) return true;
  // Allow official country Google Maps domains like maps.google.co.uk, www.google.de, etc.
  if (/^(www\.|maps\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(lower)) {
    return true;
  }
  return false;
}

async function assertSafeGoogleMapsUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS Google Maps URLs are supported.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }

  const host = parsed.hostname;
  if (!isAllowedGoogleMapsHostname(host)) {
    throw new Error('Only official Google Maps links are supported.');
  }

  if (net.isIP(host)) {
    throw new Error('Direct IP hosts are not allowed.');
  }

  const resolved = await dns.lookup(host, { all: true });
  if (!resolved.length) {
    throw new Error('Could not resolve host.');
  }
  for (const record of resolved) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('Blocked destination address.');
    }
  }

  return parsed;
}

async function resolveGoogleMapsShortlink(startUrl: string): Promise<string> {
  let currentUrl = (await assertSafeGoogleMapsUrl(startUrl)).toString();
  const maxRedirects = 6;

  for (let hop = 0; hop < maxRedirects; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    try {
      const response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'VeloTrace-Route-Importer/1.0',
          Accept: 'text/html,application/xhtml+xml',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) break;
        const nextUrl = new URL(location, currentUrl).toString();
        const validatedNext = await assertSafeGoogleMapsUrl(nextUrl);
        currentUrl = validatedNext.toString();
        continue;
      }

      // Check for canonical/og:url/meta refresh inside shortlink HTML fallback
      if (
        response.ok &&
        (new URL(currentUrl).hostname.includes('goo.gl') ||
          currentUrl.includes('consent.google.com'))
      ) {
        const html = await response.text();
        const canonicalMatch =
          html.match(
            /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i
          ) ??
          html.match(
            /<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i
          );
        if (canonicalMatch?.[1]) {
          const candidate = await assertSafeGoogleMapsUrl(canonicalMatch[1]);
          return candidate.toString();
        }
      }

      return currentUrl;
    } finally {
      clearTimeout(timer);
    }
  }

  return currentUrl;
}

let googleElevationRestDenied = false;

const ELEVATION_CACHE_MAX = 25000;
const elevationCache = new Map<string, number>();

function cacheKeyForCoord(pt: { lat: number; lng: number }): string {
  return `${pt.lat.toFixed(4)},${pt.lng.toFixed(4)}`;
}

function setCachedElevation(key: string, value: number): void {
  if (elevationCache.size >= ELEVATION_CACHE_MAX) {
    const oldestKey = elevationCache.keys().next().value;
    if (oldestKey !== undefined) {
      elevationCache.delete(oldestKey);
    }
  }
  elevationCache.set(key, value);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function interpolateMissingElevations(values: Array<number | null>): number[] {
  const firstValid = values.find((v) => v !== null) ?? 0;
  let last = firstValid;
  return values.map((val, idx) => {
    if (val !== null) {
      last = val;
      return val;
    }
    let next = last;
    for (let j = idx + 1; j < values.length; j += 1) {
      if (values[j] !== null) {
        next = values[j] as number;
        break;
      }
    }
    return (last + next) / 2;
  });
}

// Serialize and space outbound Open-Meteo calls to avoid burst 429 rate limits
let openMeteoQueue: Promise<void> = Promise.resolve();
let lastOpenMeteoCallAt = 0;

function runWithOpenMeteoPacing<T>(task: () => Promise<T>): Promise<T> {
  const scheduled = openMeteoQueue.then(async () => {
    const elapsed = Date.now() - lastOpenMeteoCallAt;
    if (elapsed < 280) {
      await sleep(280 - elapsed);
    }
    lastOpenMeteoCallAt = Date.now();
    return task();
  });
  openMeteoQueue = scheduled.then(
    () => undefined,
    () => undefined
  );
  return scheduled;
}

async function fetchGoogleElevationChunks(
  locations: Array<{ lat: number; lng: number }>,
  apiKey: string
): Promise<number[] | null> {
  if (googleElevationRestDenied) return null;

  const elevations: number[] = [];
  const chunkSize = 250;

  for (let i = 0; i < locations.length; i += chunkSize) {
    const chunk = locations.slice(i, i + chunkSize);
    const encodedLocs = chunk
      .map((pt) => `${pt.lat.toFixed(6)},${pt.lng.toFixed(6)}`)
      .join('|');
    const params = new URLSearchParams({
      locations: encodedLocs,
      key: apiKey,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const resp = await fetch(
        `https://maps.googleapis.com/maps/api/elevation/json?${params.toString()}`,
        { method: 'GET', signal: controller.signal }
      );
      const data = (await resp.json()) as {
        status?: string;
        results?: Array<{ elevation?: number }>;
      };

      if (data.status === 'OK' && Array.isArray(data.results)) {
        const parsed = chunk.map((_, idx) => {
          const val = data.results?.[idx]?.elevation;
          return typeof val === 'number' && Number.isFinite(val) ? val : null;
        });
        elevations.push(...interpolateMissingElevations(parsed));
      } else if (
        data.status === 'REQUEST_DENIED' ||
        data.status === 'OVER_DAILY_LIMIT'
      ) {
        googleElevationRestDenied = true;
        return null;
      } else {
        return null;
      }
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return elevations;
}

async function fetchCopernicusElevationChunks(
  locations: Array<{ lat: number; lng: number }>
): Promise<number[]> {
  const rawValues: Array<number | null> = [];
  const chunkSize = 100;

  for (let i = 0; i < locations.length; i += chunkSize) {
    const chunk = locations.slice(i, i + chunkSize);
    const lats = chunk.map((pt) => pt.lat.toFixed(6)).join(',');
    const lngs = chunk.map((pt) => pt.lng.toFixed(6)).join(',');

    let chunkResult: Array<number | null> | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) {
        await sleep(900);
      }
      chunkResult = await runWithOpenMeteoPacing(async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const resp = await fetch(
            `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`,
            { method: 'GET', signal: controller.signal }
          );
          if (resp.status === 429) {
            return null;
          }
          if (!resp.ok) {
            throw new Error(`Elevation DEM error (${resp.status})`);
          }
          const data = (await resp.json()) as { elevation?: unknown };
          if (!Array.isArray(data.elevation)) {
            throw new Error('Unexpected elevation payload.');
          }
          const elevationArr: unknown[] = data.elevation;
          return chunk.map((_, k) => {
            const raw = elevationArr[k];
            if (raw === null || raw === undefined) return null;
            const v = Number(raw);
            return Number.isFinite(v) ? v : null;
          });
        } finally {
          clearTimeout(timer);
        }
      });

      if (chunkResult !== null) break;
    }

    if (chunkResult === null) {
      throw new Error('Elevation DEM error (429)');
    }
    rawValues.push(...chunkResult);
  }

  return interpolateMissingElevations(rawValues);
}

async function fetchOpenElevationChunks(
  locations: Array<{ lat: number; lng: number }>
): Promise<number[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch('https://api.open-elevation.com/api/v1/lookup', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        locations: locations.map((pt) => ({
          latitude: Number(pt.lat.toFixed(6)),
          longitude: Number(pt.lng.toFixed(6)),
        })),
      }),
    });
    if (!resp.ok) {
      throw new Error(`Open-Elevation error (${resp.status})`);
    }
    const data = (await resp.json()) as {
      results?: Array<{ elevation?: number | null }>;
    };
    if (!Array.isArray(data.results)) {
      throw new Error('Unexpected Open-Elevation payload.');
    }
    const parsed = locations.map((_, idx) => {
      const raw = data.results?.[idx]?.elevation;
      if (raw === null || raw === undefined) return null;
      const v = Number(raw);
      return Number.isFinite(v) ? v : null;
    });
    return interpolateMissingElevations(parsed);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOpenTopoDataChunks(
  locations: Array<{ lat: number; lng: number }>
): Promise<number[]> {
  const rawValues: Array<number | null> = [];
  const chunkSize = 100;

  for (let i = 0; i < locations.length; i += chunkSize) {
    const chunk = locations.slice(i, i + chunkSize);
    const locsParam = chunk
      .map((pt) => `${pt.lat.toFixed(6)},${pt.lng.toFixed(6)}`)
      .join('|');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const resp = await fetch(
        `https://api.opentopodata.org/v1/srtm30m?locations=${locsParam}`,
        { method: 'GET', signal: controller.signal }
      );
      if (!resp.ok) {
        throw new Error(`OpenTopoData error (${resp.status})`);
      }
      const data = (await resp.json()) as {
        results?: Array<{ elevation?: number | null }>;
      };
      if (!Array.isArray(data.results)) {
        throw new Error('Unexpected OpenTopoData payload.');
      }
      chunk.forEach((_, idx) => {
        const raw = data.results?.[idx]?.elevation;
        if (raw === null || raw === undefined) {
          rawValues.push(null);
        } else {
          const v = Number(raw);
          rawValues.push(Number.isFinite(v) ? v : null);
        }
      });
    } finally {
      clearTimeout(timer);
    }
    if (i + chunkSize < locations.length) {
      await sleep(1050);
    }
  }

  return interpolateMissingElevations(rawValues);
}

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

async function createServer() {
  const app = express();
  // Cloud Run terminates TLS; trust X-Forwarded-Proto so req.secure and
  // req.protocol reflect the public https URL.
  app.set('trust proxy', true);
  app.use(express.json({ limit: '128kb' }));

  app.post('/api/elevation', async (req, res) => {
    const rawLocations = req.body?.locations;
    if (
      !Array.isArray(rawLocations) ||
      rawLocations.length === 0 ||
      rawLocations.length > 650
    ) {
      res.status(400).json({ error: 'Provide between 1 and 650 locations.' });
      return;
    }

    const validLocations: Array<{ lat: number; lng: number }> = [];
    for (const item of rawLocations) {
      const lat = Number(item?.lat);
      const lng = Number(item?.lng);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        res.status(400).json({ error: 'Invalid coordinate in locations.' });
        return;
      }
      validLocations.push({ lat, lng });
    }

    try {
      const result: number[] = new Array(validLocations.length);
      const missingIndices: number[] = [];
      const missingCoords: Array<{ lat: number; lng: number }> = [];
      const missingKeys: string[] = [];

      validLocations.forEach((pt, idx) => {
        const key = cacheKeyForCoord(pt);
        const cached = elevationCache.get(key);
        if (cached !== undefined) {
          result[idx] = cached;
        } else {
          missingIndices.push(idx);
          missingCoords.push(pt);
          missingKeys.push(key);
        }
      });

      if (missingCoords.length === 0) {
        res.json({ elevations: result, source: 'cache' });
        return;
      }

      const mapsKey = process.env.VITE_GOOGLE_MAPS_API_KEY?.trim();
      let fetchedMissing: number[] | null = null;
      let source = 'copernicus-dem';

      if (mapsKey && !googleElevationRestDenied) {
        fetchedMissing = await fetchGoogleElevationChunks(
          missingCoords,
          mapsKey
        );
        if (fetchedMissing) {
          source = 'google';
        }
      }

      if (!fetchedMissing) {
        try {
          fetchedMissing = await fetchCopernicusElevationChunks(missingCoords);
          source = 'copernicus-dem';
        } catch {
          try {
            fetchedMissing = await fetchOpenElevationChunks(missingCoords);
            source = 'open-elevation';
          } catch {
            fetchedMissing = await fetchOpenTopoDataChunks(missingCoords);
            source = 'opentopodata';
          }
        }
      }

      missingIndices.forEach((origIdx, k) => {
        const ele = fetchedMissing![k] ?? 0;
        result[origIdx] = ele;
        setCachedElevation(missingKeys[k], ele);
      });

      res.json({ elevations: result, source });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to fetch elevation data.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/resolve-maps-url', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl || rawUrl.length > 2048) {
      res
        .status(400)
        .json({ error: 'Please provide a valid Google Maps URL.' });
      return;
    }

    try {
      const validated = await assertSafeGoogleMapsUrl(rawUrl);
      const needsExpansion =
        validated.hostname === 'maps.app.goo.gl' ||
        validated.hostname === 'goo.gl' ||
        validated.pathname.startsWith('/maps/d/');

      if (!needsExpansion) {
        res.json({ resolvedUrl: validated.toString() });
        return;
      }

      const resolvedUrl = await resolveGoogleMapsShortlink(
        validated.toString()
      );
      res.json({ resolvedUrl });
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to resolve Google Maps URL.';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/drive/login', (req, res) => {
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

  app.get('/api/drive/callback', async (req, res) => {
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

  app.post('/api/drive/token', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const cfg = driveOAuthConfig();
    if (!cfg) {
      res
        .status(501)
        .json({ error: 'Google Drive sign-in is not configured.' });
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
  app.post('/api/drive/logout', (_req, res) => {
    res.clearCookie(DRIVE_COOKIE, { path: DRIVE_COOKIE_PATH });
    res.status(204).end();
  });

  type AiDifficulty = 'Easy' | 'Moderate' | 'Challenging' | 'Very Hard';

  function aiProviderConfig(): {
    apiKey: string;
    baseUrl: string;
    model: string;
  } | null {
    const apiKey = process.env.AI_API_KEY?.trim();
    const baseUrlRaw = process.env.AI_BASE_URL?.trim();
    const model = process.env.AI_MODEL?.trim();
    if (!apiKey || !baseUrlRaw || !model) {
      return null;
    }
    try {
      const parsed = new URL(baseUrlRaw);
      if (
        (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
        parsed.username ||
        parsed.password
      ) {
        return null;
      }
      return {
        apiKey,
        baseUrl: baseUrlRaw.replace(/\/+$/, ''),
        model,
      };
    } catch {
      return null;
    }
  }

  function inferDifficultyFallback(
    distanceMeters: number,
    elevationGainMeters: number,
    maxGradePercent: number
  ): AiDifficulty {
    const km = distanceMeters / 1000;
    if (km >= 90 || elevationGainMeters >= 1600 || maxGradePercent >= 14) {
      return 'Very Hard';
    }
    if (km >= 50 || elevationGainMeters >= 850 || maxGradePercent >= 9.5) {
      return 'Challenging';
    }
    if (km >= 22 || elevationGainMeters >= 300 || maxGradePercent >= 5.5) {
      return 'Moderate';
    }
    return 'Easy';
  }

  function parseAiAnalysisContent(
    rawText: string,
    fallbackDifficulty: AiDifficulty,
    modelName: string
  ) {
    const cleaned = rawText.trim();
    const fencedMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const jsonCandidate = fencedMatch ? fencedMatch[1].trim() : cleaned;
    const braceStart = jsonCandidate.indexOf('{');
    const braceEnd = jsonCandidate.lastIndexOf('}');

    if (braceStart !== -1 && braceEnd > braceStart) {
      try {
        const parsed = JSON.parse(
          jsonCandidate.slice(braceStart, braceEnd + 1)
        ) as Record<string, unknown>;
        const difficulty: AiDifficulty =
          parsed.difficulty === 'Easy' ||
          parsed.difficulty === 'Moderate' ||
          parsed.difficulty === 'Challenging' ||
          parsed.difficulty === 'Very Hard'
            ? parsed.difficulty
            : fallbackDifficulty;
        const summary =
          typeof parsed.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim().slice(0, 600)
            : '';
        const terrainNotes =
          typeof parsed.terrainNotes === 'string' && parsed.terrainNotes.trim()
            ? parsed.terrainNotes.trim().slice(0, 450)
            : '';
        const pacingTips = Array.isArray(parsed.pacingTips)
          ? parsed.pacingTips
              .filter(
                (item): item is string =>
                  typeof item === 'string' && item.trim().length > 0
              )
              .map((item) => item.trim().slice(0, 220))
              .slice(0, 4)
          : [];

        if (summary) {
          return {
            difficulty,
            summary,
            terrainNotes:
              terrainNotes ||
              'Inspect the elevation profile for steeper gradient sections along the route.',
            pacingTips,
            model: modelName,
            analyzedAt: new Date().toISOString(),
          };
        }
      } catch {
        // Fall through to prose extraction
      }
    }

    const plainText = cleaned.replace(/```[\s\S]*?```/g, '').trim();
    if (!plainText) {
      throw new Error('The AI provider returned an empty response.');
    }
    return {
      difficulty: fallbackDifficulty,
      summary: plainText.slice(0, 600),
      terrainNotes:
        'Review the elevation profile and climb markers before riding.',
      pacingTips: [] as string[],
      model: modelName,
      analyzedAt: new Date().toISOString(),
    };
  }

  app.get('/api/ai/status', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ enabled: Boolean(aiProviderConfig()) });
  });

  app.post('/api/ai/analyze-route', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const cfg = aiProviderConfig();
    if (!cfg) {
      res.status(404).json({ error: 'AI route analysis is not configured.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const routeName =
      typeof body.routeName === 'string' && body.routeName.trim()
        ? body.routeName.trim().slice(0, 120)
        : 'Saved Route';
    const travelMode = body.travelMode === 'DRIVING' ? 'DRIVING' : 'WALKING';
    const loopToStart = Boolean(body.loopToStart);
    const unitSystem = body.unitSystem === 'imperial' ? 'imperial' : 'metric';

    const distanceMeters = Number(body.distanceMeters);
    const elevationGainMeters = Number(body.elevationGainMeters);
    const elevationLossMeters = Number(body.elevationLossMeters);
    const minElevationMeters = Number(body.minElevationMeters);
    const maxElevationMeters = Number(body.maxElevationMeters);
    const maxGradePercent = Number(body.maxGradePercent);
    const avgGradePercent = Number(body.avgGradePercent);
    const waypointCount = Number(body.waypointCount);
    const directSegmentCount = Number(body.directSegmentCount ?? 0);

    if (
      !Number.isFinite(distanceMeters) ||
      distanceMeters <= 0 ||
      distanceMeters > 2000000 ||
      !Number.isFinite(elevationGainMeters) ||
      elevationGainMeters < 0 ||
      !Number.isFinite(elevationLossMeters) ||
      elevationLossMeters < 0 ||
      !Number.isFinite(minElevationMeters) ||
      !Number.isFinite(maxElevationMeters) ||
      !Number.isFinite(maxGradePercent) ||
      !Number.isFinite(avgGradePercent) ||
      !Number.isInteger(waypointCount) ||
      waypointCount < 2 ||
      waypointCount > 200 ||
      !Number.isInteger(directSegmentCount) ||
      directSegmentCount < 0 ||
      directSegmentCount > 200
    ) {
      res.status(400).json({ error: 'Invalid route metrics provided.' });
      return;
    }

    const waypointLabels = Array.isArray(body.waypointLabels)
      ? body.waypointLabels
          .filter((l): l is string => typeof l === 'string' && l.trim().length > 0)
          .map((l) => l.trim().slice(0, 60))
          .slice(0, 20)
      : [];

    const distText =
      unitSystem === 'imperial'
        ? `${(distanceMeters / 1609.344).toFixed(1)} mi`
        : `${(distanceMeters / 1000).toFixed(1)} km`;
    const eleUnit = unitSystem === 'imperial' ? 'ft' : 'm';
    const toUnitEle = (m: number) =>
      unitSystem === 'imperial' ? Math.round(m * 3.28084) : Math.round(m);

    const routeMetricsPrompt = [
      `Route name: ${routeName}`,
      `Routing profile: ${travelMode === 'WALKING' ? 'Walk / Path (includes trails/footpaths)' : 'Drive / Road'}`,
      `Route shape: ${loopToStart ? 'Loop returning to start' : 'Point-to-point'}`,
      `Distance: ${distText}`,
      `Elevation gain: +${toUnitEle(elevationGainMeters)} ${eleUnit}, loss: -${toUnitEle(elevationLossMeters)} ${eleUnit}`,
      `Elevation range: ${toUnitEle(minElevationMeters)} ${eleUnit} to ${toUnitEle(maxElevationMeters)} ${eleUnit}`,
      `Climbing grade: avg ${avgGradePercent.toFixed(1)}%, max ${maxGradePercent.toFixed(1)}%`,
      `Waypoints: ${waypointCount} total, ${directSegmentCount} direct straight-line off-road segment(s)`,
      waypointLabels.length > 0
        ? `Stop names: ${waypointLabels.join(' -> ')}`
        : null,
    ]
      .filter(Boolean)
      .join('\n');

    const endpoint = cfg.baseUrl.endsWith('/chat/completions')
      ? cfg.baseUrl
      : `${cfg.baseUrl}/chat/completions`;
    // Models that think first spend max_tokens on thinking and return no
    // answer, so ask OpenRouter to skip thinking where the model allows it.
    const isOpenRouter = new URL(cfg.baseUrl).hostname === 'openrouter.ai';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);

    try {
      const upstream = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
          'X-Title': 'VeloTrace',
        },
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0.3,
          max_tokens: 600,
          ...(isOpenRouter ? { reasoning: { enabled: false } } : {}),
          messages: [
            {
              role: 'system',
              content:
                'You are an experienced cycling route analyst. Given route telemetry, respond ONLY with valid JSON (no markdown fences if possible) matching this schema: {"difficulty":"Easy"|"Moderate"|"Challenging"|"Very Hard","summary":"2-3 concise sentences describing overall ride character, distance, and climbing load","terrainNotes":"1-2 sentences on gradient steepness, elevation spread, and any direct off-road trail segments","pacingTips":["2 to 4 short actionable riding tips"]}. Be factual, practical, and grounded strictly in the provided numbers. Check whether direct off-road segments make up a significant part of the route, judging by how many of the segments between waypoints are direct; do not analyze them any further. If they are significant, make one of the pacingTips a reminder to check the weather and rainfall in the days before the ride, because recent rain can leave those sections muddy.',
            },
            {
              role: 'user',
              content: routeMetricsPrompt,
            },
          ],
        }),
      });

      if (upstream.status === 429) {
        res.status(429).json({
          error:
            'The configured AI model is temporarily rate-limited. Please try again in a moment.',
        });
        return;
      }

      if (!upstream.ok) {
        const statusMsg =
          upstream.status === 401 || upstream.status === 403
            ? 'AI provider authentication failed. Verify AI_API_KEY and AI_MODEL.'
            : `AI provider returned status ${upstream.status}.`;
        res.status(502).json({ error: statusMsg });
        return;
      }

      const payload = (await upstream.json()) as {
        model?: string;
        choices?: Array<{
          message?: {
            content?: string | Array<{ type?: string; text?: string }>;
          };
        }>;
      };

      const rawContent = payload.choices?.[0]?.message?.content;
      const contentText =
        typeof rawContent === 'string'
          ? rawContent
          : Array.isArray(rawContent)
            ? rawContent
                .map((part) => (typeof part?.text === 'string' ? part.text : ''))
                .join('')
            : '';

      const fallbackDifficulty = inferDifficultyFallback(
        distanceMeters,
        elevationGainMeters,
        maxGradePercent
      );
      const analysis = parseAiAnalysisContent(
        contentText,
        fallbackDifficulty,
        typeof payload.model === 'string' && payload.model.trim()
          ? payload.model.trim()
          : cfg.model
      );

      res.json({ analysis });
    } catch (err: unknown) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      res.status(502).json({
        error: isAbort
          ? 'AI route analysis timed out. Please try again.'
          : 'Unable to reach the configured AI provider.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    // Inject the Maps key at serve time so it only lives in the runtime
    // environment (Secret Manager on Cloud Run), never in the built bundle.
    const mapsKey = process.env.VITE_GOOGLE_MAPS_API_KEY?.trim() ?? '';
    const indexHtml = (
      await fs.readFile(path.join(distDir, 'index.html'), 'utf8')
    ).replace(
      '</head>',
      `<script>window.__MAPS_API_KEY__=${JSON.stringify(mapsKey).replace(/</g, '\\u003c')};</script></head>`
    );
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      res.type('html').send(indexHtml);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr =
      process.env.DISABLE_HMR === 'true' || Boolean(process.env.APPLET_ID);
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(disableHmr ? { hmr: false } : {}),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
