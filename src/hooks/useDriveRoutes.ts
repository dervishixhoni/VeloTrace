import { useCallback, useEffect, useState } from 'react';
import {
  deleteDriveRoutePair,
  DriveAuthExpiredError,
  type DriveUser,
  getAccessToken,
  googleSignIn,
  initAuth,
  listDriveRoutes,
  logout,
  sanitizeRouteBaseName,
  saveRoutePairToDrive,
  updateDriveRouteJson,
} from '../services/googleDrive';
import type { RouteConfig, SavedRoute, Waypoint } from '../types/route';
import { buildGpx11String } from '../utils/gpx';
import { buildRouteProfile } from '../utils/routeProfile';
import {
  buildSavedRouteName,
  LEGACY_SAVED_ROUTES_KEY,
  loadLegacyLocalRoutes,
  makeId,
} from '../utils/workspace';
import type { RouteComputationResult } from './useRouteAndElevation';

export type PendingDriveModal =
  | {
      kind: 'overwrite';
      existingRoute: SavedRoute;
      routePayload: SavedRoute;
      gpxXml: string;
    }
  | {
      kind: 'delete';
      route: SavedRoute;
    };

interface UseDriveRoutesOptions {
  data: RouteComputationResult | null;
  waypoints: Waypoint[];
  routeName: string;
  config: RouteConfig;
  aiEnabled: boolean;
  showToast: (msg: string) => void;
}

