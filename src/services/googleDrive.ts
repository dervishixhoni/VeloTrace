import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { SavedRoute } from '../types/route';

const SCOPES = ['https://www.googleapis.com/auth/drive.file'];
const VELOTRACE_FOLDER_NAME = 'VeloTrace Routes';
const DRIVE_CHANNEL = 'velotrace-drive';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
SCOPES.forEach((scope) => provider.addScope(scope));

let isSigningIn = false;
let cachedAccessToken: string | null = null;

// 'server': the backend keeps a refresh token for this browser in an encrypted
// cookie, so Drive stays connected across reloads. 'firebase': popup-only
// fallback where the backend has no OAuth client configured (AI Studio).
let authMode: 'server' | 'firebase' = 'firebase';

export interface DriveUser {
  email: string | null;
}

export class DriveAuthExpiredError extends Error {
  constructor(
    message = 'Your Google Drive session expired. Please sign in again.'
  ) {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

type ServerTokenResult =
  | { status: 'connected'; user: DriveUser; accessToken: string }
  | { status: 'disconnected' }
  | { status: 'unavailable' };

async function requestServerToken(): Promise<ServerTokenResult> {
  let res: Response;
  try {
    res = await fetch('/api/drive/token', { method: 'POST' });
  } catch {
    return { status: 'disconnected' };
  }
  if (res.status === 404 || res.status === 501)
    return { status: 'unavailable' };
  if (!res.ok) return { status: 'disconnected' };
  const data = (await res.json()) as {
    accessToken: string;
    email: string | null;
  };
  cachedAccessToken = data.accessToken;
  return {
    status: 'connected',
    user: { email: data.email },
    accessToken: data.accessToken,
  };
}

export function initAuth(
  onAuthSuccess?: (user: DriveUser, token: string) => void,
  onAuthFailure?: (user: DriveUser | null) => void
) {
  let disposed = false;
  let unsubscribeFirebase: (() => void) | undefined;

  void requestServerToken().then((result) => {
    if (disposed) return;
    if (result.status === 'unavailable') {
      unsubscribeFirebase = onAuthStateChanged(auth, (user) => {
        if (user) {
          if (cachedAccessToken) {
            onAuthSuccess?.(user, cachedAccessToken);
          } else if (!isSigningIn) {
            cachedAccessToken = null;
            onAuthFailure?.(user);
          }
        } else {
          cachedAccessToken = null;
          onAuthFailure?.(null);
        }
      });
      return;
    }
    authMode = 'server';
    if (result.status === 'connected') {
      onAuthSuccess?.(result.user, result.accessToken);
    } else {
      onAuthFailure?.(null);
    }
  });

  // Picks up a sign-in that finished after googleSignIn() already gave up.
  const channel = new BroadcastChannel(DRIVE_CHANNEL);
  channel.onmessage = (event) => {
    if (event.data !== 'connected' || isSigningIn || disposed) return;
    void requestServerToken().then((result) => {
      if (!disposed && result.status === 'connected') {
        onAuthSuccess?.(result.user, result.accessToken);
      }
    });
  };

  return () => {
    disposed = true;
    channel.close();
    unsubscribeFirebase?.();
  };
}

function serverSignIn(): Promise<{ user: DriveUser; accessToken: string }> {
  // Must run synchronously inside the click handler or the popup is blocked.
  const popup = window.open(
    '/api/drive/login',
    'velotrace-drive-signin',
    'popup,width=520,height=700'
  );
  if (!popup) {
    return Promise.reject(
      new Error('Allow pop-ups for this site to connect Google Drive.')
    );
  }

  isSigningIn = true;
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel(DRIVE_CHANNEL);
    let settled = false;

    const settle = async () => {
      if (settled) return;
      settled = true;
      channel.close();
      window.removeEventListener('focus', onFocus);
      const result = await requestServerToken();
      isSigningIn = false;
      if (result.status === 'connected') {
        resolve({ user: result.user, accessToken: result.accessToken });
      } else {
        reject(new Error('Google Drive sign-in was not completed.'));
      }
    };

    // Google's pages sever the popup from this window, so popup.closed can't
    // be trusted. Coming back to this window ends the attempt instead; the
    // short delay lets the popup's success message arrive first.
    const onFocus = () => {
      window.setTimeout(() => void settle(), 600);
    };

    channel.onmessage = () => void settle();
    window.addEventListener('focus', onFocus);
  });
}

