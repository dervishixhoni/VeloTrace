import { useCallback, useEffect, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { Download, LocateFixed, Maximize2 } from 'lucide-react';
import { ElevationProfileChart } from './components/ElevationProfileChart';
import { GpxExportModal } from './components/GpxExportModal';
import { RouteMapCanvas } from './components/RouteMapCanvas';
import {
  RouteWorkbench,
  type WorkbenchTab,
} from './components/RouteWorkbench';
import { useRouteAndElevation } from './hooks/useRouteAndElevation';
import type {
  LatLngPoint,
  ParsedGpxImport,
  RouteConfig,
  SavedRoute,
  SupportedTravelMode,
  Waypoint,
} from './types/route';

declare global {
  interface Window {
    __MAPS_API_KEY__?: string;
  }
}

// Production: injected into index.html by server.ts. Dev: read from .env by Vite.
const MAPS_API_KEY =
  window.__MAPS_API_KEY__ ||
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string);
const SAVED_ROUTES_KEY = 'velotrace_saved_routes_v1';

const DEFAULT_CONFIG: RouteConfig = {
  travelMode: 'BICYCLING',
  avoidHighways: false,
  avoidTolls: false,
  avoidFerries: false,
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

function loadSavedRoutes(): SavedRoute[] {
  try {
    const raw = window.localStorage.getItem(SAVED_ROUTES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function WorkspaceShell({ quotaExceeded }: { quotaExceeded: boolean }) {
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('builder');
  const [routeName, setRouteName] = useState('Untitled Cycling Route');
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [importedGpx, setImportedGpx] = useState<ParsedGpxImport | null>(null);
  const [config, setConfig] = useState<RouteConfig>(DEFAULT_CONFIG);
  const [mapType, setMapType] = useState<'terrain' | 'roadmap' | 'satellite'>(
    'terrain'
  );
  const [showCyclingLayer, setShowCyclingLayer] = useState(true);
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
  const [savedRoutes, setSavedRoutes] = useState<SavedRoute[]>(loadSavedRoutes);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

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
    }, 2600);
  }, []);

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
            showToast('Location permission unavailable. Search or pan the map.');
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

  const persistSavedRoutes = useCallback((next: SavedRoute[]) => {
    setSavedRoutes(next);
    try {
      window.localStorage.setItem(SAVED_ROUTES_KEY, JSON.stringify(next));
    } catch (err) {
      console.error('Failed to save route history:', err);
    }
  }, []);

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
        },
      ]);
    },
    [importedGpx]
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
    setWaypoints((prev) => prev.filter((wp) => wp.id !== id));
  }, []);

  const handleMoveWaypoint = useCallback(
    (index: number, direction: -1 | 1) => {
      setImportedGpx(null);
      setSelectedClimbIndex(null);
      setWaypoints((prev) => {
        const target = index + direction;
        if (target < 0 || target >= prev.length) return prev;
        const copy = [...prev];
        const [item] = copy.splice(index, 1);
        copy.splice(target, 0, item);
        return copy;
      });
    },
    []
  );

  const handleReverseWaypoints = useCallback(() => {
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setWaypoints((prev) => [...prev].reverse());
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
        }))
      );
      if (mode) {
        setConfig((prev) => ({
          ...prev,
          travelMode: mode,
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

  const handleExitGpxMode = useCallback(() => {
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setHoveredPointIndex(null);
    setWaypoints([]);
    setRouteName('Untitled Cycling Route');
  }, []);

  const handleConfigChange = useCallback((patch: Partial<RouteConfig>) => {
    setSelectedClimbIndex(null);
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const saveRouteSnapshot = useCallback(
    (explicitName?: string) => {
      if (!data || waypoints.length < 2) return;
      const finalName =
        (explicitName ?? routeName).trim() || 'VeloTrace Route';
      const entry: SavedRoute = {
        id: makeId('route'),
        name: finalName,
        createdAt: new Date().toISOString(),
        waypoints,
        config,
        summary: data.summary,
      };
      const next = [entry, ...savedRoutes.slice(0, 19)];
      persistSavedRoutes(next);
      showToast(`Saved "${finalName}" to local library.`);
    },
    [
      data,
      waypoints,
      routeName,
      config,
      savedRoutes,
      persistSavedRoutes,
      showToast,
    ]
  );

  const handleLoadSavedRoute = useCallback((saved: SavedRoute) => {
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setHoveredPointIndex(null);
    setRouteName(saved.name);
    setWaypoints(saved.waypoints);
    setConfig({
      ...DEFAULT_CONFIG,
      ...saved.config,
    });
    setAutoFitNonce((n) => n + 1);
    setActiveTab('builder');
  }, []);

  const handleDeleteSavedRoute = useCallback(
    (id: string) => {
      persistSavedRoutes(savedRoutes.filter((r) => r.id !== id));
    },
    [savedRoutes, persistSavedRoutes]
  );

  const trackPoints = data?.trackPoints ?? [];
  const climbs = data?.climbs ?? [];
  const summary = data?.summary ?? null;

  return (
    <div className="h-screen w-screen flex flex-col bg-topo-canvas text-topo-ink overflow-hidden">
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/documentation/javascript/usage-and-billing"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Three-Zone Top Bar Contract */}
      <header className="h-14 shrink-0 bg-white border-b border-topo-border px-4 lg:px-6 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => setActiveTab('builder')}
          className="font-display text-lg font-bold tracking-tight text-topo-ink whitespace-nowrap shrink-0"
        >
          VeloTrace
        </button>

        <nav
          aria-label="Workspace sections"
          className="flex items-center gap-5 md:gap-7 overflow-x-auto"
        >
          {(
            [
              { id: 'builder', label: 'Route Builder' },
              { id: 'import', label: 'Import URL' },
              { id: 'climbs', label: 'Climbs' },
              { id: 'saved', label: 'Saved' },
            ] as const
          ).map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`py-4 text-xs md:text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-trail-accent text-topo-ink'
                    : 'border-transparent text-topo-muted hover:text-topo-ink'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            disabled={trackPoints.length < 2 || isLoading}
            onClick={() => setIsExportOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-trail-accent hover:bg-trail-accent-hover disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export GPX
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        <RouteWorkbench
          activeTab={activeTab}
          onTabChange={setActiveTab}
          waypoints={waypoints}
          isGpxMode={Boolean(importedGpx)}
          onExitGpxMode={handleExitGpxMode}
          onImportGpxFile={handleImportGpxFile}
          onAddWaypoint={handleAddWaypoint}
          onRemoveWaypoint={handleRemoveWaypoint}
          onMoveWaypoint={handleMoveWaypoint}
          onReverseWaypoints={handleReverseWaypoints}
          onClearWaypoints={handleClearWaypoints}
          onImportWaypoints={handleImportWaypoints}
          config={config}
          onConfigChange={handleConfigChange}
          showCyclingLayer={showCyclingLayer}
          onToggleCyclingLayer={() => setShowCyclingLayer((s) => !s)}
          climbs={climbs}
          selectedClimbIndex={selectedClimbIndex}
          onSelectClimb={setSelectedClimbIndex}
          savedRoutes={savedRoutes}
          onLoadSavedRoute={handleLoadSavedRoute}
          onDeleteSavedRoute={handleDeleteSavedRoute}
          onSaveCurrentRoute={() => saveRouteSnapshot()}
          currentSummary={summary}
          routeError={error}
          onRetryRoute={retry}
        />

        <main className="flex-1 min-w-0 min-h-0 flex flex-col">
          <div className="flex-1 min-h-[300px] relative">
            <RouteMapCanvas
              waypoints={waypoints}
              trackPoints={trackPoints}
              viewport={data?.viewport ?? null}
              climbs={climbs}
              selectedClimbIndex={selectedClimbIndex}
              hoveredIndex={hoveredPointIndex}
              mapType={mapType}
              showCyclingLayer={showCyclingLayer}
              onMapClick={handleMapClick}
              onMarkerDragEnd={handleMarkerDragEnd}
              fitTrigger={fitTrigger}
              autoFitNonce={autoFitNonce}
              userLocation={userLocation}
              locateTrigger={locateTrigger}
            />

            <div className="absolute top-3 right-3 z-20 flex items-center gap-2">
              <div className="flex items-center gap-0.5 p-1 bg-white/95 backdrop-blur-xs border border-topo-border rounded-md shadow-sm">
                {(['terrain', 'roadmap', 'satellite'] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setMapType(type)}
                    className={`px-2.5 py-1 text-[11px] font-medium capitalize rounded transition-colors whitespace-nowrap ${
                      mapType === type
                        ? 'bg-topo-ink text-white'
                        : 'text-topo-muted hover:text-topo-ink'
                    }`}
                  >
                    {type}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => requestUserLocation(true)}
                className="p-2 bg-white/95 backdrop-blur-xs border border-topo-border rounded-md shadow-sm text-topo-ink hover:bg-topo-canvas transition-colors"
                title="Center on my current location"
                aria-label="Center on my current location"
              >
                <LocateFixed className="w-3.5 h-3.5" />
              </button>

              {data?.viewport && (
                <button
                  type="button"
                  onClick={() => setFitTrigger((c) => c + 1)}
                  className="p-2 bg-white/95 backdrop-blur-xs border border-topo-border rounded-md shadow-sm text-topo-ink hover:bg-topo-canvas transition-colors"
                  title="Fit route to screen"
                  aria-label="Fit route to screen"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {toastMessage && (
              <div className="absolute bottom-3 left-3 z-20 px-3.5 py-2 bg-topo-ink text-white text-xs font-medium rounded-md shadow-md">
                {toastMessage}
              </div>
            )}
          </div>

          <ElevationProfileChart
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
        </main>
      </div>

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
          if (!importedGpx) {
            saveRouteSnapshot(exportedName);
          }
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
      <div className="min-h-screen flex items-center justify-center bg-topo-canvas p-6">
        <div className="max-w-md bg-white border border-topo-border rounded-lg p-6 space-y-2">
          <h1 className="font-display text-lg font-bold text-topo-ink">
            Google Maps API Key Required
          </h1>
          <p className="text-sm text-topo-muted leading-relaxed">
            Configure <span className="font-mono">VITE_GOOGLE_MAPS_API_KEY</span>{' '}
            to load interactive terrain maps, cycling routes, and elevation
            profiling.
          </p>
        </div>
      </div>
    );
  }

  return (
    <APIProvider
      apiKey={MAPS_API_KEY}
      libraries={['places', 'routes', 'elevation', 'marker']}
    >
      <WorkspaceShell quotaExceeded={quotaExceeded} />
    </APIProvider>
  );
}
