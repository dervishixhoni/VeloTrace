import { useCallback, useState } from 'react';
import type {
  ParsedGpxImport,
  RouteAiAnalysis,
  RouteConfig,
  SavedRoute,
  Waypoint,
} from '../types/route';
import { buildRouteProfile } from '../utils/routeProfile';
import type { RouteComputationResult } from './useRouteAndElevation';

interface UseRouteAnalysisOptions {
  aiEnabled: boolean;
  config: RouteConfig;
  data: RouteComputationResult | null;
  importedGpx: ParsedGpxImport | null;
  isLoading: boolean;
  persistDriveJsonUpdate: (
    nextRoute: SavedRoute,
    successToast?: string
  ) => Promise<SavedRoute | null>;
  waypoints: Waypoint[];
}

export function useRouteAnalysis({
  aiEnabled,
  config,
  data,
  importedGpx,
  isLoading,
  persistDriveJsonUpdate,
  waypoints,
}: UseRouteAnalysisOptions) {
  const [analyzingRouteId, setAnalyzingRouteId] = useState<string | null>(null);

  const handleAnalyzeSavedRoute = useCallback(
    async (route: SavedRoute): Promise<string | null> => {
      if (!aiEnabled) return 'AI route analysis is disabled.';
      const routeKey = route.driveFileId || route.id;
      setAnalyzingRouteId(routeKey);
      try {
        const directSegmentCount = route.waypoints
          .slice(1)
          .filter((wp) => wp.segmentMode === 'direct').length;

        const isOnMap =
          !!data &&
          !isLoading &&
          !importedGpx &&
          route.config.travelMode === config.travelMode &&
          route.config.loopToStart === config.loopToStart &&
          route.waypoints.length === waypoints.length &&
          route.waypoints.every(
            (wp, idx) =>
              wp.lat === waypoints[idx].lat &&
              wp.lng === waypoints[idx].lng &&
              (wp.segmentMode ?? 'routed') ===
                (waypoints[idx].segmentMode ?? 'routed')
          );
        const profile =
          !route.profile?.surface && data && isOnMap
            ? await buildRouteProfile(
                data.trackPoints,
                data.climbs,
                route.config.travelMode
              )
            : route.profile;

        const resp = await fetch('/api/ai/analyze-route', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            routeName: route.name,
            travelMode: route.config.travelMode,
            loopToStart: route.config.loopToStart,
            unitSystem: config.unitSystem,
            distanceMeters: route.summary.distanceMeters,
            elevationGainMeters: route.summary.elevationGainMeters,
            elevationLossMeters: route.summary.elevationLossMeters,
            minElevationMeters: route.summary.minElevationMeters,
            maxElevationMeters: route.summary.maxElevationMeters,
            maxGradePercent: route.summary.maxGradePercent,
            avgGradePercent: route.summary.avgGradePercent,
            waypointCount: route.waypoints.length,
            directSegmentCount,
            waypointLabels: route.waypoints.map((wp) => wp.label),
            climbs: profile?.climbs,
            surface: profile?.surface,
            directMeters: profile?.directMeters,
          }),
        });

        const payload = (await resp.json().catch(() => ({}))) as {
          analysis?: RouteAiAnalysis;
          error?: string;
        };

        if (!resp.ok || !payload.analysis) {
          return payload.error || 'Unable to analyze route right now.';
        }

        const saved = await persistDriveJsonUpdate(
          {
            ...route,
            aiAnalysis: payload.analysis,
            ...(profile ? { profile } : {}),
          },
          `Saved AI analysis for "${route.name}".`
        );

        return saved
          ? null
          : 'Analysis generated, but could not save to Drive.';
      } catch {
        return 'Unable to reach the AI analysis service.';
      } finally {
        setAnalyzingRouteId(null);
      }
    },
    [
      aiEnabled,
      config,
      data,
      importedGpx,
      isLoading,
      persistDriveJsonUpdate,
      waypoints,
    ]
  );

  return { analyzingRouteId, handleAnalyzeSavedRoute };
}
