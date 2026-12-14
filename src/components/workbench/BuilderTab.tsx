import { motion } from 'motion/react';
import { ArrowUpDown, Bookmark, Plus, RotateCcw, Search } from 'lucide-react';
import type {
  ElevationSmoothing,
  RouteConfig,
  RouteSummary,
  Waypoint,
} from '../../types/route';
import { formatElevation } from '../../utils/geo';
import { StopsList } from './StopsList';

interface BuilderTabProps {
  isGpxMode: boolean;
  routeName: string;
  onRouteNameChange: (name: string) => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  suggestions: google.maps.places.AutocompleteSuggestion[];
  isSearching: boolean;
  searchError: Error | null;
  retrySearch: () => void;
  handleSelectSuggestion: (
    suggestion: google.maps.places.AutocompleteSuggestion
  ) => Promise<void>;
  routeError: string | null;
  onRetryRoute: () => void;
  waypoints: Waypoint[];
  onRemoveWaypoint: (id: string) => void;
  onReorderWaypoint: (from: number, to: number) => void;
  onReverseWaypoints: () => void;
  onClearWaypoints: () => void;
  config: RouteConfig;
  onConfigChange: (patch: Partial<RouteConfig>) => void;
  currentSummary: RouteSummary | null;
  isSavingToDrive: boolean;
  onSaveCurrentRoute: () => void;
}

