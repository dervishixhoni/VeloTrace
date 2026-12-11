import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import type {
  ClimbSegment,
  ElevationTrackPoint,
  LatLngPoint,
  ParsedGpxImport,
  RouteConfig,
  RouteSummary,
  Waypoint,
} from '../types/route';
import {
  applySmoothingToTrack,
  buildTrackWithMetrics,
  detectClimbSegments,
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
    .map((w) => `${w.lat.toFixed(5)},${w.lng.toFixed(5)}`)
    .join('|');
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
        const firstValid = raw.find((p) => p.eleMeters !== null)?.eleMeters ?? 0;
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
        const elevations = await fetchServerElevation(sampled, controller.signal);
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

  const effectiveWaypoints =
    config.loopToStart && waypoints.length >= 2
      ? [...waypoints, waypoints[0]]
      : waypoints;

  const waypointsKey = serializeWaypointsKey(effectiveWaypoints);
  const requestKey =
    !importedGpx && effectiveWaypoints.length >= 2
      ? `${waypointsKey}::${config.travelMode}::${config.avoidHighways ? 1 : 0}${config.avoidTolls ? 1 : 0}${config.avoidFerries ? 1 : 0}::${config.exportDensity}::${retryCounter}`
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

    if (!routesLib) {
      return;
    }

    if (lastFetchedKeyRef.current === requestKey) {
      return;
    }

    // Abort any obsolete request for a different route key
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
          const currentWps =
            configRef.current.loopToStart && waypointsRef.current.length >= 2
              ? [...waypointsRef.current, waypointsRef.current[0]]
              : waypointsRef.current;

          const origin = { lat: currentWps[0].lat, lng: currentWps[0].lng };
          const destination = {
            lat: currentWps[currentWps.length - 1].lat,
            lng: currentWps[currentWps.length - 1].lng,
          };
          const intermediates = currentWps.slice(1, -1).map((wp) => ({
            location: { lat: wp.lat, lng: wp.lng },
          }));

          const travelMode = configRef.current
            .travelMode as google.maps.TravelModeString;

          const request: google.maps.routes.ComputeRoutesRequest = {
            origin,
            destination,
            ...(intermediates.length > 0 ? { intermediates } : {}),
            travelMode,
            polylineQuality: 'HIGH_QUALITY',
            ...(travelMode === 'DRIVING'
              ? {
                  routeModifiers: {
                    avoidHighways: configRef.current.avoidHighways,
                    avoidTolls: configRef.current.avoidTolls,
                    avoidFerries: configRef.current.avoidFerries,
                  },
                }
              : {}),
            fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
          };

          const routeResponse = await routesLib.Route.computeRoutes(request);
          const primaryRoute = routeResponse?.routes?.[0];
          if (!primaryRoute || !primaryRoute.path || primaryRoute.path.length < 2) {
            return {
              emptyError:
                travelMode === 'BICYCLING'
                  ? 'No cycling route found between these points. Try adjusting waypoints or switching to Walking or Driving fallback.'
                  : 'No route found between these waypoints.',
            };
          }

          const rawPath: LatLngPoint[] = primaryRoute.path.map((pt) => ({
            lat: pt.lat,
            lng: pt.lng,
          }));

          const targetMaxPoints =
            configRef.current.exportDensity === 'high' ? 600 : 360;
          const sampledLocations = preparePathSamples(rawPath, targetMaxPoints);

          if (!cancelled) {
            setLoadingStage('elevation');
          }

          let elevatedPoints: Array<
            LatLngPoint & { eleMeters: number; resolutionMeters?: number }
          > = [];

          const activeEleLib = elevationLibRef.current;
          let usedGoogleJs = false;

          if (!googleJsElevationDenied && activeEleLib) {
            try {
              const elevator = new activeEleLib.ElevationService();
              const chunkSize = 300;
              const collected: Array<
                LatLngPoint & { eleMeters: number; resolutionMeters?: number }
              > = [];

              for (let i = 0; i < sampledLocations.length; i += chunkSize) {
                const chunk = sampledLocations.slice(i, i + chunkSize);
                const eleResponse = await elevator.getElevationForLocations({
                  locations: chunk,
                });
                const results = eleResponse?.results ?? [];
                chunk.forEach((coord, idx) => {
                  const hit = results[idx];
                  collected.push({
                    lat: coord.lat,
                    lng: coord.lng,
                    eleMeters: hit?.elevation ?? 0,
                    resolutionMeters: hit?.resolution,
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
                sampledLocations,
                abortController.signal
              );
              elevatedPoints = sampledLocations.map((coord, idx) => ({
                lat: coord.lat,
                lng: coord.lng,
                eleMeters: elevations[idx] ?? 0,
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
              elevatedPoints = sampledLocations.map((coord) => ({
                lat: coord.lat,
                lng: coord.lng,
                eleMeters: 0,
              }));
            }
          }

          const baseTrack = buildTrackWithMetrics(elevatedPoints, 'raw');
          return {
            baseTrack,
            distanceMeters: primaryRoute.distanceMeters ?? 0,
            durationMillis: primaryRoute.durationMillis ?? 0,
            viewport: primaryRoute.viewport ?? null,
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

    // Debounce rapid clicks/drags on an active route while keeping initial load immediate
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

  // Apply elevation smoothing instantaneously in memory whenever user toggles smoothing level
  const data = useMemo<RouteComputationResult | null>(() => {
    if (!rawData) return null;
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
  }, [rawData, config.elevationSmoothing]);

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
