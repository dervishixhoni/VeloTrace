import type {
  ClimbSegment,
  ParsedGpxImport,
  RouteConfig,
  RouteSummary,
  SavedRoute,
  SupportedTravelMode,
  Waypoint,
} from '../types/route';
import { BuilderTab } from './workbench/BuilderTab';
import { ClimbsTab } from './workbench/ClimbsTab';
import { ImportTab } from './workbench/ImportTab';
import { SavedRoutesTab } from './workbench/SavedRoutesTab';
import type { WorkbenchTab } from './workbench/types';
import { usePlaceSearch } from './workbench/usePlaceSearch';
import { useRouteImport } from './workbench/useRouteImport';
import { useSavedRoutesPanel } from './workbench/useSavedRoutesPanel';

export type { WorkbenchTab };

const MOBILE_SECTION_TITLES: Record<WorkbenchTab, string> = {
  builder: 'Route Builder',
  import: 'Import URL & GPX',
  climbs: 'Detected Climbs',
  saved: 'Saved Routes',
};

interface RouteWorkbenchProps {
  activeTab: WorkbenchTab;
  onTabChange: (tab: WorkbenchTab) => void;
  routeName: string;
  onRouteNameChange: (name: string) => void;
  waypoints: Waypoint[];
  isGpxMode: boolean;
  onImportGpxFile: (parsed: ParsedGpxImport) => void;
  onAddWaypoint: (wp: Omit<Waypoint, 'id'>) => void;
  onRemoveWaypoint: (id: string) => void;
  onReorderWaypoint: (from: number, to: number) => void;
  onReverseWaypoints: () => void;
  onClearWaypoints: () => void;
  onImportWaypoints: (
    name: string,
    wps: Array<{ label: string; lat: number; lng: number }>,
    mode?: SupportedTravelMode
  ) => void;
  config: RouteConfig;
  onConfigChange: (patch: Partial<RouteConfig>) => void;
  climbs: ClimbSegment[];
  selectedClimbIndex: number | null;
  onSelectClimb: (index: number | null) => void;
  // Google Drive Auth & Saved Routes
  driveUserEmail: string | null;
  needsDriveAuth: boolean;
  isSigningIn: boolean;
  onGoogleSignIn: () => void;
  onGoogleSignOut: () => void;
  driveRoutes: SavedRoute[];
  isLoadingDriveRoutes: boolean;
  driveError: string | null;
  onRefreshDriveRoutes: () => void;
  localLegacyRoutes: SavedRoute[];
  isSavingToDrive: boolean;
  onSaveCurrentRoute: () => void;
  onLoadSavedRoute: (saved: SavedRoute) => void;
  onRequestDeleteDriveRoute: (saved: SavedRoute) => void;
  onDeleteLocalLegacyRoute: (id: string) => void;
  aiEnabled: boolean;
  analyzingRouteId: string | null;
  updatingDriveRouteId: string | null;
  onToggleRouteCompleted: (saved: SavedRoute) => Promise<void> | void;
  onSaveRouteCompletionDetails: (
    saved: SavedRoute,
    patch: {
      completed: boolean;
      completedAt?: string;
      completionNotes: string;
    }
  ) => Promise<void> | void;
  onAnalyzeSavedRoute: (saved: SavedRoute) => Promise<string | null>;
  currentSummary: RouteSummary | null;
  routeError: string | null;
  onRetryRoute: () => void;
}

