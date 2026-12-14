import express from 'express';

// Google routes carry no surface data, so the routed sections are matched to
// OpenStreetMap roads with the public Valhalla instance run by FOSSGIS.
const VALHALLA_TRACE_URL =
  'https://valhalla1.openstreetmap.de/trace_attributes';
const MAX_SURFACE_RUNS = 50;
const MAX_SURFACE_POINTS = 2000;
const MAX_POINTS_PER_TRACE = 250;
const LOOKUP_BUDGET_MS = 15000;
const TRAIL_USES = new Set([
  'path',
  'footway',
  'sidewalk',
  'pedestrian',
  'bridleway',
  'mountain_bike',
]);

interface SurfaceBreakdown {
  pavedMeters: number;
  unpavedMeters: number;
  trailMeters: number;
  stepsMeters: number;
  unmatchedMeters: number;
}

type SurfaceKey = Exclude<keyof SurfaceBreakdown, 'unmatchedMeters'>;

function surfaceKey(use?: string, surface?: string): SurfaceKey {
  if (use === 'steps') return 'stepsMeters';
  if (surface?.startsWith('paved')) return 'pavedMeters';
  if (
    (use && TRAIL_USES.has(use)) ||
    surface === 'path' ||
    surface === 'impassable'
  ) {
    return 'trailMeters';
  }
  if (!surface) return use === 'track' ? 'unpavedMeters' : 'pavedMeters';
  return 'unpavedMeters';
}

function runLengthMeters(run: Array<[number, number]>): number {
  let sum = 0;
  for (let i = 1; i < run.length; i += 1) {
    const [lat1, lng1] = run[i - 1];
    const [lat2, lng2] = run[i];
    const toRad = Math.PI / 180;
    const dLat = (lat2 - lat1) * toRad;
    const dLng = (lng2 - lng1) * toRad;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
    sum += 2 * 6371000 * Math.asin(Math.sqrt(a));
  }
  return sum;
}

async function matchRunEdges(
  run: Array<[number, number]>,
  costing: 'pedestrian' | 'auto',
  timeoutMs: number
): Promise<Array<{ length?: number; use?: string; surface?: string }>> {
  const response = await fetch(VALHALLA_TRACE_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'VeloTrace route planner',
    },
    body: JSON.stringify({
      shape: run.map(([lat, lon]) => ({ lat, lon })),
      costing,
      shape_match: 'map_snap',
      filters: {
        attributes: ['edge.length', 'edge.use', 'edge.surface'],
        action: 'include',
      },
    }),
  });
  if (!response.ok) {
    throw new Error(`Valhalla returned status ${response.status}.`);
  }
  const payload = (await response.json()) as {
    edges?: Array<{ length?: number; use?: string; surface?: string }>;
  };
  return payload.edges ?? [];
}

export const surfaceRouter = express.Router();

surfaceRouter.post('/api/surface', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const rawRuns: unknown = req.body?.runs;
  const costing = req.body?.travelMode === 'DRIVING' ? 'auto' : 'pedestrian';

  const isPoint = (pt: unknown): pt is [number, number] =>
    Array.isArray(pt) &&
    pt.length === 2 &&
    typeof pt[0] === 'number' &&
    typeof pt[1] === 'number' &&
    Math.abs(pt[0]) <= 90 &&
    Math.abs(pt[1]) <= 180;

  if (
    !Array.isArray(rawRuns) ||
    rawRuns.length === 0 ||
    rawRuns.length > MAX_SURFACE_RUNS ||
    !rawRuns.every(
      (run) => Array.isArray(run) && run.length >= 2 && run.every(isPoint)
    ) ||
    rawRuns.reduce((sum, run) => sum + run.length, 0) > MAX_SURFACE_POINTS
  ) {
    res.status(400).json({ error: 'Invalid route points provided.' });
    return;
  }
  const runs = rawRuns as Array<Array<[number, number]>>;

  const totals: SurfaceBreakdown = {
    pavedMeters: 0,
    unpavedMeters: 0,
    trailMeters: 0,
    stepsMeters: 0,
    unmatchedMeters: 0,
  };
  // Valhalla caps the length of one trace, so long runs go in chunks.
  const traces = runs.flatMap((run) => {
    const chunks: Array<Array<[number, number]>> = [];
    for (let i = 0; i < run.length - 1; i += MAX_POINTS_PER_TRACE - 1) {
      chunks.push(run.slice(i, i + MAX_POINTS_PER_TRACE));
    }
    return chunks;
  });

  const deadline = Date.now() + LOOKUP_BUDGET_MS;
  let matchedTraces = 0;
  for (const trace of traces) {
    const remainingMs = deadline - Date.now();
    try {
      if (remainingMs < 1000) throw new Error('Surface lookup budget spent.');
      const edges = await matchRunEdges(
        trace,
        costing,
        Math.min(remainingMs, 8000)
      );
      for (const edge of edges) {
        totals[surfaceKey(edge.use, edge.surface)] += (edge.length ?? 0) * 1000;
      }
      matchedTraces += 1;
    } catch {
      totals.unmatchedMeters += runLengthMeters(trace);
    }
  }

  if (matchedTraces === 0) {
    res.status(502).json({ error: 'Surface lookup is unavailable.' });
    return;
  }
  for (const key of Object.keys(totals) as Array<keyof SurfaceBreakdown>) {
    totals[key] = Math.round(totals[key]);
  }
  res.json({ surface: totals });
});
