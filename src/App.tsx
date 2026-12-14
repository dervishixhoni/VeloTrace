import { useCallback, useEffect, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  Activity,
  ChevronUp,
  Download,
  LocateFixed,
  Maximize2,
  Menu,
  Share2,
  X,
} from 'lucide-react';
import { ElevationProfileChart } from './components/ElevationProfileChart';
import { GpxExportModal } from './components/GpxExportModal';
import { RouteMapCanvas } from './components/RouteMapCanvas';
import { RouteWorkbench, type WorkbenchTab } from './components/RouteWorkbench';
import { useRouteAndElevation } from './hooks/useRouteAndElevation';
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
} from './services/googleDrive';
import type {
  LatLngPoint,
  ParsedGpxImport,
  RouteAiAnalysis,
  RouteConfig,
  SavedRoute,
  SupportedTravelMode,
  UnitSystem,
  Waypoint,
} from './types/route';
import { formatDistance, formatElevation } from './utils/geo';
import { buildGpx11String } from './utils/gpx';
import { buildRouteProfile } from './utils/routeProfile';
import {
  decodeShareRouteToken,
  encodeShareRouteToken,
} from './utils/shareLink';

declare global {
  interface Window {
    __MAPS_API_KEY__?: string;
  }
}

// Production: injected into index.html by server.ts. Dev: read from .env by Vite.
const MAPS_API_KEY =
  window.__MAPS_API_KEY__ ||
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string);
const LEGACY_SAVED_ROUTES_KEY = 'velotrace_saved_routes_v1';

const DEFAULT_CONFIG: RouteConfig = {
  travelMode: 'WALKING',
  loopToStart: false,
  unitSystem: 'metric',
  exportDensity: 'standard',
  elevationSmoothing: 'balanced',
};

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

