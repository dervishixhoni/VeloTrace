import type {
  ClimbSegment,
  ElevationSmoothing,
  ElevationTrackPoint,
  LatLngPoint,
  RouteSummary,
  SegmentMode,
  UnitSystem,
} from '../types/route';

const EARTH_RADIUS_METERS = 6371000;

export function haversineDistanceMeters(
  a: LatLngPoint,
  b: LatLngPoint
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Generates intermediate points along a straight-line Direct Trail leg (~60m spacing)
 * so Copernicus DEM elevation sampling accurately tracks ridges and valleys.
 */
export function interpolateDirectSegment(
  from: LatLngPoint,
  to: LatLngPoint,
  spacingMeters = 60,
  maxSteps = 220
): LatLngPoint[] {
  const dist = haversineDistanceMeters(from, to);
  if (dist < 1) {
    return [
      { lat: from.lat, lng: from.lng },
      { lat: to.lat, lng: to.lng },
    ];
  }
  const steps = Math.max(
    2,
    Math.min(maxSteps, Math.ceil(dist / spacingMeters))
  );
  const pts: LatLngPoint[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    pts.push({
      lat: from.lat + (to.lat - from.lat) * t,
      lng: from.lng + (to.lng - from.lng) * t,
    });
  }
  return pts;
}

/**
 * Resamples a route path so long straight segments have intermediate points
 * while keeping total vertex count within the target point cap.
 */
export function preparePathSamples(
  rawPath: LatLngPoint[],
  targetMaxPoints: number
): LatLngPoint[] {
  if (rawPath.length <= 1) return [...rawPath];

  let totalMeters = 0;
  for (let i = 1; i < rawPath.length; i += 1) {
    totalMeters += haversineDistanceMeters(rawPath[i - 1], rawPath[i]);
  }

  if (totalMeters === 0) return [rawPath[0]];

  const maxSegmentStep = Math.max(
    90,
    totalMeters / Math.max(targetMaxPoints * 0.75, 50)
  );
  const densified: LatLngPoint[] = [rawPath[0]];

  for (let i = 1; i < rawPath.length; i += 1) {
    const prev = rawPath[i - 1];
    const curr = rawPath[i];
    const segDist = haversineDistanceMeters(prev, curr);

    if (segDist > maxSegmentStep) {
      const steps = Math.min(20, Math.ceil(segDist / maxSegmentStep));
      for (let s = 1; s < steps; s += 1) {
        const t = s / steps;
        densified.push({
          lat: prev.lat + (curr.lat - prev.lat) * t,
          lng: prev.lng + (curr.lng - prev.lng) * t,
        });
      }
    }
    densified.push(curr);
  }

  if (densified.length <= targetMaxPoints) {
    return densified;
  }

  const sampled: LatLngPoint[] = [];
  const step = (densified.length - 1) / (targetMaxPoints - 1);
  for (let i = 0; i < targetMaxPoints - 1; i += 1) {
    sampled.push(densified[Math.round(i * step)]);
  }
  sampled.push(densified[densified.length - 1]);
  return sampled;
}

/**
 * Distance-weighted Gaussian kernel smoothing along cumulative track distance.
 * Eliminates 1-segment ~100m DEM cliff spikes while preserving real climbs.
 */
export function smoothElevationsByDistance(
  rawElevations: number[],
  distances: number[],
  smoothing: ElevationSmoothing
): number[] {
  if (smoothing === 'raw' || rawElevations.length < 3) {
    return [...rawElevations];
  }

  const sigmaMeters = smoothing === 'strong' ? 145 : 80;
  const maxRadius = sigmaMeters * 2.8;
  const n = rawElevations.length;
  const result = new Array<number>(n);

  for (let i = 0; i < n; i += 1) {
    if (i === 0 || i === n - 1) {
      result[i] = rawElevations[i];
      continue;
    }

    const centerDist = distances[i];
    let weightedSum = 0;
    let totalWeight = 0;

    for (let j = i; j >= 0; j -= 1) {
      const d = centerDist - distances[j];
      if (d > maxRadius) break;
      const w = Math.exp(-0.5 * (d / sigmaMeters) ** 2);
      weightedSum += rawElevations[j] * w;
      totalWeight += w;
    }

    for (let j = i + 1; j < n; j += 1) {
      const d = distances[j] - centerDist;
      if (d > maxRadius) break;
      const w = Math.exp(-0.5 * (d / sigmaMeters) ** 2);
      weightedSum += rawElevations[j] * w;
      totalWeight += w;
    }

    result[i] = totalWeight > 0 ? weightedSum / totalWeight : rawElevations[i];
  }

  return result;
}

function computeGradesForElevations(
  elevations: number[],
  distances: number[],
  minWindowMeters: number
): number[] {
  return elevations.map((ele, idx) => {
    if (idx === 0) return 0;
    let backIdx = idx - 1;
    while (
      backIdx > 0 &&
      distances[idx] - distances[backIdx] < minWindowMeters
    ) {
      backIdx -= 1;
    }
    const run = distances[idx] - distances[backIdx];
    if (run <= 5) return 0;
    const rise = ele - elevations[backIdx];
    return Math.max(-38, Math.min(38, (rise / run) * 100));
  });
}

function computeGainLoss(elevations: number[], hysteresisMeters: number) {
  if (elevations.length < 2) {
    return { gain: 0, loss: 0 };
  }
  let gain = 0;
  let loss = 0;
  let anchor = elevations[0];
  for (let i = 1; i < elevations.length; i += 1) {
    const ele = elevations[i];
    const delta = ele - anchor;
    if (delta >= hysteresisMeters) {
      gain += delta;
      anchor = ele;
    } else if (delta <= -hysteresisMeters) {
      loss += Math.abs(delta);
      anchor = ele;
    }
  }
  return { gain, loss };
}

/**
 * Builds ElevationTrackPoint array with raw + smoothed elevations and gradient %.
 */
export function buildTrackWithMetrics(
  sampledPoints: Array<
    LatLngPoint & {
      eleMeters: number;
      rawEleMeters?: number;
      resolutionMeters?: number;
      segmentMode?: SegmentMode;
    }
  >,
  smoothing: ElevationSmoothing = 'balanced'
): ElevationTrackPoint[] {
  if (sampledPoints.length === 0) return [];

  const distances: number[] = [0];
  for (let i = 1; i < sampledPoints.length; i += 1) {
    distances.push(
      distances[i - 1] +
        haversineDistanceMeters(sampledPoints[i - 1], sampledPoints[i])
    );
  }

  const rawElevations = sampledPoints.map(
    (pt) => pt.rawEleMeters ?? pt.eleMeters
  );
  const activeElevations = smoothElevationsByDistance(
    rawElevations,
    distances,
    smoothing
  );

  // Use a >= 50m chord window when smoothing is active; direct point-to-point for raw
  const minWindow = smoothing === 'raw' ? 20 : 55;
  const grades = computeGradesForElevations(
    activeElevations,
    distances,
    minWindow
  );

  return sampledPoints.map((pt, idx) => ({
    lat: pt.lat,
    lng: pt.lng,
    rawEleMeters: rawElevations[idx],
    eleMeters: activeElevations[idx],
    cumulativeDistanceMeters: distances[idx],
    gradePercent: grades[idx],
    resolutionMeters: pt.resolutionMeters,
    segmentMode: pt.segmentMode,
  }));
}

export function applySmoothingToTrack(
  track: ElevationTrackPoint[],
  smoothing: ElevationSmoothing
): ElevationTrackPoint[] {
  if (track.length === 0) return [];
  const distances = track.map((pt) => pt.cumulativeDistanceMeters);
  const rawElevations = track.map((pt) => pt.rawEleMeters);
  const activeElevations = smoothElevationsByDistance(
    rawElevations,
    distances,
    smoothing
  );
  const minWindow = smoothing === 'raw' ? 20 : 55;
  const grades = computeGradesForElevations(
    activeElevations,
    distances,
    minWindow
  );

  return track.map((pt, idx) => ({
    ...pt,
    eleMeters: activeElevations[idx],
    gradePercent: grades[idx],
  }));
}

export function summarizeTrack(
  track: ElevationTrackPoint[],
  routeDistanceMeters: number,
  durationMillis: number
): RouteSummary {
  if (track.length === 0) {
    return {
      distanceMeters: routeDistanceMeters,
      durationMillis,
      elevationGainMeters: 0,
      elevationLossMeters: 0,
      minElevationMeters: 0,
      maxElevationMeters: 0,
      maxGradePercent: 0,
      avgGradePercent: 0,
      rawElevationGainMeters: 0,
      rawMaxGradePercent: 0,
    };
  }

  const activeEles = track.map((pt) => pt.eleMeters);
  const rawEles = track.map((pt) => pt.rawEleMeters);
  const distances = track.map((pt) => pt.cumulativeDistanceMeters);

  const { gain, loss } = computeGainLoss(activeEles, 1.0);
  const { gain: rawGain } = computeGainLoss(rawEles, 0.5);

  const rawGrades = computeGradesForElevations(rawEles, distances, 20);
  let rawMaxGrade = 0;
  for (const g of rawGrades) {
    if (g > rawMaxGrade) rawMaxGrade = g;
  }

  let minEle = activeEles[0];
  let maxEle = activeEles[0];
  let maxGrade = 0;
  let positiveGradeSum = 0;
  let positiveGradeCount = 0;

  for (let i = 0; i < track.length; i += 1) {
    const ele = activeEles[i];
    if (ele < minEle) minEle = ele;
    if (ele > maxEle) maxEle = ele;

    const grade = track[i].gradePercent;
    if (grade > maxGrade) maxGrade = grade;
    if (grade > 0.5) {
      positiveGradeSum += grade;
      positiveGradeCount += 1;
    }
  }

  const totalDist =
    routeDistanceMeters > 0
      ? routeDistanceMeters
      : track[track.length - 1].cumulativeDistanceMeters;

  return {
    distanceMeters: totalDist,
    durationMillis,
    elevationGainMeters: gain,
    elevationLossMeters: loss,
    minElevationMeters: minEle,
    maxElevationMeters: maxEle,
    maxGradePercent: maxGrade,
    avgGradePercent:
      positiveGradeCount > 0 ? positiveGradeSum / positiveGradeCount : 0,
    rawElevationGainMeters: rawGain,
    rawMaxGradePercent: rawMaxGrade,
  };
}

export function detectClimbSegments(
  track: ElevationTrackPoint[]
): ClimbSegment[] {
  if (track.length < 4) return [];

  const climbs: ClimbSegment[] = [];
  let inClimb = false;
  let startIdx = 0;
  let dipMeters = 0;
  let peakIdx = 0;

  for (let i = 1; i < track.length; i += 1) {
    const prev = track[i - 1];
    const curr = track[i];
    const dEle = curr.eleMeters - prev.eleMeters;

    if (!inClimb) {
      if (curr.gradePercent >= 2.2 || dEle > 1.5) {
        inClimb = true;
        startIdx = Math.max(0, i - 1);
        peakIdx = i;
        dipMeters = 0;
      }
    } else {
      if (curr.eleMeters >= track[peakIdx].eleMeters) {
        peakIdx = i;
        dipMeters = 0;
      } else {
        dipMeters += track[peakIdx].eleMeters - curr.eleMeters;
      }

      const endOfTrack = i === track.length - 1;
      const descendingSustained =
        dipMeters > 18 || (curr.gradePercent < -1.5 && dipMeters > 8);

      if (descendingSustained || endOfTrack) {
        const finalEnd = descendingSustained
          ? peakIdx
          : track[peakIdx].eleMeters > curr.eleMeters
            ? peakIdx
            : i;
        const lengthMeters =
          track[finalEnd].cumulativeDistanceMeters -
          track[startIdx].cumulativeDistanceMeters;
        const gainMeters =
          track[finalEnd].eleMeters - track[startIdx].eleMeters;

        if (lengthMeters >= 350 && gainMeters >= 20) {
          const avgGrade = (gainMeters / lengthMeters) * 100;
          if (avgGrade >= 2.0) {
            let maxGrade = 0;
            for (let k = startIdx + 1; k <= finalEnd; k += 1) {
              if (track[k].gradePercent > maxGrade) {
                maxGrade = track[k].gradePercent;
              }
            }
            climbs.push({
              index: climbs.length + 1,
              startDistanceMeters: track[startIdx].cumulativeDistanceMeters,
              endDistanceMeters: track[finalEnd].cumulativeDistanceMeters,
              lengthMeters,
              elevationGainMeters: gainMeters,
              averageGradePercent: avgGrade,
              maxGradePercent: maxGrade,
              startIndex: startIdx,
              endIndex: finalEnd,
            });
          }
        }
        inClimb = false;
        dipMeters = 0;
      }
    }
  }

  return climbs;
}

export function getGradeColor(gradePercent: number): string {
  if (gradePercent >= 12) return '#DC2626';
  if (gradePercent >= 8) return '#EA580C';
  if (gradePercent >= 4) return '#D97706';
  return '#16A34A';
}

export function formatDistance(meters: number, unit: UnitSystem): string {
  if (unit === 'imperial') {
    const miles = meters / 1609.344;
    return `${miles.toFixed(miles >= 10 ? 1 : 2)} mi`;
  }
  const km = meters / 1000;
  return `${km.toFixed(km >= 10 ? 1 : 2)} km`;
}

export function formatElevation(meters: number, unit: UnitSystem): string {
  if (unit === 'imperial') {
    const feet = Math.round(meters * 3.28084);
    return `${feet.toLocaleString()} ft`;
  }
  return `${Math.round(meters).toLocaleString()} m`;
}

export function formatDuration(ms: number): string {
  if (!ms || ms <= 0) return '—';
  const totalMinutes = Math.round(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}
