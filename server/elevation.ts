import express from 'express';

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

export const elevationRouter = express.Router();

elevationRouter.post('/api/elevation', async (req, res) => {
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