export function RouteWorkbench({
  activeTab,
  onTabChange,
  routeName,
  onRouteNameChange,
  waypoints,
  isGpxMode,
  onImportGpxFile,
  onAddWaypoint,
  onRemoveWaypoint,
  onReorderWaypoint,
  onReverseWaypoints,
  onClearWaypoints,
  onImportWaypoints,
  config,
  onConfigChange,
  climbs,
  selectedClimbIndex,
  onSelectClimb,
  driveUserEmail,
  needsDriveAuth,
  isSigningIn,
  onGoogleSignIn,
  onGoogleSignOut,
  driveRoutes,
  isLoadingDriveRoutes,
  driveError,
  onRefreshDriveRoutes,
  localLegacyRoutes,
  isSavingToDrive,
  onSaveCurrentRoute,
  onLoadSavedRoute,
  onRequestDeleteDriveRoute,
  onDeleteLocalLegacyRoute,
  aiEnabled,
  analyzingRouteId,
  updatingDriveRouteId,
  onToggleRouteCompleted,
  onSaveRouteCompletionDetails,
  onAnalyzeSavedRoute,
  currentSummary,
  routeError,
  onRetryRoute,
}: RouteWorkbenchProps) {
  // Kept here rather than in the tabs: inactive tabs unmount, and this state
  // (search query, URL draft, expanded card, notes drafts) has to outlive that.
  const placeSearch = usePlaceSearch({ onAddWaypoint });
  const routeImport = useRouteImport({
    onImportGpxFile,
    onImportWaypoints,
    onTabChange,
  });
  const savedRoutesPanel = useSavedRoutesPanel({ onAnalyzeSavedRoute });

  return (
    <aside className="order-2 lg:order-1 w-full lg:w-[390px] shrink-0 bg-topo-surface border-t lg:border-t-0 lg:border-r border-topo-border flex flex-col lg:min-h-0">
      <div className="lg:flex-1 lg:overflow-y-auto topo-scroll [scrollbar-gutter:stable] p-4 space-y-5">
        {/* Mobile-only section heading */}
        <div className="lg:hidden pb-2.5 border-b border-topo-border flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-topo-ink">
            {MOBILE_SECTION_TITLES[activeTab]}
          </h2>
          {activeTab === 'builder' && waypoints.length > 0 && (
            <span className="text-xs font-mono tabular-nums text-topo-muted">
              {waypoints.length} stops
            </span>
          )}
        </div>

        {activeTab === 'builder' && (
          <BuilderTab
            {...placeSearch}
            isGpxMode={isGpxMode}
            routeName={routeName}
            onRouteNameChange={onRouteNameChange}
            routeError={routeError}
            onRetryRoute={onRetryRoute}
            waypoints={waypoints}
            onRemoveWaypoint={onRemoveWaypoint}
            onReorderWaypoint={onReorderWaypoint}
            onReverseWaypoints={onReverseWaypoints}
            onClearWaypoints={onClearWaypoints}
            config={config}
            onConfigChange={onConfigChange}
            currentSummary={currentSummary}
            isSavingToDrive={isSavingToDrive}
            onSaveCurrentRoute={onSaveCurrentRoute}
          />
        )}

        {activeTab === 'import' && <ImportTab {...routeImport} />}

        {activeTab === 'climbs' && (
          <ClimbsTab
            climbs={climbs}
            waypointCount={waypoints.length}
            unitSystem={config.unitSystem}
            selectedClimbIndex={selectedClimbIndex}
            onSelectClimb={onSelectClimb}
          />
        )}

        {activeTab === 'saved' && (
          <SavedRoutesTab
            {...savedRoutesPanel}
            routeName={routeName}
            waypointCount={waypoints.length}
            unitSystem={config.unitSystem}
            currentSummary={currentSummary}
            driveUserEmail={driveUserEmail}
            needsDriveAuth={needsDriveAuth}
            isSigningIn={isSigningIn}
            onGoogleSignIn={onGoogleSignIn}
            onGoogleSignOut={onGoogleSignOut}
            driveRoutes={driveRoutes}
            isLoadingDriveRoutes={isLoadingDriveRoutes}
            driveError={driveError}
            onRefreshDriveRoutes={onRefreshDriveRoutes}
            localLegacyRoutes={localLegacyRoutes}
            isSavingToDrive={isSavingToDrive}
            onSaveCurrentRoute={onSaveCurrentRoute}
            onLoadSavedRoute={onLoadSavedRoute}
            onRequestDeleteDriveRoute={onRequestDeleteDriveRoute}
            onDeleteLocalLegacyRoute={onDeleteLocalLegacyRoute}
            aiEnabled={aiEnabled}
            analyzingRouteId={analyzingRouteId}
            updatingDriveRouteId={updatingDriveRouteId}
            onToggleRouteCompleted={onToggleRouteCompleted}
            onSaveRouteCompletionDetails={onSaveRouteCompletionDetails}
          />
        )}
      </div>
    </aside>
  );
}