export async function googleSignIn(): Promise<{
  user: DriveUser;
  accessToken: string;
}> {
  if (authMode === 'server') return serverSignIn();
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to get Google Drive access token.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getAccessToken(): string | null {
  return cachedAccessToken;
}

export async function logout(): Promise<void> {
  cachedAccessToken = null;
  if (authMode === 'server') {
    await fetch('/api/drive/logout', { method: 'POST' }).catch(() => undefined);
    return;
  }
  await auth.signOut();
}

export function sanitizeRouteBaseName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'velotrace-route';
}

interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  appProperties?: Record<string, string>;
}

async function driveFetch(
  url: string,
  token: string,
  init: RequestInit = {}
): Promise<Response> {
  const send = (bearer: string) =>
    fetch(url, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${bearer}`,
      },
    });

  let res = await send(token);

  // Access tokens last an hour; in server mode a fresh one is minted from the
  // stored refresh token without involving the user.
  if (res.status === 401 && authMode === 'server') {
    const refreshed = await requestServerToken();
    if (refreshed.status === 'connected') {
      res = await send(refreshed.accessToken);
    }
  }

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthExpiredError();
  }

  return res;
}

async function findVeloTraceFolderId(token: string): Promise<string | null> {
  const q = `name = '${VELOTRACE_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    q
  )}&fields=files(id,name)&spaces=drive&pageSize=10`;
  const res = await driveFetch(url, token);
  if (!res.ok) {
    throw new Error('Could not query Google Drive folders.');
  }
  const data = (await res.json()) as { files?: DriveFileMeta[] };
  return data.files?.[0]?.id ?? null;
}

async function ensureVeloTraceFolderId(token: string): Promise<string> {
  const existing = await findVeloTraceFolderId(token);
  if (existing) return existing;

  const res = await driveFetch(
    'https://www.googleapis.com/drive/v3/files',
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: VELOTRACE_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }
  );
  if (!res.ok) {
    throw new Error(
      'Failed to create VeloTrace Routes folder in Google Drive.'
    );
  }
  const created = (await res.json()) as DriveFileMeta;
  return created.id;
}

function buildMultipartBody(
  metadata: Record<string, unknown>,
  content: string,
  contentType: string
): { body: string; boundary: string } {
  const boundary = `velotrace_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 9)}`;
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    `Content-Type: ${contentType}`,
    '',
    content,
    `--${boundary}--`,
  ].join('\r\n');
  return { body, boundary };
}

async function uploadOrUpdateDriveFile(params: {
  token: string;
  fileId?: string;
  folderId: string;
  fileName: string;
  mimeType: string;
  content: string;
  appProperties: Record<string, string>;
}): Promise<DriveFileMeta> {
  const {
    token,
    fileId,
    folderId,
    fileName,
    mimeType,
    content,
    appProperties,
  } = params;

  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType,
    appProperties,
    ...(fileId ? {} : { parents: [folderId] }),
  };

  const { body, boundary } = buildMultipartBody(metadata, content, mimeType);
  const endpoint = fileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        fileId
      )}?uploadType=multipart&fields=id,name,mimeType,modifiedTime,appProperties`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,appProperties';

  const res = await driveFetch(endpoint, token, {
    method: fileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `Google Drive save failed (${res.status}). ${errText.slice(0, 120)}`
    );
  }

  return (await res.json()) as DriveFileMeta;
}

function normalizeAiAnalysis(
  raw: unknown
): SavedRoute['aiAnalysis'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const difficulty =
    obj.difficulty === 'Easy' ||
    obj.difficulty === 'Moderate' ||
    obj.difficulty === 'Challenging' ||
    obj.difficulty === 'Very Hard'
      ? obj.difficulty
      : null;
  if (
    !difficulty ||
    typeof obj.summary !== 'string' ||
    typeof obj.terrainNotes !== 'string' ||
    !Array.isArray(obj.pacingTips)
  ) {
    return undefined;
  }
  const pacingTips = obj.pacingTips
    .filter((tip): tip is string => typeof tip === 'string' && tip.trim().length > 0)
    .slice(0, 6);
  return {
    difficulty,
    summary: obj.summary,
    terrainNotes: obj.terrainNotes,
    pacingTips,
    model: typeof obj.model === 'string' ? obj.model : '',
    analyzedAt:
      typeof obj.analyzedAt === 'string'
        ? obj.analyzedAt
        : new Date().toISOString(),
  };
}