export function BuilderTab({
  isGpxMode,
  routeName,
  onRouteNameChange,
  searchQuery,
  setSearchQuery,
  suggestions,
  isSearching,
  searchError,
  retrySearch,
  handleSelectSuggestion,
  routeError,
  onRetryRoute,
  waypoints,
  onRemoveWaypoint,
  onReorderWaypoint,
  onReverseWaypoints,
  onClearWaypoints,
  config,
  onConfigChange,
  currentSummary,
  isSavingToDrive,
  onSaveCurrentRoute,
}: BuilderTabProps) {
  const showSmoothingComparison =
    currentSummary &&
    config.elevationSmoothing !== 'raw' &&
    currentSummary.rawMaxGradePercent - currentSummary.maxGradePercent >= 0.5;

  return (
    <>
      {isGpxMode && (
        <p className="p-3 bg-topo-canvas border border-topo-border rounded-md text-[11px] text-topo-muted leading-relaxed">
          Showing the track from your GPX file. Removing, reordering or
          reversing stops re-routes it between the stops instead.
        </p>
      )}

      <div className="space-y-3">
        <div>
          <label
            htmlFor="builder-route-name"
            className="block text-xs font-semibold text-topo-ink mb-1"
          >
            Route Name
          </label>
          <input
            id="builder-route-name"
            type="text"
            value={routeName}
            onChange={(e) => onRouteNameChange(e.target.value)}
            placeholder="Untitled Cycling Route"
            className="w-full px-3 py-2 text-sm bg-topo-canvas text-topo-ink border border-topo-border rounded-md focus:outline-none focus:border-trail-accent transition-colors"
          />
        </div>

        {!isGpxMode && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label
                htmlFor="waypoint-search-input"
                className="text-xs font-semibold text-topo-ink"
              >
                Add Waypoint
              </label>
            </div>
            <p className="text-[11px] text-topo-muted mb-1.5">
              Click map to route · Right-click or hold for Direct Trail
            </p>

            <div className="relative">
              <Search className="w-4 h-4 text-topo-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="waypoint-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search trailhead, pass, or address..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-topo-canvas text-topo-ink border border-topo-border rounded-md focus:outline-none focus:border-trail-accent transition-colors"
              />
            </div>

            {searchError && (
              <div className="mt-2 p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-md text-xs text-red-800 dark:text-red-200 flex items-center justify-between gap-2">
                <span>Place search failed.</span>
                <button
                  type="button"
                  onClick={retrySearch}
                  className="font-semibold underline whitespace-nowrap"
                >
                  Retry
                </button>
              </div>
            )}

            {(isSearching || suggestions.length > 0) && (
              <div className="mt-1.5 border border-topo-border rounded-md bg-topo-surface shadow-sm divide-y divide-topo-border/70 max-h-52 overflow-y-auto">
                {isSearching && suggestions.length === 0 ? (
                  <div className="px-3 py-2.5 text-xs text-topo-muted">
                    Searching places...
                  </div>
                ) : (
                  suggestions.map((sug) => {
                    const pred = sug.placePrediction;
                    if (!pred) return null;
                    return (
                      <button
                        key={pred.placeId || pred.text.text}
                        type="button"
                        onClick={() => void handleSelectSuggestion(sug)}
                        className="w-full text-left px-3 py-2.5 hover:bg-topo-canvas transition-colors flex items-start gap-2.5 min-h-[44px]"
                      >
                        <Plus className="w-3.5 h-3.5 text-trail-accent mt-0.5 shrink-0" />
                        <span className="text-xs text-topo-ink leading-snug">
                          {pred.text.text}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {routeError && (
        <div
          role="alert"
          className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-md text-xs text-amber-950 dark:text-amber-100 space-y-2"
        >
          <p className="leading-relaxed">{routeError}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onRetryRoute}
              className="px-2.5 py-1 bg-topo-surface border border-amber-300 dark:border-amber-700 rounded font-medium hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors whitespace-nowrap"
            >
              Retry
            </button>
            {config.travelMode === 'WALKING' && (
              <button
                type="button"
                onClick={() => onConfigChange({ travelMode: 'DRIVING' })}
                className="px-2.5 py-1 bg-amber-900 text-white rounded font-medium hover:bg-amber-800 transition-colors whitespace-nowrap"
              >
                Try Drive / Road
              </button>
            )}
          </div>
        </div>
      )}

      <div>
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-xs font-semibold text-topo-ink">
            Route Stops ({waypoints.length})
          </h2>
          {waypoints.length > 0 && (
            <div className="flex items-center gap-2">
              {waypoints.length >= 2 && (
                <button
                  type="button"
                  onClick={onReverseWaypoints}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-topo-muted hover:text-topo-ink transition-colors whitespace-nowrap"
                  title="Reverse route direction"
                >
                  <ArrowUpDown className="w-3 h-3" />
                  Reverse
                </button>
              )}
              <button
                type="button"
                onClick={onClearWaypoints}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-topo-muted hover:text-red-600 dark:hover:text-red-400 transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                Clear
              </button>
            </div>
          )}
        </div>

        <StopsList
          waypoints={waypoints}
          onRemoveWaypoint={onRemoveWaypoint}
          onReorderWaypoint={onReorderWaypoint}
        />
      </div>

      {/* Elevation Smoothing & Routing Controls */}
      <div className="pt-2 border-t border-topo-border space-y-3">
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold text-topo-ink">
              Elevation Smoothing
            </span>
            <span className="text-[11px] text-topo-muted">
              Fixes DEM spikes
            </span>
          </div>
          <div className="flex items-center gap-1 p-1 bg-topo-canvas border border-topo-border rounded-md">
            {(
              [
                { value: 'raw', label: 'Raw DEM' },
                { value: 'balanced', label: 'Balanced' },
                { value: 'strong', label: 'Smooth' },
              ] as Array<{ value: ElevationSmoothing; label: string }>
            ).map((opt) => {
              const isActive = config.elevationSmoothing === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() =>
                    onConfigChange({ elevationSmoothing: opt.value })
                  }
                  className={`relative flex-1 py-1.5 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    isActive
                      ? 'text-topo-ink'
                      : 'text-topo-muted hover:text-topo-ink'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="workbench-smoothing-pill"
                      transition={{
                        type: 'spring',
                        stiffness: 460,
                        damping: 34,
                      }}
                      className="absolute inset-0 bg-topo-surface dark:bg-[#222823] rounded shadow-xs border border-topo-border"
                    />
                  )}
                  <span className="relative z-10">{opt.label}</span>
                </button>
              );
            })}
          </div>
          {showSmoothingComparison && currentSummary && (
            <p className="mt-1.5 text-[11px] font-mono tabular-nums text-topo-muted">
              Max grade: {currentSummary.rawMaxGradePercent.toFixed(1)}%{' → '}
              <span className="text-topo-ink font-medium">
                {currentSummary.maxGradePercent.toFixed(1)}%
              </span>
              {' · '}
              Gain:{' '}
              {formatElevation(
                currentSummary.rawElevationGainMeters,
                config.unitSystem
              )}
              {' → '}
              <span className="text-topo-ink font-medium">
                {formatElevation(
                  currentSummary.elevationGainMeters,
                  config.unitSystem
                )}
              </span>
            </p>
          )}
        </div>

        {!isGpxMode && (
          <>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-semibold text-topo-ink">
                  Routing Mode
                </span>
                <span className="text-[11px] text-topo-muted">
                  Walk / Path default
                </span>
              </div>
              <div className="flex items-center gap-1 p-1 bg-topo-canvas border border-topo-border rounded-md">
                {(
                  [
                    { value: 'WALKING', label: 'Walk / Path' },
                    { value: 'DRIVING', label: 'Drive / Road' },
                  ] as const
                ).map((opt) => {
                  const isActive = config.travelMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onConfigChange({ travelMode: opt.value })}
                      className={`relative flex-1 py-1.5 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                        isActive
                          ? 'text-topo-ink'
                          : 'text-topo-muted hover:text-topo-ink'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="workbench-mode-pill"
                          transition={{
                            type: 'spring',
                            stiffness: 460,
                            damping: 34,
                          }}
                          className="absolute inset-0 bg-topo-surface dark:bg-[#222823] rounded shadow-xs border border-topo-border"
                        />
                      )}
                      <span className="relative z-10">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="flex items-center gap-2.5 px-3 py-2 border border-topo-border rounded-md bg-topo-canvas/60 text-xs text-topo-ink cursor-pointer">
              <input
                type="checkbox"
                checked={config.loopToStart}
                onChange={(e) =>
                  onConfigChange({ loopToStart: e.target.checked })
                }
                className="accent-trail-accent"
              />
              <span>Loop back to start</span>
            </label>
          </>
        )}

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1 p-0.5 bg-topo-canvas border border-topo-border rounded-md">
            {(
              [
                { value: 'metric', label: 'km / m' },
                { value: 'imperial', label: 'mi / ft' },
              ] as const
            ).map((opt) => {
              const isActive = config.unitSystem === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onConfigChange({ unitSystem: opt.value })}
                  className={`relative px-2.5 py-1.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    isActive
                      ? 'text-topo-ink'
                      : 'text-topo-muted hover:text-topo-ink'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="workbench-units-pill"
                      transition={{
                        type: 'spring',
                        stiffness: 460,
                        damping: 34,
                      }}
                      className="absolute inset-0 bg-topo-surface dark:bg-[#222823] rounded shadow-xs border border-topo-border/70"
                    />
                  )}
                  <span className="relative z-10">{opt.label}</span>
                </button>
              );
            })}
          </div>

          {currentSummary && waypoints.length >= 2 && (
            <button
              type="button"
              disabled={isSavingToDrive}
              onClick={onSaveCurrentRoute}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-topo-ink border border-topo-border rounded-md hover:bg-topo-canvas disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Bookmark className="w-3.5 h-3.5 text-trail-accent" />
              {isSavingToDrive ? 'Saving...' : 'Save to Drive'}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