// "<name>-<distance>-<YYYY-MM-DD-HHmm>", e.g. "route-42.3km-2026-12-11-1430".
// An earlier suffix is replaced so re-saving a loaded route doesn't stack them.
function buildSavedRouteName(
  name: string,
  distanceMeters: number,
  unit: UnitSystem,
  at = new Date()
): string {
  const base = name
    .trim()
    .replace(/-\d+(?:\.\d+)?(?:km|mi)-\d{4}-\d{2}-\d{2}-\d{4}$/, '');
  const prefix = !base || base === 'Untitled Cycling Route' ? 'route' : base;
  const distance = formatDistance(distanceMeters, unit).replace(' ', '');
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}${pad(at.getMinutes())}`;
  return `${prefix}-${distance}-${date}-${time}`;
}

function loadLegacyLocalRoutes(): SavedRoute[] {
  try {
    const raw = window.localStorage.getItem(LEGACY_SAVED_ROUTES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

type PendingDriveModal =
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

const NAV_ITEMS: ReadonlyArray<{ id: WorkbenchTab; label: string }> = [
  { id: 'builder', label: 'Route Builder' },
  { id: 'import', label: 'Import URL' },
  { id: 'climbs', label: 'Climbs' },
  { id: 'saved', label: 'Saved' },
];

function WorkspaceShell({ quotaExceeded }: { quotaExceeded: boolean }) {
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('builder');
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [isMobileElevationOpen, setIsMobileElevationOpen] = useState(false);
  const [sheetDragY, setSheetDragY] = useState(0);
  const [isDraggingSheet, setIsDraggingSheet] = useState(false);
  const sheetDragStartYRef = useRef<number | null>(null);
  const sheetDragStartTimeRef = useRef<number>(0);

  const [routeName, setRouteName] = useState('Untitled Cycling Route');
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [importedGpx, setImportedGpx] = useState<ParsedGpxImport | null>(null);
  const [config, setConfig] = useState<RouteConfig>(DEFAULT_CONFIG);
  const [mapType, setMapType] = useState<'satellite' | 'terrain' | 'roadmap'>(
    'satellite'
  );
  const [selectedClimbIndex, setSelectedClimbIndex] = useState<number | null>(
    null
  );
  const [hoveredPointIndex, setHoveredPointIndex] = useState<number | null>(
    null
  );
  const [fitTrigger, setFitTrigger] = useState(0);
  const [autoFitNonce, setAutoFitNonce] = useState(1);
  const [userLocation, setUserLocation] = useState<LatLngPoint | null>(null);
  const [locateTrigger, setLocateTrigger] = useState(0);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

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
  const [aiEnabled, setAiEnabled] = useState(false);
  const [analyzingRouteId, setAnalyzingRouteId] = useState<string | null>(null);
  const [updatingDriveRouteId, setUpdatingDriveRouteId] = useState<string | null>(
    null
  );
  const [isSharingLink, setIsSharingLink] = useState(false);

  const waypointsLenRef = useRef(0);
  waypointsLenRef.current = waypoints.length;

  const { data, isLoading, loadingStage, error, retry } = useRouteAndElevation(
    waypoints,
    config,
    importedGpx
  );

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 2800);
  }, []);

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

  useEffect(() => {
    let active = true;
    fetch('/api/ai/status')
      .then((resp) => (resp.ok ? resp.json() : { enabled: false }))
      .then((payload: { enabled?: boolean }) => {
        if (active) {
          setAiEnabled(Boolean(payload?.enabled));
        }
      })
      .catch(() => {
        if (active) {
          setAiEnabled(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shareToken = params.get('r');
    if (!shareToken) return;

    let cancelled = false;
    void decodeShareRouteToken(shareToken).then((decoded) => {
      if (cancelled) return;
      if (!decoded) {
        showToast('Shared route link is invalid or corrupted.');
        return;
      }
      setImportedGpx(null);
      setSelectedClimbIndex(null);
      setHoveredPointIndex(null);
      setRouteName(decoded.routeName);
      setWaypoints(decoded.waypoints);
      setConfig((prev) => ({
        ...prev,
        travelMode: decoded.travelMode,
        loopToStart: decoded.loopToStart,
      }));
      setAutoFitNonce((n) => n + 1);
      setActiveTab('builder');
      showToast(
        `Loaded shared route "${decoded.routeName}" (${decoded.waypoints.length} stops)`
      );

      const cleanUrl = `${window.location.pathname}${window.location.hash}`;
      window.history.replaceState({}, '', cleanUrl);
    });

    return () => {
      cancelled = true;
    };
  }, [showToast]);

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

  const requestUserLocation = useCallback(
    (manualTrigger: boolean) => {
      if (!navigator.geolocation) {
        if (manualTrigger) {
          showToast('Geolocation is not supported by your browser.');
        }
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords: LatLngPoint = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
          };
          setUserLocation(coords);
          if (manualTrigger || waypointsLenRef.current === 0) {
            setLocateTrigger((c) => c + 1);
          }
        },
        () => {
          if (manualTrigger) {
            showToast(
              'Location permission unavailable. Search or pan the map.'
            );
          }
        },
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
      );
    },
    [showToast]
  );

  useEffect(() => {
    requestUserLocation(false);
  }, [requestUserLocation]);

  useEffect(() => {
    if (!isMobileElevationOpen) {
      setSheetDragY(0);
      setIsDraggingSheet(false);
      sheetDragStartYRef.current = null;
      return;
    }

    const htmlStyle = document.documentElement.style;
    const bodyStyle = document.body.style;
    const prevHtmlOverscroll = htmlStyle.overscrollBehaviorY;
    const prevBodyOverscroll = bodyStyle.overscrollBehaviorY;
    const prevBodyOverflow = bodyStyle.overflow;

    htmlStyle.overscrollBehaviorY = 'contain';
    bodyStyle.overscrollBehaviorY = 'contain';
    bodyStyle.overflow = 'hidden';

    return () => {
      htmlStyle.overscrollBehaviorY = prevHtmlOverscroll;
      bodyStyle.overscrollBehaviorY = prevBodyOverscroll;
      bodyStyle.overflow = prevBodyOverflow;
    };
  }, [isMobileElevationOpen]);

  const handleAddWaypoint = useCallback((wp: Omit<Waypoint, 'id'>) => {
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setWaypoints((prev) => [...prev, { ...wp, id: makeId('wp') }]);
  }, []);

  const handleMapClick = useCallback(
    (coords: LatLngPoint) => {
      if (importedGpx) return;
      setSelectedClimbIndex(null);
      setWaypoints((prev) => [
        ...prev,
        {
          id: makeId('wp'),
          label: `Pin ${prev.length + 1}`,
          lat: coords.lat,
          lng: coords.lng,
          source: 'map-click',
          segmentMode: 'routed',
        },
      ]);
    },
    [importedGpx]
  );

  const handleMapDirectTrail = useCallback(
    (coords: LatLngPoint) => {
      if (importedGpx) return;
      setSelectedClimbIndex(null);
      setWaypoints((prev) => {
        const isFirst = prev.length === 0;
        const nextWp: Waypoint = {
          id: makeId('wp'),
          label: isFirst ? 'Pin 1' : `Direct ${prev.length + 1}`,
          lat: coords.lat,
          lng: coords.lng,
          source: 'map-click',
          segmentMode: isFirst ? 'routed' : 'direct',
        };
        return [...prev, nextWp];
      });
      showToast(
        waypointsLenRef.current === 0
          ? 'Dropped start pin.'
          : 'Dropped Direct Trail straight-line stop.'
      );
    },
    [importedGpx, showToast]
  );

  const handleMarkerDragEnd = useCallback(
    (id: string, coords: LatLngPoint) => {
      if (importedGpx) return;
      setSelectedClimbIndex(null);
      setWaypoints((prev) =>
        prev.map((wp) =>
          wp.id === id ? { ...wp, lat: coords.lat, lng: coords.lng } : wp
        )
      );
    },
    [importedGpx]
  );

  const handleRemoveWaypoint = useCallback((id: string) => {
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setWaypoints((prev) => {
      const filtered = prev.filter((wp) => wp.id !== id);
      if (filtered.length > 0 && filtered[0].segmentMode === 'direct') {
        filtered[0] = { ...filtered[0], segmentMode: 'routed' };
      }
      return filtered;
    });
  }, []);

  const handleReorderWaypoint = useCallback((from: number, to: number) => {
    if (from === to) return;
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setWaypoints((prev) => {
      if (to < 0 || to >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(from, 1);
      copy.splice(to, 0, item);
      if (copy.length > 0 && copy[0].segmentMode === 'direct') {
        copy[0] = { ...copy[0], segmentMode: 'routed' };
      }
      return copy;
    });
  }, []);

  const handleReverseWaypoints = useCallback(() => {
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setWaypoints((prev) => {
      if (prev.length < 2) return prev;
      const edgeModes = prev
        .slice(1)
        .map((w) => w.segmentMode ?? 'routed')
        .reverse();
      return [...prev].reverse().map((wp, idx) => ({
        ...wp,
        segmentMode: idx === 0 ? 'routed' : edgeModes[idx - 1],
      }));
    });
  }, []);

  const handleClearWaypoints = useCallback(() => {
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setHoveredPointIndex(null);
    setWaypoints([]);
    setRouteName('Untitled Cycling Route');
  }, []);

  const handleImportWaypoints = useCallback(
    (
      name: string,
      wps: Array<{ label: string; lat: number; lng: number }>,
      mode?: SupportedTravelMode
    ) => {
      setImportedGpx(null);
      setSelectedClimbIndex(null);
      setHoveredPointIndex(null);
      setRouteName(name);
      setWaypoints(
        wps.map((w) => ({
          id: makeId('wp'),
          label: w.label,
          lat: w.lat,
          lng: w.lng,
          source: 'url-import',
          segmentMode: 'routed',
        }))
      );
      if (mode) {
        setConfig((prev) => ({
          ...prev,
          travelMode: mode === 'DRIVING' ? 'DRIVING' : 'WALKING',
          loopToStart: false,
        }));
      }
      setAutoFitNonce((n) => n + 1);
    },
    []
  );

  const handleImportGpxFile = useCallback(
    (parsed: ParsedGpxImport) => {
      setSelectedClimbIndex(null);
      setHoveredPointIndex(null);
      setRouteName(parsed.name);
      setWaypoints(parsed.waypoints);
      setImportedGpx(parsed);
      setAutoFitNonce((n) => n + 1);
      showToast(`Loaded GPX "${parsed.name}" (${parsed.rawPoints.length} pts)`);
    },
    [showToast]
  );

  const handleConfigChange = useCallback((patch: Partial<RouteConfig>) => {
    setSelectedClimbIndex(null);
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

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
      ...(aiEnabled
        ? {
            profile: await buildRouteProfile(
              data.trackPoints,
              data.climbs,
              config.travelMode
            ),
          }
        : {}),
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

  const handleLoadSavedRoute = useCallback((saved: SavedRoute) => {
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setHoveredPointIndex(null);
    setRouteName(saved.name);
    setWaypoints(saved.waypoints);
    const normalizedMode: SupportedTravelMode =
      (saved.config as { travelMode?: string }).travelMode === 'DRIVING'
        ? 'DRIVING'
        : 'WALKING';
    setConfig({
      ...DEFAULT_CONFIG,
      ...saved.config,
      travelMode: normalizedMode,
    });
    setAutoFitNonce((n) => n + 1);
    setActiveTab('builder');
  }, []);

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

  const handleShareRoute = useCallback(async () => {
    if (waypoints.length < 2 || isSharingLink) return;
    setIsSharingLink(true);
    try {
      const token = await encodeShareRouteToken({
        routeName,
        waypoints,
        travelMode: config.travelMode,
        loopToStart: config.loopToStart,
      });
      const shareUrl = `${window.location.origin}${window.location.pathname}?r=${token}`;

      let copied = false;
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(shareUrl);
          copied = true;
        } catch {
          copied = false;
        }
      }

      if (!copied) {
        try {
          const textarea = document.createElement('textarea');
          textarea.value = shareUrl;
          textarea.setAttribute('readonly', '');
          textarea.style.position = 'fixed';
          textarea.style.opacity = '0';
          document.body.appendChild(textarea);
          textarea.select();
          copied = document.execCommand('copy');
          document.body.removeChild(textarea);
        } catch {
          copied = false;
        }
      }

      if (copied) {
        showToast('Shareable route link copied to clipboard.');
      } else if (typeof navigator.share === 'function') {
        await navigator.share({
          title: routeName.trim() || 'VeloTrace Route',
          url: shareUrl,
        });
        showToast('Route link shared.');
      } else {
        showToast('Unable to copy link automatically.');
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      showToast(
        err instanceof Error
          ? err.message
          : 'Unable to generate a shareable route link.'
      );
    } finally {
      setIsSharingLink(false);
    }
  }, [
    waypoints,
    isSharingLink,
    routeName,
    config.travelMode,
    config.loopToStart,
    showToast,
  ]);

  const persistDriveJsonUpdate = useCallback(
    async (nextRoute: SavedRoute, successToast?: string): Promise<SavedRoute | null> => {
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
            (item.driveFileId || item.id) === (updated.driveFileId || updated.id)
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

        return saved ? null : 'Analysis generated, but could not save to Drive.';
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

  const trackPoints = data?.trackPoints ?? [];
  const climbs = data?.climbs ?? [];
  const summary = data?.summary ?? null;

  return (
    <div className="min-h-dvh lg:h-dvh w-full flex flex-col bg-topo-canvas text-topo-ink lg:overflow-hidden">
      {quotaExceeded && (
        <div className="bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-100 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/documentation/javascript/usage-and-billing"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 dark:text-amber-50"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Header: [☰ + VeloTrace] on mobile; 3-zone [Brand — Nav — Export GPX] on desktop */}
      <header className="h-14 shrink-0 bg-topo-surface border-b border-topo-border px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-4 lg:gap-8 relative z-30">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setIsMobileNavOpen((open) => !open)}
            className="lg:hidden min-h-[44px] min-w-[44px] -ml-1.5 flex items-center justify-center rounded-md text-topo-ink hover:bg-topo-canvas transition-colors"
            aria-label={
              isMobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'
            }
            aria-expanded={isMobileNavOpen}
          >
            {isMobileNavOpen ? (
              <X className="w-5 h-5" />
            ) : (
              <Menu className="w-5 h-5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('builder');
              setIsMobileNavOpen(false);
            }}
            className="font-display text-lg font-bold tracking-tight text-topo-ink whitespace-nowrap shrink-0"
          >
            VeloTrace
          </button>
        </div>

        {/* Desktop navigation links */}
        <nav
          aria-label="Workspace sections"
          className="hidden lg:flex items-center gap-7"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative py-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'text-topo-ink'
                    : 'text-topo-muted hover:text-topo-ink'
                }`}
              >
                {item.label}
                {isActive && (
                  <motion.span
                    layoutId="desktop-nav-underline"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute left-0 right-0 bottom-0 h-0.5 bg-trail-accent"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={waypoints.length < 2 || isSharingLink}
            onClick={() => void handleShareRoute()}
            aria-label="Share route link"
            title="Share route link"
            className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-2 text-xs font-medium text-topo-ink bg-topo-canvas hover:bg-topo-border/40 border border-topo-border disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[38px]"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Share</span>
          </button>

          <button
            type="button"
            disabled={trackPoints.length < 2 || isLoading}
            onClick={() => setIsExportOpen(true)}
            aria-label="Export GPX"
            title="Export GPX"
            className="inline-flex items-center justify-center gap-2 px-2.5 sm:px-4 py-2 text-xs font-semibold text-white bg-trail-accent hover:bg-trail-accent-hover disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[38px]"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Export GPX</span>
          </button>
        </div>
      </header>

      {/* Mobile hamburger drawer menu */}
      <AnimatePresence>
        {isMobileNavOpen && (
          <div className="lg:hidden relative z-30">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 top-14 bg-black/35 z-20"
              onClick={() => setIsMobileNavOpen(false)}
            />
            <motion.nav
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              aria-label="Mobile workspace sections"
              className="relative z-30 bg-topo-surface border-b border-topo-border shadow-lg px-3 py-2 flex flex-col gap-1"
            >
              {NAV_ITEMS.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setIsMobileNavOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2.5 min-h-[44px] rounded-md text-sm font-medium transition-colors flex items-center justify-between ${
                      isActive
                        ? 'bg-topo-canvas text-trail-accent font-semibold'
                        : 'text-topo-ink hover:bg-topo-canvas'
                    }`}
                  >
                    <span>{item.label}</span>
                    {item.id === 'climbs' && climbs.length > 0 && (
                      <span className="text-xs font-mono tabular-nums text-topo-muted">
                        {climbs.length}
                      </span>
                    )}
                    {item.id === 'saved' && driveRoutes.length > 0 && (
                      <span className="text-xs font-mono tabular-nums text-topo-muted">
                        {driveRoutes.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </motion.nav>
          </div>
        )}
      </AnimatePresence>

      {/* Workspace Body: Map on Top on Mobile (< lg), Workbench Sidebar Left + Map/Chart Right on Desktop (lg:) */}
      <div className="flex-1 flex flex-col lg:flex-row lg:min-h-0 lg:overflow-hidden">
        <RouteWorkbench
          activeTab={activeTab}
          onTabChange={setActiveTab}
          routeName={routeName}
          onRouteNameChange={setRouteName}
          waypoints={waypoints}
          isGpxMode={Boolean(importedGpx)}
          onImportGpxFile={handleImportGpxFile}
          onAddWaypoint={handleAddWaypoint}
          onRemoveWaypoint={handleRemoveWaypoint}
          onReorderWaypoint={handleReorderWaypoint}
          onReverseWaypoints={handleReverseWaypoints}
          onClearWaypoints={handleClearWaypoints}
          onImportWaypoints={handleImportWaypoints}
          config={config}
          onConfigChange={handleConfigChange}
          climbs={climbs}
          selectedClimbIndex={selectedClimbIndex}
          onSelectClimb={setSelectedClimbIndex}
          driveUserEmail={driveUser?.email ?? null}
          needsDriveAuth={needsDriveAuth}
          isSigningIn={isSigningIn}
          onGoogleSignIn={() => void handleGoogleSignIn()}
          onGoogleSignOut={() => void handleGoogleSignOut()}
          driveRoutes={driveRoutes}
          isLoadingDriveRoutes={isLoadingDriveRoutes}
          driveError={driveError}
          onRefreshDriveRoutes={handleRefreshDriveRoutes}
          localLegacyRoutes={localLegacyRoutes}
          isSavingToDrive={isSavingToDrive}
          onSaveCurrentRoute={() => void handleSaveCurrentRoute()}
          onLoadSavedRoute={handleLoadSavedRoute}
          onRequestDeleteDriveRoute={(route) =>
            setPendingDriveModal({ kind: 'delete', route })
          }
          onDeleteLocalLegacyRoute={handleDeleteLocalLegacyRoute}
          aiEnabled={aiEnabled}
          analyzingRouteId={analyzingRouteId}
          updatingDriveRouteId={updatingDriveRouteId}
          onToggleRouteCompleted={handleToggleRouteCompleted}
          onSaveRouteCompletionDetails={handleSaveRouteCompletionDetails}
          onAnalyzeSavedRoute={handleAnalyzeSavedRoute}
          currentSummary={summary}
          routeError={error}
          onRetryRoute={retry}
        />

        <main className="order-1 lg:order-2 shrink-0 lg:shrink lg:flex-1 lg:min-w-0 lg:min-h-0 flex flex-col">
          <div className="h-[44dvh] min-h-[260px] lg:h-auto lg:flex-1 lg:min-h-[300px] relative">
            <RouteMapCanvas
              waypoints={waypoints}
              trackPoints={trackPoints}
              viewport={data?.viewport ?? null}
              climbs={climbs}
              selectedClimbIndex={selectedClimbIndex}
              hoveredIndex={hoveredPointIndex}
              mapType={mapType}
              onMapClick={handleMapClick}
              onMapDirectTrail={handleMapDirectTrail}
              onMarkerDragEnd={handleMarkerDragEnd}
              fitTrigger={fitTrigger}
              autoFitNonce={autoFitNonce}
              userLocation={userLocation}
              locateTrigger={locateTrigger}
            />

            <div className="absolute top-3 right-3 z-20 flex items-center gap-2">
              <div className="flex items-center gap-0.5 p-1 bg-topo-surface/95 backdrop-blur-xs border border-topo-border rounded-md shadow-sm">
                {(['satellite', 'terrain', 'roadmap'] as const).map((type) => {
                  const isActive = mapType === type;
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setMapType(type)}
                      className={`relative px-2.5 py-1 text-[11px] font-medium capitalize rounded transition-colors whitespace-nowrap ${
                        isActive
                          ? 'text-topo-canvas'
                          : 'text-topo-muted hover:text-topo-ink'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="map-type-pill"
                          transition={{
                            type: 'spring',
                            stiffness: 460,
                            damping: 34,
                          }}
                          className="absolute inset-0 bg-topo-ink rounded"
                        />
                      )}
                      <span className="relative z-10">{type}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => requestUserLocation(true)}
                className="p-2 bg-topo-surface/95 backdrop-blur-xs border border-topo-border rounded-md shadow-sm text-topo-ink hover:bg-topo-canvas transition-colors"
                title="Center on my current location"
                aria-label="Center on my current location"
              >
                <LocateFixed className="w-3.5 h-3.5" />
              </button>

              {data?.viewport && (
                <button
                  type="button"
                  onClick={() => setFitTrigger((c) => c + 1)}
                  className="p-2 bg-topo-surface/95 backdrop-blur-xs border border-topo-border rounded-md shadow-sm text-topo-ink hover:bg-topo-canvas transition-colors"
                  title="Fit route to screen"
                  aria-label="Fit route to screen"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {toastMessage && (
              <div className="absolute bottom-3 left-3 z-20 px-3.5 py-2 bg-topo-ink text-topo-canvas text-xs font-medium rounded-md shadow-md">
                {toastMessage}
              </div>
            )}
          </div>

          {/* Mobile-only Elevation Profile trigger section */}
          <div className="lg:hidden bg-topo-surface border-t border-topo-border px-4 py-3 space-y-2">
            <h2 className="font-display text-base font-bold text-topo-ink">
              Elevation Profile
            </h2>
            <button
              type="button"
              onClick={() => setIsMobileElevationOpen(true)}
              className="w-full min-h-[46px] px-3.5 py-2.5 rounded-md border border-topo-border bg-topo-canvas hover:border-trail-accent flex items-center justify-between gap-3 text-left transition-colors"
            >
              <div className="min-w-0 flex items-center gap-2.5">
                <Activity className="w-4 h-4 text-trail-accent shrink-0" />
                {summary && trackPoints.length > 0 ? (
                  <span className="text-xs font-mono tabular-nums text-topo-ink truncate">
                    {formatDistance(summary.distanceMeters, config.unitSystem)}
                    {' · +'}
                    {formatElevation(
                      summary.elevationGainMeters,
                      config.unitSystem
                    )}
                    {' · Max '}
                    {summary.maxGradePercent.toFixed(1)}%
                  </span>
                ) : (
                  <span className="text-xs text-topo-muted truncate">
                    {isLoading
                      ? loadingStage === 'elevation'
                        ? 'Sampling terrain elevation...'
                        : 'Computing route geometry...'
                      : 'Add 2 stops to view elevation chart'}
                  </span>
                )}
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-trail-accent whitespace-nowrap shrink-0">
                Open Chart
                <ChevronUp className="w-4 h-4" />
              </span>
            </button>
          </div>

          {/* Desktop-only docked Elevation Profile */}
          <div className="hidden lg:block">
            <ElevationProfileChart
              variant="docked"
              trackPoints={trackPoints}
              summary={summary}
              climbs={climbs}
              unitSystem={config.unitSystem}
              elevationSmoothing={config.elevationSmoothing}
              isLoading={isLoading}
              loadingStage={loadingStage}
              selectedClimbIndex={selectedClimbIndex}
              hoveredIndex={hoveredPointIndex}
              onHoverPoint={setHoveredPointIndex}
            />
          </div>
        </main>
      </div>

      {/* Mobile Slide-Up Interactive Elevation Overlay Sheet */}
      <AnimatePresence>
        {isMobileElevationOpen && (
          <div
            className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end overscroll-y-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-elevation-sheet-title"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 bg-black/55 backdrop-blur-[1px] touch-none"
              onClick={() => {
                setIsMobileElevationOpen(false);
                setHoveredPointIndex(null);
              }}
            />
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: sheetDragY }}
              exit={{ y: '100%' }}
              transition={
                isDraggingSheet
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 360, damping: 34, mass: 0.85 }
              }
              className="relative z-10 w-full h-[76dvh] max-h-[86dvh] bg-topo-surface border-t border-topo-border rounded-t-2xl rounded-b-none shadow-2xl flex flex-col pb-[env(safe-area-inset-bottom)] overscroll-y-contain"
            >
              {/* Interactive Grab Handle & Sheet Header */}
              <div
                className="touch-none select-none cursor-grab active:cursor-grabbing shrink-0"
                onPointerDown={(e) => {
                  sheetDragStartYRef.current = e.clientY;
                  sheetDragStartTimeRef.current = Date.now();
                  setIsDraggingSheet(true);
                  if (e.currentTarget.setPointerCapture) {
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      // ignore unsupported capture
                    }
                  }
                }}
                onPointerMove={(e) => {
                  if (sheetDragStartYRef.current === null) return;
                  const delta = Math.max(
                    0,
                    e.clientY - sheetDragStartYRef.current
                  );
                  setSheetDragY(delta);
                }}
                onPointerUp={() => {
                  if (sheetDragStartYRef.current === null) return;
                  const elapsed = Date.now() - sheetDragStartTimeRef.current;
                  const shouldClose =
                    sheetDragY > 95 || (sheetDragY > 36 && elapsed < 260);
                  sheetDragStartYRef.current = null;
                  setIsDraggingSheet(false);
                  if (shouldClose) {
                    setSheetDragY(0);
                    setIsMobileElevationOpen(false);
                    setHoveredPointIndex(null);
                  } else {
                    setSheetDragY(0);
                  }
                }}
                onPointerCancel={() => {
                  sheetDragStartYRef.current = null;
                  setIsDraggingSheet(false);
                  setSheetDragY(0);
                }}
              >
                <div className="pt-3 pb-1.5 flex justify-center">
                  <div className="w-12 h-1.5 bg-topo-muted/45 rounded-full" />
                </div>
                <div className="px-4 pb-2.5 border-b border-topo-border flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2
                      id="mobile-elevation-sheet-title"
                      className="font-display text-sm font-bold text-topo-ink"
                    >
                      Elevation Profile
                    </h2>
                    <p className="text-[11px] text-topo-muted truncate">
                      {routeName} · Tap graph or slide sideways to inspect
                    </p>
                  </div>
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      setIsMobileElevationOpen(false);
                      setHoveredPointIndex(null);
                    }}
                    className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-md text-topo-muted hover:text-topo-ink hover:bg-topo-canvas transition-colors"
                    aria-label="Close elevation profile"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <ElevationProfileChart
                  variant="sheet"
                  trackPoints={trackPoints}
                  summary={summary}
                  climbs={climbs}
                  unitSystem={config.unitSystem}
                  elevationSmoothing={config.elevationSmoothing}
                  isLoading={isLoading}
                  loadingStage={loadingStage}
                  selectedClimbIndex={selectedClimbIndex}
                  hoveredIndex={hoveredPointIndex}
                  onHoverPoint={setHoveredPointIndex}
                />
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Confirmation Modal for Google Drive Overwrite or Delete */}
      {pendingDriveModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="drive-confirm-title"
        >
          <div className="bg-topo-surface border border-topo-border rounded-lg w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-topo-border">
              <h2
                id="drive-confirm-title"
                className="font-display text-base font-bold text-topo-ink"
              >
                {pendingDriveModal.kind === 'overwrite'
                  ? `Overwrite "${pendingDriveModal.existingRoute.name}" in Google Drive?`
                  : `Delete "${pendingDriveModal.route.name}" from Google Drive?`}
              </h2>
            </div>

            <div className="p-5 text-xs text-topo-muted leading-relaxed space-y-2">
              {pendingDriveModal.kind === 'overwrite' ? (
                <>
                  <p>
                    A route named{' '}
                    <span className="font-semibold text-topo-ink">
                      {pendingDriveModal.existingRoute.name}
                    </span>{' '}
                    already exists in your{' '}
                    <span className="font-medium text-topo-ink">
                      VeloTrace Routes
                    </span>{' '}
                    folder.
                  </p>
                  <p>
                    Overwriting will update both{' '}
                    <span className="font-mono text-topo-ink">
                      {sanitizeRouteBaseName(
                        pendingDriveModal.existingRoute.name
                      )}
                      .json
                    </span>{' '}
                    and{' '}
                    <span className="font-mono text-topo-ink">
                      {sanitizeRouteBaseName(
                        pendingDriveModal.existingRoute.name
                      )}
                      .gpx
                    </span>
                    .
                  </p>
                </>
              ) : (
                <p>
                  This will remove{' '}
                  <span className="font-mono text-topo-ink">
                    {sanitizeRouteBaseName(pendingDriveModal.route.name)}.json
                  </span>{' '}
                  and{' '}
                  <span className="font-mono text-topo-ink">
                    {sanitizeRouteBaseName(pendingDriveModal.route.name)}.gpx
                  </span>{' '}
                  from your{' '}
                  <span className="font-medium text-topo-ink">
                    VeloTrace Routes
                  </span>{' '}
                  folder in Google Drive.
                </p>
              )}
            </div>

            <div className="px-5 py-3.5 bg-topo-canvas border-t border-topo-border flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isExecutingDriveModal}
                onClick={() => setPendingDriveModal(null)}
                className="px-3.5 py-2 text-xs font-medium text-topo-muted hover:text-topo-ink transition-colors whitespace-nowrap"
              >
                Cancel
              </button>

              {pendingDriveModal.kind === 'overwrite' ? (
                <>
                  <button
                    type="button"
                    disabled={isExecutingDriveModal}
                    onClick={() => void handleConfirmOverwrite(true)}
                    className="px-3.5 py-2 text-xs font-medium text-topo-ink border border-topo-border bg-topo-surface hover:bg-topo-canvas rounded-md transition-colors whitespace-nowrap"
                  >
                    Save as Copy
                  </button>
                  <button
                    type="button"
                    disabled={isExecutingDriveModal}
                    onClick={() => void handleConfirmOverwrite(false)}
                    className="px-4 py-2 text-xs font-semibold text-white bg-trail-accent hover:bg-trail-accent-hover disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                  >
                    {isExecutingDriveModal ? 'Updating...' : 'Overwrite'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={isExecutingDriveModal}
                  onClick={() => void handleConfirmDeleteDrive()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                >
                  {isExecutingDriveModal ? 'Deleting...' : 'Delete from Drive'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <GpxExportModal
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        routeName={routeName}
        onRouteNameChange={setRouteName}
        waypoints={waypoints}
        trackPoints={trackPoints}
        summary={summary}
        unitSystem={config.unitSystem}
        exportDensity={config.exportDensity}
        onExportDensityChange={(density) =>
          handleConfigChange({ exportDensity: density })
        }
        elevationSmoothing={config.elevationSmoothing}
        onElevationSmoothingChange={(smoothing) =>
          handleConfigChange({ elevationSmoothing: smoothing })
        }
        isGpxMode={Boolean(importedGpx)}
        travelMode={config.travelMode}
        onAfterExport={(exportedName) => {
          showToast(`Exported ${exportedName}.gpx`);
        }}
      />
    </div>
  );
}

export default function App() {
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  useEffect(() => {
    const handler = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handler);
    return () => window.removeEventListener('gmp-quota-exceeded', handler);
  }, []);

  if (!MAPS_API_KEY) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-topo-canvas p-6">
        <div className="max-w-md bg-topo-surface border border-topo-border rounded-lg p-6 space-y-2">
          <h1 className="font-display text-lg font-bold text-topo-ink">
            Google Maps API Key Required
          </h1>
          <p className="text-sm text-topo-muted leading-relaxed">
            Configure{' '}
            <span className="font-mono">VITE_GOOGLE_MAPS_API_KEY</span> to load
            interactive terrain maps, cycling routes, and elevation profiling.
          </p>
        </div>
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <APIProvider
        apiKey={MAPS_API_KEY}
        libraries={['places', 'routes', 'elevation', 'marker']}
      >
        <WorkspaceShell quotaExceeded={quotaExceeded} />
      </APIProvider>
    </MotionConfig>
  );
}