function readMeasures<K extends string>(
  raw: unknown,
  keys: readonly K[]
): Record<K, number> | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const out = {} as Record<K, number>;
  for (const key of keys) {
    const value = obj[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      return null;
    }
    out[key] = value;
  }
  return out;
}

function normalizeRouteProfile(raw: unknown): SavedRoute['profile'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const climbs = (Array.isArray(obj.climbs) ? obj.climbs : [])
    .map((climb) =>
      readMeasures(climb, [
        'startMeters',
        'lengthMeters',
        'gainMeters',
        'avgGradePercent',
        'maxGradePercent',
      ] as const)
    )
    .filter((climb) => climb !== null);
  const surface = readMeasures(obj.surface, [
    'pavedMeters',
    'unpavedMeters',
    'trailMeters',
    'stepsMeters',
    'unmatchedMeters',
  ] as const);
  const directMeters =
    typeof obj.directMeters === 'number' && Number.isFinite(obj.directMeters)
      ? Math.max(0, obj.directMeters)
      : 0;
  return { climbs, directMeters, ...(surface ? { surface } : {}) };
}

function normalizeLoadedRoute(
  parsed: Partial<SavedRoute>,
  jsonFile: DriveFileMeta,
  gpxFile?: DriveFileMeta
): SavedRoute | null {
  if (!parsed || !Array.isArray(parsed.waypoints) || !parsed.summary) {
    return null;
  }
  const rawMode = (parsed.config as { travelMode?: string } | undefined)
    ?.travelMode;
  const travelMode = rawMode === 'DRIVING' ? 'DRIVING' : 'WALKING';

  return {
    id: parsed.id || jsonFile.id,
    name: parsed.name || jsonFile.name.replace(/\.json$/i, '') || 'Saved Route',
    createdAt:
      parsed.createdAt || jsonFile.modifiedTime || new Date().toISOString(),
    updatedAt: jsonFile.modifiedTime || parsed.updatedAt,
    waypoints: parsed.waypoints,
    config: {
      travelMode,
      loopToStart: Boolean(parsed.config?.loopToStart),
      unitSystem:
        parsed.config?.unitSystem === 'imperial' ? 'imperial' : 'metric',
      exportDensity:
        parsed.config?.exportDensity === 'high' ? 'high' : 'standard',
      elevationSmoothing:
        parsed.config?.elevationSmoothing === 'raw' ||
        parsed.config?.elevationSmoothing === 'strong'
          ? parsed.config.elevationSmoothing
          : 'balanced',
    },
    summary: parsed.summary,
    driveFileId: jsonFile.id,
    driveGpxFileId: gpxFile?.id ?? parsed.driveGpxFileId,
    completed: Boolean(parsed.completed),
    completedAt:
      typeof parsed.completedAt === 'string' ? parsed.completedAt : undefined,
    completionNotes:
      typeof parsed.completionNotes === 'string'
        ? parsed.completionNotes
        : undefined,
    aiAnalysis: normalizeAiAnalysis(parsed.aiAnalysis),
    profile: normalizeRouteProfile(parsed.profile),
  };
}

