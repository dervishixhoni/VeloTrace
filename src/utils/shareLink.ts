import type { SupportedTravelMode, Waypoint } from '../types/route';

export interface DecodedShareRoute {
  routeName: string;
  waypoints: Waypoint[];
  travelMode: SupportedTravelMode;
  loopToStart: boolean;
}

const MAX_TOKEN_LENGTH = 4096;
const MAX_DECOMPRESSED_BYTES = 32768;
const MAX_WAYPOINTS = 60;
const DEFAULT_ROUTE_NAME = 'Untitled Cycling Route';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array | null {
  if (!/^[A-Za-z0-9\-_]+$/.test(str)) return null;
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const mod = padded.length % 4;
  if (mod === 1) return null;
  const base64 = mod === 0 ? padded : padded + '='.repeat(4 - mod);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function compressDeflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new CompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const readPromise = new Response(stream.readable).arrayBuffer();
    const writePromise = writer.write(copy).then(() => writer.close());

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), 1500);
    });

    const buffer = await Promise.race([
      Promise.all([readPromise, writePromise]).then(([buf]) => buf),
      timeoutPromise,
    ]);
    if (timer !== undefined) clearTimeout(timer);
    if (!buffer) {
      void writer.abort().catch(() => undefined);
      return null;
    }
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

async function decompressDeflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const stream = new DecompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    void writer.write(copy).then(() => writer.close());

    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_DECOMPRESSED_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }

    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

function sanitizeLabel(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 48);
}

function isDefaultPinLabel(label: string): boolean {
  return /^(Pin|Direct)\s+\d+$/i.test(label.trim());
}

type PackedWaypoint =
  | [number, number]
  | [number, number, 0 | 1]
  | [number, number, 0 | 1, string];

type PackedSharePayload = [number, number, string, PackedWaypoint[]];

export async function encodeShareRouteToken(params: {
  routeName: string;
  waypoints: Waypoint[];
  travelMode: SupportedTravelMode;
  loopToStart: boolean;
}): Promise<string> {
  const { routeName, waypoints, travelMode, loopToStart } = params;
  if (waypoints.length < 2) {
    throw new Error('Add at least 2 waypoints before sharing a route.');
  }
  if (waypoints.length > MAX_WAYPOINTS) {
    throw new Error(`Routes with up to ${MAX_WAYPOINTS} stops can be shared by link.`);
  }

  const trimmedName = routeName
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 80);
  const shortName = trimmedName === DEFAULT_ROUTE_NAME ? '' : trimmedName;
  const flags =
    (travelMode === 'DRIVING' ? 1 : 0) | (loopToStart ? 2 : 0);

  let prevLat = 0;
  let prevLng = 0;
  const packedWps: PackedWaypoint[] = waypoints.map((wp, idx) => {
    const latE5 = Math.round(wp.lat * 100000);
    const lngE5 = Math.round(wp.lng * 100000);
    const dLat = latE5 - prevLat;
    const dLng = lngE5 - prevLng;
    prevLat = latE5;
    prevLng = lngE5;

    const directBit: 0 | 1 = idx > 0 && wp.segmentMode === 'direct' ? 1 : 0;
    const customLabel = isDefaultPinLabel(wp.label)
      ? ''
      : sanitizeLabel(wp.label);

    if (customLabel) {
      return [dLat, dLng, directBit, customLabel];
    }
    if (directBit === 1) {
      return [dLat, dLng, 1];
    }
    return [dLat, dLng];
  });

  const payload: PackedSharePayload = [1, flags, shortName, packedWps];
  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));
  const plainToken = `u${toBase64Url(jsonBytes)}`;

  const compressed = await compressDeflateRaw(jsonBytes);
  if (compressed) {
    const zipToken = `z${toBase64Url(compressed)}`;
    if (zipToken.length < plainToken.length) {
      return zipToken;
    }
  }

  return plainToken;
}

export async function decodeShareRouteToken(
  token: string
): Promise<DecodedShareRoute | null> {
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > MAX_TOKEN_LENGTH) return null;

  const mode = trimmed[0];
  const body = trimmed.slice(1);
  if (mode !== 'z' && mode !== 'u') return null;

  const rawBytes = fromBase64Url(body);
  if (!rawBytes) return null;

  const plainBytes =
    mode === 'z' ? await decompressDeflateRaw(rawBytes) : rawBytes;
  if (!plainBytes || plainBytes.byteLength > MAX_DECOMPRESSED_BYTES) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(plainBytes));
  } catch {
    return null;
  }

  if (!Array.isArray(parsed) || parsed.length !== 4) return null;
  const [version, flags, rawName, rawWaypoints] = parsed;

  if (version !== 1) return null;
  if (typeof flags !== 'number' || !Number.isInteger(flags) || flags < 0 || flags > 3) {
    return null;
  }
  if (typeof rawName !== 'string') return null;
  if (
    !Array.isArray(rawWaypoints) ||
    rawWaypoints.length < 2 ||
    rawWaypoints.length > MAX_WAYPOINTS
  ) {
    return null;
  }

  const travelMode: SupportedTravelMode = (flags & 1) === 1 ? 'DRIVING' : 'WALKING';
  const loopToStart = (flags & 2) === 2;
  const routeName =
    rawName.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80) ||
    DEFAULT_ROUTE_NAME;

  let accLat = 0;
  let accLng = 0;
  const stamp = Date.now().toString(36);
  const waypoints: Waypoint[] = [];

  for (let idx = 0; idx < rawWaypoints.length; idx += 1) {
    const item = rawWaypoints[idx];
    if (!Array.isArray(item) || item.length < 2 || item.length > 4) {
      return null;
    }
    const [dLat, dLng, rawDirect, rawLabel] = item;
    if (
      typeof dLat !== 'number' ||
      !Number.isInteger(dLat) ||
      typeof dLng !== 'number' ||
      !Number.isInteger(dLng)
    ) {
      return null;
    }

    accLat += dLat;
    accLng += dLng;
    const lat = accLat / 100000;
    const lng = accLng / 100000;

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return null;
    }

    const isDirect = idx > 0 && rawDirect === 1;
    const label =
      typeof rawLabel === 'string' && sanitizeLabel(rawLabel)
        ? sanitizeLabel(rawLabel)
        : isDirect
          ? `Direct ${idx + 1}`
          : `Pin ${idx + 1}`;

    waypoints.push({
      id: `wp_sh_${stamp}_${idx}`,
      label,
      lat,
      lng,
      source: 'url-import',
      segmentMode: isDirect ? 'direct' : 'routed',
    });
  }

  return {
    routeName,
    waypoints,
    travelMode,
    loopToStart,
  };
}
