import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import type {
  ClimbSegment,
  ElevationTrackPoint,
  LatLngPoint,
  ParsedGpxImport,
  RouteConfig,
  RouteSummary,
  SegmentMode,
  Waypoint,
} from '../types/route';
import {
  applySmoothingToTrack,
  buildTrackWithMetrics,
  detectClimbSegments,
  haversineDistanceMeters,
  interpolateDirectSegment,
  preparePathSamples,
  summarizeTrack,
} from '../utils/geo';
import { notifyQuotaExceededIfRelevant } from '../utils/quota';

export interface RouteComputationResult {
  trackPoints: ElevationTrackPoint[];
  climbs: ClimbSegment[];
  summary: RouteSummary;
  viewport: google.maps.LatLngBounds | null;
  routeKey: string;
}

interface RawComputedRoute {
  baseTrack: ElevationTrackPoint[];
  distanceMeters: number;
  durationMillis: number;
  viewport: google.maps.LatLngBounds | null;
  routeKey: string;
}

// Latch once if the provisioned Maps JS key does not permit client ElevationService
let googleJsElevationDenied = false;

function isPermissionDeniedError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? `${err.name} ${err.message}`
      : typeof err === 'object' && err !== null
        ? JSON.stringify(err)
        : String(err);
  const upper = msg.toUpperCase();
  return (
    upper.includes('REQUEST_DENIED') ||
    upper.includes('NOT ALLOWED TO USE THE ELEVATION SERVICE') ||
    upper.includes('PERMISSION_DENIED')
  );
}

async function fetchServerElevation(
  locations: LatLngPoint[],
  signal?: AbortSignal
): Promise<number[]> {
  const response = await fetch('/api/elevation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ locations }),
    signal,
  });
  const payload = (await response.json()) as {
    elevations?: number[];
    error?: string;
  };
  if (!response.ok || !Array.isArray(payload.elevations)) {
    throw new Error(payload.error || 'Elevation lookup failed.');
  }
  return payload.elevations;
}

function serializeWaypointsKey(waypoints: Waypoint[]): string {
  return waypoints
    .map(
      (w, idx) =>
        `${w.lat.toFixed(5)},${w.lng.toFixed(5)}:${idx === 0 ? 'routed' : (w.segmentMode ?? 'routed')}`
    )
    .join('|');
}

type SegmentPlan =
  | { kind: 'routed'; stops: Waypoint[] }
  | { kind: 'direct'; from: Waypoint; to: Waypoint };

function buildSegmentPlans(waypoints: Waypoint[]): SegmentPlan[] {
  const plans: SegmentPlan[] = [];
  let idx = 0;

  while (idx < waypoints.length - 1) {
    const nextStop = waypoints[idx + 1];
    if (nextStop.segmentMode === 'direct') {
      plans.push({ kind: 'direct', from: waypoints[idx], to: nextStop });
      idx += 1;
    } else {
      const runStart = idx;
      let runEnd = idx + 1;
      while (
        runEnd + 1 < waypoints.length &&
        waypoints[runEnd + 1].segmentMode !== 'direct'
      ) {
        runEnd += 1;
      }
      plans.push({
        kind: 'routed',
        stops: waypoints.slice(runStart, runEnd + 1),
      });
      idx = runEnd;
    }
  }

  return plans;
}

function measurePolylineMeters(pts: LatLngPoint[]): number {
  let sum = 0;
  for (let i = 1; i < pts.length; i += 1) {
    sum += haversineDistanceMeters(pts[i - 1], pts[i]);
  }
  return sum;
}