export function useDriveRoutes({
  data,
  waypoints,
  routeName,
  config,
  aiEnabled,
  showToast,
}: UseDriveRoutesOptions) {
  // Google Drive Auth & Routes state
  const [driveUser, setDriveUser] = useState<DriveUser | null>(null);
  const [needsDriveAuth, setNeedsDriveAuth] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [driveRoutes, setDriveRoutes] = useState<SavedRoute[]>([]);
  const [isLoadingDriveRoutes, setIsLoadingDriveRoutes] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [isSavingToDrive, setIsSavingToDrive] = useState(false);
  const [pendingDriveModal, setPendingDriveModal] =
    useState<PendingDriveModal | null>(null);
  const [isExecutingDriveModal, setIsExecutingDriveModal] = useState(false);
  const [localLegacyRoutes, setLocalLegacyRoutes] = useState<SavedRoute[]>(
    loadLegacyLocalRoutes
  );
  const [updatingDriveRouteId, setUpdatingDriveRouteId] = useState<
    string | null
  >(null);

  const fetchDriveRoutesWithToken = useCallback(async (token: string) => {
    setIsLoadingDriveRoutes(true);
    setDriveError(null);
    try {
      const items = await listDriveRoutes(token);
      setDriveRoutes(items);
    } catch (err: unknown) {
      if (err instanceof DriveAuthExpiredError) {
        setNeedsDriveAuth(true);
        setDriveError(err.message);
      } else {
        setDriveError(
          err instanceof Error
            ? err.message
            : 'Unable to load routes from Google Drive.'
        );
      }
    } finally {
      setIsLoadingDriveRoutes(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = initAuth(
      (user, token) => {
        setDriveUser(user);
        setNeedsDriveAuth(false);
        void fetchDriveRoutesWithToken(token);
      },
      (user) => {
        setDriveUser(user);
        setNeedsDriveAuth(true);
        if (!user) {
          setDriveRoutes([]);
        }
      }
    );
    return () => unsubscribe();
  }, [fetchDriveRoutesWithToken]);

  const handleGoogleSignIn = useCallback(async (): Promise<string | null> => {
    setIsSigningIn(true);
    setDriveError(null);
    try {
      const { user, accessToken } = await googleSignIn();
      setDriveUser(user);
      setNeedsDriveAuth(false);
      await fetchDriveRoutesWithToken(accessToken);
      return accessToken;
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Google Sign-In was canceled.';
      setDriveError(msg);
      showToast('Google Drive sign-in canceled or failed.');
      return null;
    } finally {
      setIsSigningIn(false);
    }
  }, [fetchDriveRoutesWithToken, showToast]);

  const handleGoogleSignOut = useCallback(async () => {
    await logout();
    setDriveUser(null);
    setNeedsDriveAuth(true);
    setDriveRoutes([]);
    setDriveError(null);
    showToast('Signed out of Google Drive.');
  }, [showToast]);

  const handleRefreshDriveRoutes = useCallback(() => {
    const token = getAccessToken();
    if (!token) {
      setNeedsDriveAuth(true);
      return;
    }
    void fetchDriveRoutesWithToken(token);
  }, [fetchDriveRoutesWithToken]);

  const performSaveToDrive = useCallback(
    async (
      token: string,
      routePayload: SavedRoute,
      gpxXml: string,
      overwriteExisting?: { driveFileId: string; driveGpxFileId?: string }
    ) => {
      setIsSavingToDrive(true);
      setDriveError(null);
      try {
        const saved = await saveRoutePairToDrive({
          token,
          route: routePayload,
          gpxXml,
          overwriteExisting,
        });
        setDriveRoutes((prev) => {
          const without = prev.filter(
            (r) => r.driveFileId !== saved.driveFileId
          );
          return [saved, ...without];
        });
        showToast(`Saved "${saved.name}" (.gpx + .json) to Google Drive.`);
      } catch (err: unknown) {
        if (err instanceof DriveAuthExpiredError) {
          setNeedsDriveAuth(true);
          setDriveError(err.message);
          showToast('Google Drive session expired. Please sign in again.');
        } else {
          const msg =
            err instanceof Error
              ? err.message
              : 'Failed to save to Google Drive.';
          setDriveError(msg);
          showToast(msg);
        }
      } finally {
        setIsSavingToDrive(false);
      }
    },
    [showToast]
  );

  const handleSaveCurrentRoute = useCallback(async () => {
    if (!data || waypoints.length < 2) return;

    let token = getAccessToken();
    if (!token) {
      token = await handleGoogleSignIn();
      if (!token) return;
    }

    let profile: SavedRoute['profile'];
    if (aiEnabled) {
      setIsSavingToDrive(true);
      try {
        profile = await buildRouteProfile(
          data.trackPoints,
          data.climbs,
          config.travelMode
        );
      } finally {
        setIsSavingToDrive(false);
      }
    }

    const finalName = buildSavedRouteName(
      routeName,
      data.summary.distanceMeters,
      config.unitSystem
    );
    const routePayload: SavedRoute = {
      id: makeId('route'),
      name: finalName,
      createdAt: new Date().toISOString(),
      waypoints,
      config,
      summary: data.summary,
      ...(profile ? { profile } : {}),
    };

    const gpxXml = buildGpx11String({
      routeName: finalName,
      waypoints,
      trackPoints: data.trackPoints,
      includeWaypoints: true,
      travelMode: config.travelMode,
    });

    const targetSlug = sanitizeRouteBaseName(finalName);
    const existingMatch = driveRoutes.find(
      (r) => sanitizeRouteBaseName(r.name) === targetSlug
    );

    if (existingMatch && existingMatch.driveFileId) {
      // Explicit confirmation required before overwriting existing Drive files
      setPendingDriveModal({
        kind: 'overwrite',
        existingRoute: existingMatch,
        routePayload: {
          ...routePayload,
          id: existingMatch.id,
          createdAt: existingMatch.createdAt,
        },
        gpxXml,
      });
      return;
    }

    await performSaveToDrive(token, routePayload, gpxXml);
  }, [
    data,
    waypoints,
    routeName,
    config,
    driveRoutes,
    aiEnabled,
    handleGoogleSignIn,
    performSaveToDrive,
  ]);

  const handleDeleteLocalLegacyRoute = useCallback((id: string) => {
    setLocalLegacyRoutes((prev) => {
      const next = prev.filter((r) => r.id !== id);
      try {
        window.localStorage.setItem(
          LEGACY_SAVED_ROUTES_KEY,
          JSON.stringify(next)
        );
      } catch {
        // ignore storage failures
      }
      return next;
    });
  }, []);

  const handleConfirmOverwrite = useCallback(
    async (asNewCopy: boolean) => {
      if (!pendingDriveModal || pendingDriveModal.kind !== 'overwrite') return;
      const token = getAccessToken();
      if (!token) {
        setPendingDriveModal(null);
        setNeedsDriveAuth(true);
        return;
      }

      setIsExecutingDriveModal(true);
      try {
        if (asNewCopy) {
          const stamp = new Date().toISOString().slice(11, 16).replace(':', '');
          const copyName = `${pendingDriveModal.routePayload.name} (${stamp})`;
          const copyPayload: SavedRoute = {
            ...pendingDriveModal.routePayload,
            id: makeId('route'),
            name: copyName,
            createdAt: new Date().toISOString(),
          };
          const copyGpx = buildGpx11String({
            routeName: copyName,
            waypoints: copyPayload.waypoints,
            trackPoints: data?.trackPoints ?? [],
            includeWaypoints: true,
            travelMode: copyPayload.config.travelMode,
          });
          await performSaveToDrive(token, copyPayload, copyGpx);
        } else {
          await performSaveToDrive(
            token,
            pendingDriveModal.routePayload,
            pendingDriveModal.gpxXml,
            {
              driveFileId: pendingDriveModal.existingRoute.driveFileId!,
              driveGpxFileId: pendingDriveModal.existingRoute.driveGpxFileId,
            }
          );
        }
        setPendingDriveModal(null);
      } finally {
        setIsExecutingDriveModal(false);
      }
    },
    [pendingDriveModal, data?.trackPoints, performSaveToDrive]
  );

  const handleConfirmDeleteDrive = useCallback(async () => {
    if (!pendingDriveModal || pendingDriveModal.kind !== 'delete') return;
    const token = getAccessToken();
    if (!token) {
      setPendingDriveModal(null);
      setNeedsDriveAuth(true);
      return;
    }

    setIsExecutingDriveModal(true);
    try {
      await deleteDriveRoutePair(token, pendingDriveModal.route);
      setDriveRoutes((prev) =>
        prev.filter(
          (r) => r.driveFileId !== pendingDriveModal.route.driveFileId
        )
      );
      showToast(`Deleted "${pendingDriveModal.route.name}" from Google Drive.`);
      setPendingDriveModal(null);
    } catch (err: unknown) {
      if (err instanceof DriveAuthExpiredError) {
        setNeedsDriveAuth(true);
        setDriveError(err.message);
      } else {
        setDriveError(
          err instanceof Error
            ? err.message
            : 'Unable to delete route from Google Drive.'
        );
      }
      setPendingDriveModal(null);
    } finally {
      setIsExecutingDriveModal(false);
    }
  }, [pendingDriveModal, showToast]);

  const persistDriveJsonUpdate = useCallback(
    async (
      nextRoute: SavedRoute,
      successToast?: string
    ): Promise<SavedRoute | null> => {
      let token = getAccessToken();
      if (!token) {
        token = await handleGoogleSignIn();
        if (!token) return null;
      }

      const routeKey = nextRoute.driveFileId || nextRoute.id;
      setUpdatingDriveRouteId(routeKey);
      setDriveError(null);
      try {
        const updated = await updateDriveRouteJson({
          token,
          route: nextRoute,
        });
        setDriveRoutes((prev) =>
          prev.map((item) =>
            (item.driveFileId || item.id) ===
            (updated.driveFileId || updated.id)
              ? updated
              : item
          )
        );
        if (successToast) {
          showToast(successToast);
        }
        return updated;
      } catch (err: unknown) {
        if (err instanceof DriveAuthExpiredError) {
          setNeedsDriveAuth(true);
          setDriveError(err.message);
          showToast('Google Drive session expired. Please sign in again.');
        } else {
          const msg =
            err instanceof Error
              ? err.message
              : 'Failed to update route in Google Drive.';
          setDriveError(msg);
          showToast(msg);
        }
        return null;
      } finally {
        setUpdatingDriveRouteId(null);
      }
    },
    [handleGoogleSignIn, showToast]
  );

  const handleToggleRouteCompleted = useCallback(
    async (route: SavedRoute) => {
      const nextCompleted = !route.completed;
      const nextDate = nextCompleted
        ? route.completedAt?.slice(0, 10) ||
          new Date().toISOString().slice(0, 10)
        : route.completedAt;
      await persistDriveJsonUpdate(
        {
          ...route,
          completed: nextCompleted,
          completedAt: nextDate,
        },
        nextCompleted
          ? `Marked "${route.name}" as completed.`
          : `Moved "${route.name}" to planned.`
      );
    },
    [persistDriveJsonUpdate]
  );

  const handleSaveRouteCompletionDetails = useCallback(
    async (
      route: SavedRoute,
      patch: {
        completed: boolean;
        completedAt?: string;
        completionNotes: string;
      }
    ) => {
      await persistDriveJsonUpdate(
        {
          ...route,
          completed: patch.completed,
          completedAt: patch.completedAt,
          completionNotes: patch.completionNotes,
        },
        `Saved notes for "${route.name}".`
      );
    },
    [persistDriveJsonUpdate]
  );

  return {
    driveUser,
    needsDriveAuth,
    isSigningIn,
    driveRoutes,
    isLoadingDriveRoutes,
    driveError,
    isSavingToDrive,
    pendingDriveModal,
    setPendingDriveModal,
    isExecutingDriveModal,
    localLegacyRoutes,
    updatingDriveRouteId,
    handleGoogleSignIn,
    handleGoogleSignOut,
    handleRefreshDriveRoutes,
    handleSaveCurrentRoute,
    handleDeleteLocalLegacyRoute,
    handleConfirmOverwrite,
    handleConfirmDeleteDrive,
    persistDriveJsonUpdate,
    handleToggleRouteCompleted,
    handleSaveRouteCompletionDetails,
  };
}
