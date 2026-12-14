import type {
  ClimbSegment,
  ElevationTrackPoint,
  RouteProfile,
  RouteSurfaceBreakdown,
  SupportedTravelMode,
} from '../types/route';

const MAX_PROFILE_CLIMBS = 5;

// Each track point carries the mode of the leg that arrives at it, so routed
// runs are the stretches between direct legs.
function routedRuns(
  trackPoints: ElevationTrackPoint[]
): Array<Array<[number, number]>> {
  const runs: Array<Array<[number, number]>> = [];
  let run: Array<[number, number]> = [];
  for (let i = 1; i < trackPoints.length; i += 1) {
    if (trackPoints[i].segmentMode === 'direct') {
      if (run.length >= 2) runs.push(run);
      run = [];
      continue;
    }
    if (run.length === 0) {
      run.push([trackPoints[i - 1].lat, trackPoints[i - 1].lng]);
    }
    run.push([trackPoints[i].lat, trackPoints[i].lng]);
  }
  if (run.length >= 2) runs.push(run);
  return runs;
}

async function fetchSurfaceBreakdown(
  trackPoints: ElevationTrackPoint[],
  travelMode: SupportedTravelMode
): Promise<RouteSurfaceBreakdown | undefined> {
  const runs = routedRuns(trackPoints);
  if (runs.length === 0) return undefined;
  try {
    const resp = await fetch('/api/surface', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ travelMode, runs }),
      signal: AbortSignal.timeout(20000),
    });
    if (!resp.ok) return undefined;
    const payload = (await resp.json()) as { surface?: RouteSurfaceBreakdown };
    return payload.surface;
  } catch {
    return undefined;
  }
}

export async function buildRouteProfile(
  trackPoints: ElevationTrackPoint[],
  climbs: ClimbSegment[],
  travelMode: SupportedTravelMode
): Promise<RouteProfile> {
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const mainClimbs = [...climbs]
    .sort((a, b) => b.elevationGainMeters - a.elevationGainMeters)
    .slice(0, MAX_PROFILE_CLIMBS)
    .sort((a, b) => a.startDistanceMeters - b.startDistanceMeters)
    .map((c) => ({
      startMeters: Math.round(c.startDistanceMeters),
      lengthMeters: Math.round(c.lengthMeters),
      gainMeters: Math.round(c.elevationGainMeters),
      avgGradePercent: round1(c.averageGradePercent),
      maxGradePercent: round1(c.maxGradePercent),
    }));

  let directMeters = 0;
  for (let i = 1; i < trackPoints.length; i += 1) {
    if (trackPoints[i].segmentMode === 'direct') {
      directMeters +=
        trackPoints[i].cumulativeDistanceMeters -
        trackPoints[i - 1].cumulativeDistanceMeters;
    }
  }

  const surface = await fetchSurfaceBreakdown(trackPoints, travelMode);
  return {
    climbs: mainClimbs,
    directMeters: Math.round(directMeters),
    ...(surface ? { surface } : {}),
  };
}
