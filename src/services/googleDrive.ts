import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { SavedRoute } from '../types/route';

const SCOPES = ['https://www.googleapis.com/auth/drive.file'];
const VELOTRACE_FOLDER_NAME = 'VeloTrace Routes';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
SCOPES.forEach((scope) => provider.addScope(scope));

let isSigningIn = false;
let cachedAccessToken: string | null = null;

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Your Google Drive session expired. Please sign in again.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

export function initAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: (user: User | null) => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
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
}

export async function googleSignIn(): Promise<{
  user: User;
  accessToken: string;
}> {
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
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init.headers || {}),
      Authorization: `Bearer ${token}`,
    },
  });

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

  const res = await driveFetch('https://www.googleapis.com/drive/v3/files', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: VELOTRACE_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (!res.ok) {
    throw new Error('Failed to create VeloTrace Routes folder in Google Drive.');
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
  const { token, fileId, folderId, fileName, mimeType, content, appProperties } =
    params;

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
    name:
      parsed.name || jsonFile.name.replace(/\.json$/i, '') || 'Saved Route',
    createdAt: parsed.createdAt || jsonFile.modifiedTime || new Date().toISOString(),
    updatedAt: jsonFile.modifiedTime || parsed.updatedAt,
    waypoints: parsed.waypoints,
    config: {
      travelMode,
      loopToStart: Boolean(parsed.config?.loopToStart),
      unitSystem: parsed.config?.unitSystem === 'imperial' ? 'imperial' : 'metric',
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
      throw new Error(`Failed to remove file from Google Drive (${res.status}).`);
    }
  }
}
