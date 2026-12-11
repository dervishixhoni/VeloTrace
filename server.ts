import express from 'express';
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
          html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i) ??
          html.match(/<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i);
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

async function createServer() {
  const app = express();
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
        fetchedMissing = await fetchGoogleElevationChunks(missingCoords, mapsKey);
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
      res.status(400).json({ error: 'Please provide a valid Google Maps URL.' });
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

      const resolvedUrl = await resolveGoogleMapsShortlink(validated.toString());
      res.json({ resolvedUrl });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Unable to resolve Google Maps URL.';
      res.status(400).json({ error: message });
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
    const vite = await createViteServer({
      server: { middlewareMode: true },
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