export async function listDriveRoutes(token: string): Promise<SavedRoute[]> {
  const folderId = await findVeloTraceFolderId(token);
  if (!folderId) return [];

  const q = `'${folderId}' in parents and trashed = false`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    q
  )}&fields=files(id,name,mimeType,modifiedTime,appProperties)&orderBy=modifiedTime desc&pageSize=100`;

  const res = await driveFetch(url, token);
  if (!res.ok) {
    throw new Error('Unable to load routes from Google Drive.');
  }

  const data = (await res.json()) as { files?: DriveFileMeta[] };
  const files = data.files ?? [];
  const jsonFiles = files.filter((f) => f.name.toLowerCase().endsWith('.json'));
  const gpxFiles = files.filter((f) => f.name.toLowerCase().endsWith('.gpx'));

  const results = await Promise.all(
    jsonFiles.map(async (jsonFile) => {
      try {
        const contentRes = await driveFetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            jsonFile.id
          )}?alt=media`,
          token
        );
        if (!contentRes.ok) return null;
        const parsed = (await contentRes.json()) as Partial<SavedRoute>;

        const jsonBase = jsonFile.name.replace(/\.json$/i, '').toLowerCase();
        const routeIdProp = jsonFile.appProperties?.routeId;
        const matchedGpx = gpxFiles.find(
          (g) =>
            (routeIdProp && g.appProperties?.routeId === routeIdProp) ||
            g.name.replace(/\.gpx$/i, '').toLowerCase() === jsonBase
        );

        return normalizeLoadedRoute(parsed, jsonFile, matchedGpx);
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) throw err;
        return null;
      }
    })
  );

  return results.filter((item): item is SavedRoute => item !== null);
}

export async function saveRoutePairToDrive(params: {
  token: string;
  route: SavedRoute;
  gpxXml: string;
  overwriteExisting?: {
    driveFileId: string;
    driveGpxFileId?: string;
  };
}): Promise<SavedRoute> {
  const { token, route, gpxXml, overwriteExisting } = params;
  const folderId = await ensureVeloTraceFolderId(token);
  const baseName = sanitizeRouteBaseName(route.name);

  const gpxMeta = await uploadOrUpdateDriveFile({
    token,
    fileId: overwriteExisting?.driveGpxFileId,
    folderId,
    fileName: `${baseName}.gpx`,
    mimeType: 'application/gpx+xml',
    content: gpxXml,
    appProperties: {
      velotraceKind: 'route-gpx',
      routeId: route.id,
    },
  });

  const payloadToSave: SavedRoute = {
    ...route,
    updatedAt: new Date().toISOString(),
    driveGpxFileId: gpxMeta.id,
  };

  const jsonMeta = await uploadOrUpdateDriveFile({
    token,
    fileId: overwriteExisting?.driveFileId,
    folderId,
    fileName: `${baseName}.json`,
    mimeType: 'application/json',
    content: JSON.stringify(payloadToSave, null, 2),
    appProperties: {
      velotraceKind: 'route-json',
      routeId: route.id,
      gpxFileId: gpxMeta.id,
    },
  });

  return {
    ...payloadToSave,
    driveFileId: jsonMeta.id,
    driveGpxFileId: gpxMeta.id,
    updatedAt: jsonMeta.modifiedTime || payloadToSave.updatedAt,
  };
}

export async function updateDriveRouteJson(params: {
  token: string;
  route: SavedRoute;
}): Promise<SavedRoute> {
  const { token, route } = params;
  if (!route.driveFileId) {
    throw new Error('This route is missing its Google Drive metadata file.');
  }

  const baseName = sanitizeRouteBaseName(route.name);
  const payloadToSave: SavedRoute = {
    ...route,
    updatedAt: new Date().toISOString(),
  };

  const jsonMeta = await uploadOrUpdateDriveFile({
    token,
    fileId: route.driveFileId,
    folderId: '',
    fileName: `${baseName}.json`,
    mimeType: 'application/json',
    content: JSON.stringify(payloadToSave, null, 2),
    appProperties: {
      velotraceKind: 'route-json',
      routeId: route.id,
      ...(route.driveGpxFileId ? { gpxFileId: route.driveGpxFileId } : {}),
    },
  });

  return {
    ...payloadToSave,
    driveFileId: jsonMeta.id,
    updatedAt: jsonMeta.modifiedTime || payloadToSave.updatedAt,
  };
}

export async function deleteDriveRoutePair(
  token: string,
  route: Pick<SavedRoute, 'driveFileId' | 'driveGpxFileId'>
): Promise<void> {
  const ids = [route.driveFileId, route.driveGpxFileId].filter(
    (id): id is string => Boolean(id)
  );
  for (const id of ids) {
    const res = await driveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}`,
      token,
      { method: 'DELETE' }
    );
    if (!res.ok && res.status !== 404) {
      throw new Error(
        `Failed to remove file from Google Drive (${res.status}).`
      );
    }
  }
}
