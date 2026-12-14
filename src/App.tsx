import { useCallback, useEffect, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { motion, MotionConfig } from 'motion/react';
import { Activity, ChevronUp, LocateFixed, Maximize2 } from 'lucide-react';
import { AppHeader } from './components/AppHeader';
import { DriveConfirmModal } from './components/DriveConfirmModal';
import { ElevationProfileChart } from './components/ElevationProfileChart';
import { GpxExportModal } from './components/GpxExportModal';
import { MobileElevationSheet } from './components/MobileElevationSheet';
import { RouteMapCanvas } from './components/RouteMapCanvas';
import { RouteWorkbench, type WorkbenchTab } from './components/RouteWorkbench';
import { Toast } from './components/Toast';
import { useAiStatus } from './hooks/useAiStatus';
import { useDriveRoutes } from './hooks/useDriveRoutes';
import { useRouteAnalysis } from './hooks/useRouteAnalysis';
import { useRouteAndElevation } from './hooks/useRouteAndElevation';
import { useRouteEditor } from './hooks/useRouteEditor';
import { useShareLink } from './hooks/useShareLink';
import { useUserLocation } from './hooks/useUserLocation';
import type { SavedRoute } from './types/route';
import { formatDistance, formatElevation } from './utils/geo';
import type { DecodedShareRoute } from './utils/shareLink';

declare global {
  interface Window {
    __MAPS_API_KEY__?: string;
  }
}

// Production: injected into index.html by server.ts. Dev: read from .env by Vite.
const MAPS_API_KEY =
  window.__MAPS_API_KEY__ ||
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string);

function WorkspaceShell({ quotaExceeded }: { quotaExceeded: boolean }) {
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('builder');
  const [isMobileElevationOpen, setIsMobileElevationOpen] = useState(false);
  const [mapType, setMapType] = useState<'satellite' | 'terrain' | 'roadmap'>(
    'satellite'
  );
  const [fitTrigger, setFitTrigger] = useState(0);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastMessage(null);
    }, 2800);
  }, []);

  const {
    routeName,
    setRouteName,
    waypoints,
    importedGpx,
    config,
    selectedClimbIndex,
    setSelectedClimbIndex,
    hoveredPointIndex,
    setHoveredPointIndex,
    autoFitNonce,
    handleAddWaypoint,
    handleMapClick,
    handleMapDirectTrail,
    handleMarkerDragEnd,
    handleRemoveWaypoint,
    handleReorderWaypoint,
    handleReverseWaypoints,
    handleClearWaypoints,
    handleImportWaypoints,
    handleImportGpxFile,
    handleConfigChange,
    loadSavedRoute,
    loadSharedRoute,
  } = useRouteEditor(showToast);

  const { data, isLoading, loadingStage, error, retry } = useRouteAndElevation(
    waypoints,
    config,
    importedGpx
  );

  const aiEnabled = useAiStatus();

  const {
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
  } = useDriveRoutes({
    data,
    waypoints,
    routeName,
    config,
    aiEnabled,
    showToast,
  });

  const { analyzingRouteId, handleAnalyzeSavedRoute } = useRouteAnalysis({
    aiEnabled,
    config,
    data,
    importedGpx,
    isLoading,
    persistDriveJsonUpdate,
    waypoints,
  });

  const handleLoadSharedRoute = useCallback(
    (decoded: DecodedShareRoute) => {
      loadSharedRoute(decoded);
      setActiveTab('builder');
    },
    [loadSharedRoute]
  );

  const { isSharingLink, handleShareRoute } = useShareLink({
    routeName,
    waypoints,
    config,
    showToast,
    onLoadSharedRoute: handleLoadSharedRoute,
  });

  const { userLocation, locateTrigger, requestUserLocation } = useUserLocation(
    waypoints.length,
    showToast
  );

  const handleLoadSavedRoute = useCallback(
    (saved: SavedRoute) => {
      loadSavedRoute(saved);
      setActiveTab('builder');
    },
    [loadSavedRoute]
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

      <AppHeader
        activeTab={activeTab}
        onTabChange={setActiveTab}
        climbCount={climbs.length}
        savedRouteCount={driveRoutes.length}
        isShareDisabled={waypoints.length < 2 || isSharingLink}
        onShare={handleShareRoute}
        isExportDisabled={trackPoints.length < 2 || isLoading}
        onExport={() => setIsExportOpen(true)}
      />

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

            {toastMessage && <Toast message={toastMessage} />}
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

      <MobileElevationSheet
        isOpen={isMobileElevationOpen}
        onClose={() => {
          setIsMobileElevationOpen(false);
          setHoveredPointIndex(null);
        }}
        routeName={routeName}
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

      {pendingDriveModal && (
        <DriveConfirmModal
          modal={pendingDriveModal}
          isExecuting={isExecutingDriveModal}
          onCancel={() => setPendingDriveModal(null)}
          onConfirmOverwrite={handleConfirmOverwrite}
          onConfirmDelete={handleConfirmDeleteDrive}
        />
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
