import { motion } from 'motion/react';
import { Bookmark, FolderOpen, LogOut, RefreshCw, Trash2 } from 'lucide-react';
import type { RouteSummary, SavedRoute, UnitSystem } from '../../types/route';
import { formatDistance } from '../../utils/geo';
import { GoogleSignInButton } from './GoogleSignInButton';
import { SavedRouteCard } from './SavedRouteCard';
import type { SavedFilter } from './useSavedRoutesPanel';

interface SavedRoutesTabProps {
  routeName: string;
  waypointCount: number;
  unitSystem: UnitSystem;
  currentSummary: RouteSummary | null;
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
  savedFilter: SavedFilter;
  setSavedFilter: (value: SavedFilter) => void;
  expandedRouteKey: string | null;
  notesDraft: string;
  setNotesDraft: (value: string) => void;
  completedAtDraft: string;
  setCompletedAtDraft: (value: string) => void;
  aiErrorsByKey: Record<string, string>;
  openOrToggleRouteDetails: (route: SavedRoute) => void;
  analyzeRoute: (route: SavedRoute) => void;
}

export function SavedRoutesTab({
  routeName,
  waypointCount,
  unitSystem,
  currentSummary,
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
  savedFilter,
  setSavedFilter,
  expandedRouteKey,
  notesDraft,
  setNotesDraft,
  completedAtDraft,
  setCompletedAtDraft,
  aiErrorsByKey,
  openOrToggleRouteDetails,
  analyzeRoute,
}: SavedRoutesTabProps) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="hidden lg:block font-display text-sm font-bold text-topo-ink">
          Saved Routes in Google Drive
        </h2>
        <p className="text-xs text-topo-muted lg:mt-0.5 leading-relaxed">
          Routes save as paired <span className="font-mono">.gpx</span> and{' '}
          <span className="font-mono">.json</span> files in your{' '}
          <span className="font-medium text-topo-ink">VeloTrace Routes</span>{' '}
          Google Drive folder.
        </p>
      </div>

      {needsDriveAuth ? (
        <div className="p-4 border border-topo-border rounded-md bg-topo-canvas space-y-3">
          <div className="flex items-start gap-2.5">
            <FolderOpen className="w-4 h-4 text-trail-accent shrink-0 mt-0.5" />
            <p className="text-xs text-topo-muted leading-relaxed">
              {driveUserEmail
                ? `Signed in as ${driveUserEmail}. Reconnect Google Drive to list or save your VeloTrace Routes.`
                : 'Sign in with Google to browse, save, and sync routes directly to your Google Drive.'}
            </p>
          </div>
          <GoogleSignInButton
            onClick={onGoogleSignIn}
            disabled={isSigningIn}
            label={
              isSigningIn
                ? 'Connecting...'
                : driveUserEmail
                  ? 'Reconnect Google Drive'
                  : 'Sign in with Google'
            }
          />
        </div>
      ) : (
        <div className="space-y-3">
          <div className="px-3 py-2.5 border border-topo-border rounded-md bg-topo-canvas flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-topo-ink truncate">
                {driveUserEmail || 'Google Drive connected'}
              </p>
              <p className="text-[11px] text-topo-muted">
                Folder: VeloTrace Routes
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onRefreshDriveRoutes}
                disabled={isLoadingDriveRoutes}
                className="p-2 text-topo-muted hover:text-topo-ink rounded hover:bg-topo-surface transition-colors"
                title="Refresh Google Drive routes"
                aria-label="Refresh Google Drive routes"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isLoadingDriveRoutes ? 'animate-spin' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={onGoogleSignOut}
                className="p-2 text-topo-muted hover:text-red-600 dark:hover:text-red-400 rounded hover:bg-topo-surface transition-colors"
                title="Sign out"
                aria-label="Sign out of Google"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {currentSummary && waypointCount >= 2 && (
            <button
              type="button"
              disabled={isSavingToDrive}
              onClick={onSaveCurrentRoute}
              className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-trail-accent hover:bg-trail-accent-hover disabled:opacity-50 rounded-md transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap min-h-[42px]"
            >
              <Bookmark className="w-3.5 h-3.5" />
              {isSavingToDrive
                ? 'Saving to Google Drive...'
                : `Save "${routeName.trim() || 'Route'}" to Drive`}
            </button>
          )}

          {driveError && (
            <div
              role="alert"
              className="p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-md text-xs text-red-800 dark:text-red-200"
            >
              {driveError}
            </div>
          )}

          {isLoadingDriveRoutes ? (
            <div className="space-y-2">
              {[0, 1].map((idx) => (
                <div
                  key={idx}
                  className="h-14 rounded-md bg-topo-canvas border border-topo-border animate-pulse"
                />
              ))}
            </div>
          ) : driveRoutes.length === 0 ? (
            <div className="p-4 border border-dashed border-topo-border rounded-md bg-topo-canvas/60 text-xs text-topo-muted leading-relaxed">
              No routes found in your{' '}
              <span className="font-medium text-topo-ink">
                VeloTrace Routes
              </span>{' '}
              folder yet. Build a route and click Save to Drive.
            </div>
          ) : (
            (() => {
              const completedCount = driveRoutes.filter(
                (r) => r.completed
              ).length;
              const plannedCount = driveRoutes.length - completedCount;
              const filteredRoutes = driveRoutes.filter((r) => {
                if (savedFilter === 'completed') return Boolean(r.completed);
                if (savedFilter === 'planned') return !r.completed;
                return true;
              });
              const filterOptions = [
                { id: 'all' as const, label: 'All', count: driveRoutes.length },
                {
                  id: 'planned' as const,
                  label: 'Planned',
                  count: plannedCount,
                },
                {
                  id: 'completed' as const,
                  label: 'Completed',
                  count: completedCount,
                },
              ];

              return (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-1 p-1 bg-topo-canvas border border-topo-border rounded-md">
                    {filterOptions.map((opt) => {
                      const isActive = savedFilter === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setSavedFilter(opt.id)}
                          className={`relative py-1.5 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 ${
                            isActive
                              ? 'text-topo-ink font-semibold'
                              : 'text-topo-muted hover:text-topo-ink'
                          }`}
                        >
                          {isActive && (
                            <motion.span
                              layoutId="saved-filter-pill"
                              transition={{
                                type: 'spring',
                                stiffness: 460,
                                damping: 34,
                              }}
                              className="absolute inset-0 bg-topo-surface border border-topo-border rounded shadow-xs"
                            />
                          )}
                          <span className="relative z-10">{opt.label}</span>
                          <span className="relative z-10 text-[10px] font-mono tabular-nums text-topo-muted">
                            {opt.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {filteredRoutes.length === 0 ? (
                    <div className="p-4 border border-dashed border-topo-border rounded-md bg-topo-canvas/60 text-xs text-topo-muted leading-relaxed">
                      {savedFilter === 'completed'
                        ? 'No completed routes yet. Check off a route after you finish riding it.'
                        : 'No planned routes left. All saved routes are marked completed.'}
                    </div>
                  ) : (
                    <div className="divide-y divide-topo-border border border-topo-border rounded-md bg-topo-surface">
                      {filteredRoutes.map((route) => {
                        const routeKey = route.driveFileId || route.id;
                        return (
                          <SavedRouteCard
                            key={routeKey}
                            route={route}
                            unitSystem={unitSystem}
                            aiEnabled={aiEnabled}
                            isExpanded={expandedRouteKey === routeKey}
                            isUpdatingThis={updatingDriveRouteId === routeKey}
                            isAnalyzingThis={analyzingRouteId === routeKey}
                            aiError={aiErrorsByKey[routeKey]}
                            notesDraft={notesDraft}
                            onNotesDraftChange={setNotesDraft}
                            completedAtDraft={completedAtDraft}
                            onCompletedAtDraftChange={setCompletedAtDraft}
                            onToggleDetails={openOrToggleRouteDetails}
                            onAnalyze={analyzeRoute}
                            onToggleRouteCompleted={onToggleRouteCompleted}
                            onSaveRouteCompletionDetails={
                              onSaveRouteCompletionDetails
                            }
                            onLoadSavedRoute={onLoadSavedRoute}
                            onRequestDeleteDriveRoute={
                              onRequestDeleteDriveRoute
                            }
                          />
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()
          )}
        </div>
      )}

      {localLegacyRoutes.length > 0 && (
        <div className="pt-3 border-t border-topo-border space-y-2">
          <p className="text-xs font-semibold text-topo-ink">
            Previously Saved in Browser ({localLegacyRoutes.length})
          </p>
          <div className="divide-y divide-topo-border border border-topo-border rounded-md bg-topo-surface">
            {localLegacyRoutes.map((route) => (
              <div
                key={route.id}
                className="p-2.5 flex items-start justify-between gap-2 hover:bg-topo-canvas/60 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onLoadSavedRoute(route)}
                  className="text-left min-w-0 flex-1"
                >
                  <p className="text-xs font-medium text-topo-ink truncate">
                    {route.name}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-topo-muted">
                    {formatDistance(route.summary.distanceMeters, unitSystem)} ·{' '}
                    {route.waypoints.length} stops
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteLocalLegacyRoute(route.id)}
                  className="p-1.5 text-topo-muted hover:text-red-600 dark:hover:text-red-400 shrink-0"
                  aria-label={`Remove local route ${route.name}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