export function useRouteAndElevation(
  waypoints: Waypoint[],
  config: RouteConfig,
  importedGpx: ParsedGpxImport | null = null
) {
  const routesLib = useMapsLibrary('routes');
  const elevationLib = useMapsLibrary('elevation');

  const [rawData, setRawData] = useState<RawComputedRoute | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingStage, setLoadingStage] = useState<
    'routing' | 'elevation' | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [retryCounter, setRetryCounter] = useState(0);

  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{
    key: string;
    promise: Promise<RawComputedRoute | { emptyError: string }>;
    abortController: AbortController;
  } | null>(null);
  const waypointsRef = useRef(waypoints);
  const configRef = useRef(config);
  const elevationLibRef = useRef(elevationLib);

  useEffect(() => {
    waypointsRef.current = waypoints;
    configRef.current = config;
    elevationLibRef.current = elevationLib;
  });

  // Handle direct imported GPX track (smoothing / inspection without re-routing)
  useEffect(() => {
    if (!importedGpx) return;

    const controller = new AbortController();
    let cancelled = false;
    const processImportedGpx = async () => {
      setError(null);
      setIsLoading(true);
      setLoadingStage(importedGpx.hasElevation ? null : 'elevation');

      let pointsForTrack: Array<
        LatLngPoint & { eleMeters: number; rawEleMeters?: number }
      >;

      if (importedGpx.hasElevation) {
        const raw = importedGpx.rawPoints;
        const firstValid =
          raw.find((p) => p.eleMeters !== null)?.eleMeters ?? 0;
        let lastEle = firstValid;
        pointsForTrack = raw.map((pt, idx) => {
          if (pt.eleMeters !== null) {
            lastEle = pt.eleMeters;
            return {
              lat: pt.lat,
              lng: pt.lng,
              eleMeters: pt.eleMeters,
              rawEleMeters: pt.eleMeters,
            };
          }
          let nextEle = lastEle;
          for (let j = idx + 1; j < raw.length; j += 1) {
            if (raw[j].eleMeters !== null) {
              nextEle = raw[j].eleMeters as number;
              break;
            }
          }
          const interpolated = (lastEle + nextEle) / 2;
          return {
            lat: pt.lat,
            lng: pt.lng,
            eleMeters: interpolated,
            rawEleMeters: interpolated,
          };
        });
      } else {
        const sampled = preparePathSamples(
          importedGpx.rawPoints.map((pt) => ({ lat: pt.lat, lng: pt.lng })),
          500
        );
        const elevations = await fetchServerElevation(
          sampled,
          controller.signal
        );
        pointsForTrack = sampled.map((pt, idx) => ({
          lat: pt.lat,
          lng: pt.lng,
          eleMeters: elevations[idx] ?? 0,
          rawEleMeters: elevations[idx] ?? 0,
        }));
      }

      if (cancelled) return;

      const baseTrack = buildTrackWithMetrics(pointsForTrack, 'raw');
      const totalDist =
        baseTrack.length > 0
          ? baseTrack[baseTrack.length - 1].cumulativeDistanceMeters
          : 0;

      let viewport: google.maps.LatLngBounds | null = null;
      if (typeof google !== 'undefined' && google.maps?.LatLngBounds) {
        const bounds = new google.maps.LatLngBounds();
        baseTrack.forEach((pt) => bounds.extend({ lat: pt.lat, lng: pt.lng }));
        viewport = bounds;
      }

      setRawData({
        baseTrack,
        distanceMeters: totalDist,
        durationMillis: 0,
        viewport,
        routeKey: `gpx_${importedGpx.name}_${baseTrack.length}`,
      });
      setIsLoading(false);
      setLoadingStage(null);
    };

    processImportedGpx().catch((err: unknown) => {
      if (cancelled) return;
      setError(
        err instanceof Error ? err.message : 'Unable to process GPX track.'
      );
      setIsLoading(false);
      setLoadingStage(null);
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [importedGpx]);

  const effectiveWaypoints: Waypoint[] =
    config.loopToStart && waypoints.length >= 2
      ? [
          ...waypoints,
          {
            ...waypoints[0],
            id: `${waypoints[0].id}_loop`,
            segmentMode: 'routed',
          },
        ]
      : waypoints;

  const normalizedMode =
    config.travelMode === 'DRIVING' ? 'DRIVING' : 'WALKING';
  const waypointsKey = serializeWaypointsKey(effectiveWaypoints);
  const requestKey =
    !importedGpx && effectiveWaypoints.length >= 2
      ? `${waypointsKey}::${normalizedMode}::${config.exportDensity}::${retryCounter}`
      : '';

  useEffect(() => {
    if (importedGpx) {
      return;
    }

    if (effectiveWaypoints.length < 2) {
      lastFetchedKeyRef.current = null;
      inFlightRef.current?.abortController.abort();
      inFlightRef.current = null;
      setRawData(null);
      setError(null);
      setIsLoading(false);
      setLoadingStage(null);
      return;
    }

    const plans = buildSegmentPlans(effectiveWaypoints);
    const hasRoutedPlan = plans.some((p) => p.kind === 'routed');
    if (hasRoutedPlan && !routesLib) {
      return;
    }

    if (lastFetchedKeyRef.current === requestKey) {
      return;
    }

    if (inFlightRef.current && inFlightRef.current.key !== requestKey) {
      inFlightRef.current.abortController.abort();
      inFlightRef.current = null;
    }

    let cancelled = false;
    let debounceTimer: number | null = null;

    const startFetch = () => {
      if (cancelled) return;
      const reusesInFlight = inFlightRef.current?.key === requestKey;
      let activePromise: Promise<RawComputedRoute | { emptyError: string }>;

      if (reusesInFlight && inFlightRef.current) {
        activePromise = inFlightRef.current.promise;
      } else {
        lastFetchedKeyRef.current = null;
        const abortController = new AbortController();

        const execute = async (): Promise<
          RawComputedRoute | { emptyError: string }
        > => {
          const currentWps: Waypoint[] =
            configRef.current.loopToStart && waypointsRef.current.length >= 2
              ? [
                  ...waypointsRef.current,
                  {
                    ...waypointsRef.current[0],
                    id: `${waypointsRef.current[0].id}_loop`,
                    segmentMode: 'routed',
                  },
                ]
              : waypointsRef.current;

          const segmentPlans = buildSegmentPlans(currentWps);
          const travelMode: google.maps.TravelModeString =
            configRef.current.travelMode === 'DRIVING' ? 'DRIVING' : 'WALKING';

          const rawSegments: Array<{
            path: LatLngPoint[];
            segmentMode: SegmentMode;
            distanceMeters: number;
            durationMillis: number;
          }> = [];

          let mergedViewport: google.maps.LatLngBounds | null =
            typeof google !== 'undefined' && google.maps?.LatLngBounds
              ? new google.maps.LatLngBounds()
              : null;

          for (const plan of segmentPlans) {
            if (plan.kind === 'direct') {
              const directPath = interpolateDirectSegment(plan.from, plan.to);
              const dist = haversineDistanceMeters(plan.from, plan.to);
              rawSegments.push({
                path: directPath,
                segmentMode: 'direct',
                distanceMeters: dist,
                durationMillis: 0,
              });
              if (mergedViewport) {
                mergedViewport.extend({
                  lat: plan.from.lat,
                  lng: plan.from.lng,
                });
                mergedViewport.extend({ lat: plan.to.lat, lng: plan.to.lng });
              }
              continue;
            }

            if (!routesLib) {
              return {
                emptyError: 'Google Maps routing library is still loading.',
              };
            }

            const origin = {
              lat: plan.stops[0].lat,
              lng: plan.stops[0].lng,
            };
            const destination = {
              lat: plan.stops[plan.stops.length - 1].lat,
              lng: plan.stops[plan.stops.length - 1].lng,
            };
            const intermediates = plan.stops.slice(1, -1).map((wp) => ({
              location: { lat: wp.lat, lng: wp.lng },
            }));

            const request: google.maps.routes.ComputeRoutesRequest = {
              origin,
              destination,
              ...(intermediates.length > 0 ? { intermediates } : {}),
              travelMode,
              polylineQuality: 'HIGH_QUALITY',
              fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
            };

            const routeResponse = await routesLib.Route.computeRoutes(request);
            const primaryRoute = routeResponse?.routes?.[0];
            if (
              !primaryRoute ||
              !primaryRoute.path ||
              primaryRoute.path.length < 2
            ) {
              return {
                emptyError:
                  'No map route found between stops. Try toggling a stop to Direct Trail (or right-click / hold on the map) to connect off-map paths directly.',
              };
            }

            const path = primaryRoute.path.map((pt) => ({
              lat: pt.lat,
              lng: pt.lng,
            }));
            const segDist =
              primaryRoute.distanceMeters ?? measurePolylineMeters(path);

            rawSegments.push({
              path,
              segmentMode: 'routed',
              distanceMeters: segDist,
              durationMillis: primaryRoute.durationMillis ?? 0,
            });

            if (mergedViewport) {
              if (primaryRoute.viewport) {
                mergedViewport.union(primaryRoute.viewport);
              } else {
                path.forEach((pt) => mergedViewport?.extend(pt));
              }
            }
          }

          const totalDistanceMeters = rawSegments.reduce(
            (sum, s) => sum + s.distanceMeters,
            0
          );
          const totalDurationMillis = rawSegments.reduce(
            (sum, s) => sum + s.durationMillis,
            0
          );

          const targetMaxPoints =
            configRef.current.exportDensity === 'high' ? 600 : 360;
          const totalPathMeters = Math.max(
            1,
            rawSegments.reduce(
              (sum, s) => sum + measurePolylineMeters(s.path),
              0
            )
          );

          const sampledTagged: Array<
            LatLngPoint & { segmentMode: SegmentMode }
          > = [];

          rawSegments.forEach((seg, segIdx) => {
            const segMeters = measurePolylineMeters(seg.path);
            const segBudget = Math.max(
              seg.segmentMode === 'direct' ? 4 : 8,
              Math.round((segMeters / totalPathMeters) * targetMaxPoints)
            );
            const sampledSeg = preparePathSamples(seg.path, segBudget);
            sampledSeg.forEach((pt, ptIdx) => {
              if (segIdx > 0 && ptIdx === 0) {
                // Skip seam duplicate; the outgoing point already holds its incoming leg mode
                return;
              }
              sampledTagged.push({
                lat: pt.lat,
                lng: pt.lng,
                segmentMode: seg.segmentMode,
              });
            });
          });

          if (!cancelled) {
            setLoadingStage('elevation');
          }

          let elevatedPoints: Array<
            LatLngPoint & {
              eleMeters: number;
              resolutionMeters?: number;
              segmentMode: SegmentMode;
            }
          > = [];

          const activeEleLib = elevationLibRef.current;
          let usedGoogleJs = false;

          if (!googleJsElevationDenied && activeEleLib) {
            try {
              const elevator = new activeEleLib.ElevationService();
              const chunkSize = 300;
              const collected: Array<
                LatLngPoint & {
                  eleMeters: number;
                  resolutionMeters?: number;
                  segmentMode: SegmentMode;
                }
              > = [];

              for (let i = 0; i < sampledTagged.length; i += chunkSize) {
                const chunk = sampledTagged.slice(i, i + chunkSize);
                const eleResponse = await elevator.getElevationForLocations({
                  locations: chunk.map((c) => ({ lat: c.lat, lng: c.lng })),
                });
                const results = eleResponse?.results ?? [];
                chunk.forEach((coord, idx) => {
                  const hit = results[idx];
                  collected.push({
                    lat: coord.lat,
                    lng: coord.lng,
                    eleMeters: hit?.elevation ?? 0,
                    resolutionMeters: hit?.resolution,
                    segmentMode: coord.segmentMode,
                  });
                });
              }
              elevatedPoints = collected;
              usedGoogleJs = true;
            } catch (eleErr: unknown) {
              if (isPermissionDeniedError(eleErr)) {
                googleJsElevationDenied = true;
              } else {
                notifyQuotaExceededIfRelevant(eleErr);
              }
            }
          }

          if (!usedGoogleJs) {
            try {
              const elevations = await fetchServerElevation(
                sampledTagged.map((c) => ({ lat: c.lat, lng: c.lng })),
                abortController.signal
              );
              elevatedPoints = sampledTagged.map((coord, idx) => ({
                lat: coord.lat,
                lng: coord.lng,
                eleMeters: elevations[idx] ?? 0,
                segmentMode: coord.segmentMode,
              }));
            } catch (serverEleErr: unknown) {
              if (
                serverEleErr instanceof DOMException &&
                serverEleErr.name === 'AbortError'
              ) {
                throw serverEleErr;
              }
              console.warn(
                'Elevation fallback unavailable, preserving 2D route:',
                serverEleErr
              );
              if (!cancelled) {
                setError(
                  'Elevation data was temporarily rate-limited; showing flat 2D route. Click Retry to load elevation.'
                );
              }
              elevatedPoints = sampledTagged.map((coord) => ({
                lat: coord.lat,
                lng: coord.lng,
                eleMeters: 0,
                segmentMode: coord.segmentMode,
              }));
            }
          }

          const baseTrack = buildTrackWithMetrics(elevatedPoints, 'raw');
          return {
            baseTrack,
            distanceMeters: totalDistanceMeters,
            durationMillis: totalDurationMillis,
            viewport: mergedViewport,
            routeKey: requestKey,
          };
        };

        activePromise = execute();
        inFlightRef.current = {
          key: requestKey,
          promise: activePromise,
          abortController,
        };
      }

      setIsLoading(true);
      setLoadingStage('routing');
      setError(null);

      activePromise
        .then((res) => {
          if (cancelled) return;
          if (inFlightRef.current?.key === requestKey) {
            inFlightRef.current = null;
          }
          lastFetchedKeyRef.current = requestKey;
          setIsLoading(false);
          setLoadingStage(null);

          if ('emptyError' in res) {
            setRawData(null);
            setError(res.emptyError);
            return;
          }

          setRawData(res);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
          if (inFlightRef.current?.key === requestKey) {
            inFlightRef.current = null;
          }
          lastFetchedKeyRef.current = requestKey;
          notifyQuotaExceededIfRelevant(err);
          console.error('Route computation failed:', err);
          const msg =
            err instanceof Error ? err.message : 'Unable to compute route.';
          setError(msg);
          setRawData(null);
          setIsLoading(false);
          setLoadingStage(null);
        });
    };

    if (lastFetchedKeyRef.current !== null && !inFlightRef.current) {
      setIsLoading(true);
      setLoadingStage('routing');
      debounceTimer = window.setTimeout(startFetch, 150);
    } else {
      startFetch();
    }

    return () => {
      cancelled = true;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
    };
  }, [routesLib, requestKey, effectiveWaypoints.length, importedGpx]);

  const data = useMemo<RouteComputationResult | null>(() => {
    if (!rawData || (!importedGpx && effectiveWaypoints.length < 2)) {
      return null;
    }
    const trackPoints = applySmoothingToTrack(
      rawData.baseTrack,
      config.elevationSmoothing
    );
    const climbs = detectClimbSegments(trackPoints);
    const summary = summarizeTrack(
      trackPoints,
      rawData.distanceMeters,
      rawData.durationMillis
    );
    return {
      trackPoints,
      climbs,
      summary,
      viewport: rawData.viewport,
      routeKey: rawData.routeKey,
    };
  }, [rawData, importedGpx, effectiveWaypoints.length, config.elevationSmoothing]);

  const retry = useCallback(() => {
    lastFetchedKeyRef.current = null;
    inFlightRef.current = null;
    setError(null);
    setRetryCounter((c) => c + 1);
  }, []);

  return {
    data,
    isLoading,
    loadingStage,
    error,
    retry,
    isSdkReady: Boolean(routesLib),
  };
}
