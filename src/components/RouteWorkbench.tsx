import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  ArrowUpDown,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  Circle,
  FileUp,
  FolderOpen,
  GripVertical,
  Link2,
  LogOut,
  MapPin,
  Mountain,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { useAutocompleteSuggestions } from '../hooks/useAutocompleteSuggestions';
import type {
  ClimbSegment,
  ElevationSmoothing,
  ParsedGpxImport,
  RouteConfig,
  RouteSummary,
  SavedRoute,
  SegmentMode,
  SupportedTravelMode,
  Waypoint,
} from '../types/route';
import { formatDistance, formatElevation, getGradeColor } from '../utils/geo';
import { parseGpxXmlString } from '../utils/gpxImport';
import { parseGoogleMapsUrl } from '../utils/mapsUrlParser';
import { notifyQuotaExceededIfRelevant } from '../utils/quota';

export type WorkbenchTab = 'builder' | 'import' | 'climbs' | 'saved';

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

function GoogleSignInButton({
  onClick,
  disabled,
  label = 'Sign in with Google',
}: {
  onClick: () => void;
  disabled: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="gsi-material-button w-full"
    >
      <div className="gsi-material-button-state" />
      <div className="gsi-material-button-content-wrapper">
        <div className="gsi-material-button-icon">
          <svg
            version="1.1"
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 48 48"
            style={{ display: 'block' }}
          >
            <path
              fill="#EA4335"
              d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
            />
            <path
              fill="#4285F4"
              d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
            />
            <path
              fill="#FBBC05"
              d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
            />
            <path
              fill="#34A853"
              d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
            />
            <path fill="none" d="M0 0h48v48H0z" />
          </svg>
        </div>
        <span className="gsi-material-button-contents">{label}</span>
      </div>
    </button>
  );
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
  const placesLib = useMapsLibrary('places');
  const gpxFileInputRef = useRef<HTMLInputElement | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const {
    suggestions,
    isLoading: isSearching,
    error: searchError,
    retry: retrySearch,
    resetSession,
  } = useAutocompleteSuggestions(searchQuery);

  const [urlInput, setUrlInput] = useState('');
  const [isImportingUrl, setIsImportingUrl] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [gpxUploadError, setGpxUploadError] = useState<string | null>(null);
  const [savedFilter, setSavedFilter] = useState<'all' | 'planned' | 'completed'>(
    'all'
  );
  const [expandedRouteKey, setExpandedRouteKey] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState('');
  const [completedAtDraft, setCompletedAtDraft] = useState('');
  const [aiErrorsByKey, setAiErrorsByKey] = useState<Record<string, string>>({});

  const openOrToggleRouteDetails = (route: SavedRoute) => {
    const key = route.driveFileId || route.id;
    if (expandedRouteKey === key) {
      setExpandedRouteKey(null);
      return;
    }
    setExpandedRouteKey(key);
    setNotesDraft(route.completionNotes ?? '');
    setCompletedAtDraft(
      route.completedAt?.slice(0, 10) || new Date().toISOString().slice(0, 10)
    );
  };

  const formatShortDate = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
    return d.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const difficultyToneClass = (
    difficulty: NonNullable<SavedRoute['aiAnalysis']>['difficulty']
  ) => {
    if (difficulty === 'Very Hard') return 'text-red-600 dark:text-red-400';
    if (difficulty === 'Challenging') return 'text-trail-accent';
    if (difficulty === 'Moderate') return 'text-amber-600 dark:text-amber-400';
    return 'text-emerald-600 dark:text-emerald-400';
  };

  // Stops are reordered only by dragging their grip handle. Pointer events
  // cover mouse and touch; item midpoints are measured once when a drag starts.
  const stopsListRef = useRef<HTMLUListElement | null>(null);
  const stopDragRef = useRef<{
    pointerId: number;
    from: number;
    to: number;
    startY: number;
    centers: number[];
  } | null>(null);
  const [stopDrag, setStopDrag] = useState<{
    from: number;
    to: number;
    dy: number;
    height: number;
  } | null>(null);

  const handleStopGripPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    index: number
  ) => {
    if (e.button !== 0 || !stopsListRef.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rects = Array.from(stopsListRef.current.children).map((el) =>
      el.getBoundingClientRect()
    );
    stopDragRef.current = {
      pointerId: e.pointerId,
      from: index,
      to: index,
      startY: e.clientY,
      centers: rects.map((r) => r.top + r.height / 2),
    };
    setStopDrag({
      from: index,
      to: index,
      dy: 0,
      height: rects[index]?.height ?? 0,
    });
  };

  const handleStopGripPointerMove = (
    e: React.PointerEvent<HTMLButtonElement>
  ) => {
    const drag = stopDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dy = e.clientY - drag.startY;
    const draggedCenter = drag.centers[drag.from] + dy;
    let to = drag.from;
    drag.centers.forEach((center, idx) => {
      if (idx < drag.from && draggedCenter < center) to = Math.min(to, idx);
      if (idx > drag.from && draggedCenter > center) to = Math.max(to, idx);
    });
    drag.to = to;
    setStopDrag((prev) => (prev ? { ...prev, to, dy } : prev));
  };

  const finishStopDrag = (
    e: React.PointerEvent<HTMLButtonElement>,
    commit: boolean
  ) => {
    const drag = stopDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    stopDragRef.current = null;
    setStopDrag(null);
    if (commit && drag.to !== drag.from) onReorderWaypoint(drag.from, drag.to);
  };

  const stopDragOffset = (idx: number): number => {
    if (!stopDrag) return 0;
    const { from, to, dy, height } = stopDrag;
    if (idx === from) return dy;
    if (from < to && idx > from && idx <= to) return -height;
    if (from > to && idx >= to && idx < from) return height;
    return 0;
  };

  const handleSelectSuggestion = async (
    suggestion: google.maps.places.AutocompleteSuggestion
  ) => {
    if (!placesLib || !suggestion.placePrediction) return;
    const place = suggestion.placePrediction.toPlace();
    try {
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location'],
      });
      if (!place.location) return;
      onAddWaypoint({
        label:
          place.displayName ||
          place.formattedAddress ||
          suggestion.placePrediction.text.text,
        lat: place.location.lat(),
        lng: place.location.lng(),
        placeId: place.id,
        source: 'search',
        segmentMode: 'routed',
      });
      setSearchQuery('');
      resetSession();
    } catch (err: unknown) {
      notifyQuotaExceededIfRelevant(err);
      console.error('Place fetchFields failed:', err);
    }
  };

  const handleImportUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportError(null);
    setImportStatus(null);
    setIsImportingUrl(true);

    try {
      const parsed = await parseGoogleMapsUrl(urlInput);
      const resolvedStops: Array<{ label: string; lat: number; lng: number }> =
        [];

      for (const wp of parsed.waypoints) {
        if (
          !wp.needsGeocoding &&
          typeof wp.lat === 'number' &&
          typeof wp.lng === 'number'
        ) {
          resolvedStops.push({ label: wp.label, lat: wp.lat, lng: wp.lng });
          continue;
        }

        if (!placesLib) {
          throw new Error(
            'Places service is still loading. Please retry in a moment.'
          );
        }

        const { places } = await placesLib.Place.searchByText({
          textQuery: wp.label,
          fields: ['displayName', 'location'],
          maxResultCount: 1,
        });

        const match = places?.[0];
        if (match?.location) {
          resolvedStops.push({
            label: match.displayName || wp.label,
            lat: match.location.lat(),
            lng: match.location.lng(),
          });
        }
      }

      if (resolvedStops.length === 0) {
        throw new Error(
          'Could not locate any stops from that URL. Try pasting a Google Maps directions link with addresses or coordinates.'
        );
      }

      const routeTitle =
        resolvedStops.length >= 2
          ? `${resolvedStops[0].label} to ${resolvedStops[resolvedStops.length - 1].label}`
          : resolvedStops[0].label;

      onImportWaypoints(
        routeTitle,
        resolvedStops,
        parsed.travelMode ?? 'WALKING'
      );
      setImportStatus(
        `Imported ${resolvedStops.length} ${resolvedStops.length === 1 ? 'location' : 'stops'}.`
      );
      setUrlInput('');
      onTabChange('builder');
    } catch (err: unknown) {
      notifyQuotaExceededIfRelevant(err);
      setImportError(
        err instanceof Error ? err.message : 'Failed to import Google Maps URL.'
      );
    } finally {
      setIsImportingUrl(false);
    }
  };

  const handleGpxFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setGpxUploadError(null);

    try {
      const text = await file.text();
      const parsed = parseGpxXmlString(text, file.name);
      onImportGpxFile(parsed);
      onTabChange('builder');
    } catch (err: unknown) {
      setGpxUploadError(
        err instanceof Error ? err.message : 'Unable to parse GPX file.'
      );
    } finally {
      e.target.value = '';
    }
  };

  const showSmoothingComparison =
    currentSummary &&
    config.elevationSmoothing !== 'raw' &&
    currentSummary.rawMaxGradePercent - currentSummary.maxGradePercent >= 0.5;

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

              {waypoints.length === 0 ? (
                <div className="p-4 border border-dashed border-topo-border rounded-md bg-topo-canvas/60 text-xs text-topo-muted space-y-2">
                  <p className="leading-relaxed">
                    Click or tap on the map to place routed stops, right-click
                    (or hold on mobile) to connect an unmapped trail directly,
                    or import a Google Maps link or GPX file.
                  </p>
                </div>
              ) : (
                <ul
                  ref={stopsListRef}
                  className={`divide-y divide-topo-border border border-topo-border rounded-md bg-topo-surface ${
                    stopDrag ? 'select-none' : ''
                  }`}
                >
                  {waypoints.map((wp, idx) => {
                    const isStart = idx === 0;
                    const isFinish =
                      idx === waypoints.length - 1 && waypoints.length > 1;
                    const segMode: SegmentMode =
                      idx > 0 && wp.segmentMode === 'direct'
                        ? 'direct'
                        : 'routed';
                    const code = isStart
                      ? 'S'
                      : isFinish
                        ? 'F'
                        : String(idx + 1);
                    const offset = stopDragOffset(idx);
                    const isDragged = stopDrag?.from === idx;
                    return (
                      <li
                        key={wp.id}
                        style={
                          offset
                            ? { transform: `translateY(${offset}px)` }
                            : undefined
                        }
                        className={`pl-1.5 pr-3 py-2 flex items-center gap-2 bg-topo-surface ${
                          isDragged
                            ? 'relative z-10 shadow-md ring-1 ring-topo-border'
                            : stopDrag
                              ? 'transition-transform duration-150'
                              : 'hover:bg-topo-canvas/50 transition-colors'
                        }`}
                      >
                        <button
                          type="button"
                          onPointerDown={(e) =>
                            handleStopGripPointerDown(e, idx)
                          }
                          onPointerMove={handleStopGripPointerMove}
                          onPointerUp={(e) => finishStopDrag(e, true)}
                          onPointerCancel={(e) => finishStopDrag(e, false)}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowUp' && idx > 0) {
                              e.preventDefault();
                              onReorderWaypoint(idx, idx - 1);
                            } else if (
                              e.key === 'ArrowDown' &&
                              idx < waypoints.length - 1
                            ) {
                              e.preventDefault();
                              onReorderWaypoint(idx, idx + 1);
                            }
                          }}
                          className={`p-1 rounded touch-none text-topo-muted hover:text-topo-ink hover:bg-topo-canvas ${
                            isDragged ? 'cursor-grabbing' : 'cursor-grab'
                          }`}
                          aria-label={`Reorder ${wp.label} (drag, or arrow keys)`}
                          title="Drag to reorder"
                        >
                          <GripVertical className="w-4 h-4" />
                        </button>
                        <span
                          className={`w-5 h-5 rounded-full shrink-0 flex items-center justify-center text-[10px] font-mono font-semibold text-white ${
                            isStart
                              ? 'bg-emerald-600'
                              : isFinish
                                ? 'bg-trail-accent'
                                : 'bg-[#161A17] dark:bg-[#2F3731]'
                          } ${segMode === 'direct' ? 'ring-2 ring-orange-400/80 ring-offset-1 ring-offset-topo-surface' : ''}`}
                        >
                          {code}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium text-topo-ink truncate">
                            {wp.label}
                          </p>
                          <p className="text-[11px] font-mono text-topo-muted tabular-nums truncate">
                            {wp.lat.toFixed(4)}, {wp.lng.toFixed(4)}
                            {idx > 0 && segMode === 'direct' && (
                              <span className="text-trail-accent font-sans font-medium">
                                {' '}
                                · Direct Trail
                              </span>
                            )}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemoveWaypoint(wp.id)}
                          className="p-1.5 shrink-0 text-topo-muted hover:text-red-600 dark:hover:text-red-400"
                          aria-label="Remove stop"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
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
                    Max grade: {currentSummary.rawMaxGradePercent.toFixed(1)}%
                    {' → '}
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
                            onClick={() =>
                              onConfigChange({ travelMode: opt.value })
                            }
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
        )}

        {activeTab === 'import' && (
          <div className="space-y-5">
            <div className="space-y-3">
              <div>
                <h2 className="hidden lg:block font-display text-sm font-bold text-topo-ink">
                  Import Google Maps Route Link
                </h2>
                <p className="text-xs text-topo-muted lg:mt-1 leading-relaxed">
                  Paste a Google Maps directions URL from desktop or mobile
                  (including <span className="font-mono">maps.app.goo.gl</span>{' '}
                  shortlinks) to extract stops and build an elevation-smoothed
                  GPX track.
                </p>
              </div>

              <form onSubmit={handleImportUrl} className="space-y-3">
                <div>
                  <label
                    htmlFor="maps-url-input"
                    className="block text-xs font-medium text-topo-ink mb-1.5"
                  >
                    Google Maps URL
                  </label>
                  <textarea
                    id="maps-url-input"
                    rows={3}
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://www.google.com/maps/dir/..."
                    className="w-full p-3 text-xs font-mono bg-topo-canvas text-topo-ink border border-topo-border rounded-md focus:outline-none focus:border-trail-accent resize-none"
                  />
                </div>

                {importError && (
                  <div
                    role="alert"
                    className="p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-md text-xs text-red-800 dark:text-red-200"
                  >
                    {importError}
                  </div>
                )}

                {importStatus && (
                  <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-md text-xs text-emerald-900 dark:text-emerald-200">
                    {importStatus}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isImportingUrl || !urlInput.trim()}
                  className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-trail-accent hover:bg-trail-accent-hover disabled:opacity-50 rounded-md transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap min-h-[44px]"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  {isImportingUrl ? 'Resolving Route...' : 'Import Route'}
                </button>
              </form>
            </div>

            <div className="pt-4 border-t border-topo-border space-y-2.5">
              <div>
                <h3 className="font-display text-sm font-bold text-topo-ink">
                  Smooth an Existing .GPX File
                </h3>
                <p className="text-xs text-topo-muted mt-1 leading-relaxed">
                  Upload any GPX file to remove single-segment DEM grade spikes,
                  compare raw vs. smoothed max grade, and re-export a clean GPX
                  1.1 track.
                </p>
              </div>

              <input
                ref={gpxFileInputRef}
                type="file"
                accept=".gpx,application/gpx+xml,text/xml"
                onChange={handleGpxFileChange}
                className="hidden"
              />

              {gpxUploadError && (
                <div
                  role="alert"
                  className="p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-md text-xs text-red-800 dark:text-red-200"
                >
                  {gpxUploadError}
                </div>
              )}

              <button
                type="button"
                onClick={() => gpxFileInputRef.current?.click()}
                className="w-full py-3 px-4 border border-dashed border-topo-border hover:border-trail-accent bg-topo-canvas/60 hover:bg-topo-canvas rounded-md text-xs font-medium text-topo-ink transition-colors inline-flex items-center justify-center gap-2 min-h-[44px]"
              >
                <FileUp className="w-4 h-4 text-trail-accent" />
                Select .GPX File to Smooth &amp; Inspect
              </button>
            </div>
          </div>
        )}

        {activeTab === 'climbs' && (
          <div className="space-y-3">
            <div>
              <h2 className="hidden lg:block font-display text-sm font-bold text-topo-ink">
                Detected Climb Segments
              </h2>
              <p className="text-xs text-topo-muted lg:mt-0.5">
                Sustained ascents identified along your route. Select a climb to
                zoom and highlight it on the profile.
              </p>
            </div>

            {climbs.length === 0 ? (
              <div className="p-4 border border-dashed border-topo-border rounded-md bg-topo-canvas/60 text-xs text-topo-muted leading-relaxed">
                {waypoints.length < 2
                  ? 'Load or build a route first to analyze climbs.'
                  : 'No sustained climbs above 2% average grade were detected on this route.'}
              </div>
            ) : (
              <div className="divide-y divide-topo-border border border-topo-border rounded-md">
                {climbs.map((climb) => {
                  const isSelected = selectedClimbIndex === climb.index;
                  const gradeColor = getGradeColor(climb.averageGradePercent);
                  return (
                    <button
                      key={climb.index}
                      type="button"
                      onClick={() =>
                        onSelectClimb(isSelected ? null : climb.index)
                      }
                      className={`w-full text-left p-3 transition-colors ${
                        isSelected
                          ? 'bg-orange-50/80 dark:bg-orange-950/35'
                          : 'hover:bg-topo-canvas'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-topo-ink flex items-center gap-1.5">
                          <Mountain className="w-3.5 h-3.5 text-topo-muted" />
                          Climb {climb.index}
                        </span>
                        <span
                          className="text-xs font-mono font-semibold tabular-nums"
                          style={{ color: gradeColor }}
                        >
                          {climb.averageGradePercent.toFixed(1)}% avg · Max{' '}
                          {climb.maxGradePercent.toFixed(1)}%
                        </span>
                      </div>
                      <div className="mt-1.5 text-[11px] font-mono tabular-nums text-topo-muted flex items-center gap-2">
                        <span>
                          {formatDistance(
                            climb.lengthMeters,
                            config.unitSystem
                          )}
                        </span>
                        <span>·</span>
                        <span>
                          +
                          {formatElevation(
                            climb.elevationGainMeters,
                            config.unitSystem
                          )}
                        </span>
                        <span>·</span>
                        <span>
                          km {(climb.startDistanceMeters / 1000).toFixed(1)}–
                          {(climb.endDistanceMeters / 1000).toFixed(1)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'saved' && (
          <div className="space-y-4">
            <div>
              <h2 className="hidden lg:block font-display text-sm font-bold text-topo-ink">
                Saved Routes in Google Drive
              </h2>
              <p className="text-xs text-topo-muted lg:mt-0.5 leading-relaxed">
                Routes save as paired <span className="font-mono">.gpx</span>{' '}
                and <span className="font-mono">.json</span> files in your{' '}
                <span className="font-medium text-topo-ink">
                  VeloTrace Routes
                </span>{' '}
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

                {currentSummary && waypoints.length >= 2 && (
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
                      { id: 'planned' as const, label: 'Planned', count: plannedCount },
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
                              const isExpanded = expandedRouteKey === routeKey;
                              const isUpdatingThis =
                                updatingDriveRouteId === routeKey;
                              const isAnalyzingThis =
                                analyzingRouteId === routeKey;
                              const savedNotes = route.completionNotes ?? '';
                              const savedDate =
                                route.completedAt?.slice(0, 10) ||
                                new Date().toISOString().slice(0, 10);
                              const notesDirty =
                                isExpanded &&
                                (notesDraft !== savedNotes ||
                                  (Boolean(route.completed) &&
                                    completedAtDraft !== savedDate));
                              const aiError = aiErrorsByKey[routeKey];

                              return (
                                <div key={routeKey}>
                                  <div className="p-3 flex items-start justify-between gap-2 hover:bg-topo-canvas/50 transition-colors">
                                    <button
                                      type="button"
                                      disabled={isUpdatingThis}
                                      onClick={() =>
                                        void onToggleRouteCompleted(route)
                                      }
                                      className="p-0.5 mt-0.5 text-topo-muted hover:text-emerald-600 dark:hover:text-emerald-400 disabled:opacity-45 transition-colors shrink-0"
                                      aria-label={
                                        route.completed
                                          ? `Mark ${route.name} as planned`
                                          : `Mark ${route.name} as completed`
                                      }
                                      title={
                                        route.completed
                                          ? 'Completed — click to mark planned'
                                          : 'Mark route as completed'
                                      }
                                    >
                                      {route.completed ? (
                                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                                      ) : (
                                        <Circle className="w-4 h-4" />
                                      )}
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => onLoadSavedRoute(route)}
                                      className="text-left min-w-0 flex-1"
                                    >
                                      <p className="text-xs font-semibold text-topo-ink truncate flex items-center gap-1.5">
                                        <MapPin className="w-3.5 h-3.5 text-trail-accent shrink-0" />
                                        <span className="truncate">
                                          {route.name}
                                        </span>
                                      </p>
                                      <div className="mt-1 flex flex-col gap-0.5 text-[11px] font-mono tabular-nums text-topo-muted">
                                        <p>
                                          {formatDistance(
                                            route.summary.distanceMeters,
                                            config.unitSystem
                                          )}{' '}
                                          · +
                                          {formatElevation(
                                            route.summary.elevationGainMeters,
                                            config.unitSystem
                                          )}{' '}
                                          · {route.waypoints.length} stops
                                          {route.completed && (
                                            <span className="text-emerald-600 dark:text-emerald-400">
                                              {' '}
                                              · Completed
                                              {route.completedAt
                                                ? ` ${formatShortDate(route.completedAt)}`
                                                : ''}
                                            </span>
                                          )}
                                        </p>
                                        {aiEnabled && route.aiAnalysis && (
                                          <p
                                            className={`flex items-center gap-1 ${difficultyToneClass(
                                              route.aiAnalysis.difficulty
                                            )}`}
                                            title="AI difficulty rating"
                                          >
                                            <Sparkles
                                              aria-hidden="true"
                                              className="w-3 h-3 shrink-0"
                                            />
                                            {route.aiAnalysis.difficulty}
                                          </p>
                                        )}
                                      </div>
                                    </button>

                                    <div className="flex items-center gap-0.5 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openOrToggleRouteDetails(route)
                                        }
                                        className="p-2 text-topo-muted hover:text-topo-ink rounded hover:bg-topo-canvas transition-colors"
                                        aria-expanded={isExpanded}
                                        aria-label={`${isExpanded ? 'Hide' : 'Show'} notes and details for ${route.name}`}
                                        title="Notes & route details"
                                      >
                                        <ChevronDown
                                          className={`w-3.5 h-3.5 transition-transform duration-150 ${
                                            isExpanded ? 'rotate-180' : ''
                                          }`}
                                        />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onRequestDeleteDriveRoute(route)
                                        }
                                        className="p-2 text-topo-muted hover:text-red-600 dark:hover:text-red-400 rounded hover:bg-topo-canvas transition-colors shrink-0"
                                        aria-label={`Delete ${route.name} from Google Drive`}
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </div>

                                  <AnimatePresence initial={false}>
                                    {isExpanded && (
                                      <motion.div
                                        initial={{ opacity: 0, height: 0 }}
                                        animate={{ opacity: 1, height: 'auto' }}
                                        exit={{ opacity: 0, height: 0 }}
                                        transition={{
                                          duration: 0.18,
                                          ease: [0.16, 1, 0.3, 1],
                                        }}
                                        className="overflow-hidden border-t border-topo-border/70 bg-topo-canvas/55"
                                      >
                                        <div className="p-3 space-y-3">
                                          <div className="space-y-2">
                                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                              <button
                                                type="button"
                                                disabled={isUpdatingThis}
                                                onClick={() =>
                                                  void onToggleRouteCompleted(
                                                    route
                                                  )
                                                }
                                                className={`inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${
                                                  route.completed
                                                    ? 'text-emerald-600 dark:text-emerald-400'
                                                    : 'text-topo-ink hover:text-trail-accent'
                                                }`}
                                              >
                                                {route.completed ? (
                                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                                ) : (
                                                  <Circle className="w-3.5 h-3.5" />
                                                )}
                                                {route.completed
                                                  ? 'Completed'
                                                  : 'Mark as completed'}
                                              </button>

                                              {route.completed && (
                                                <label className="flex items-center gap-1.5 text-[11px] text-topo-muted">
                                                  <span>Date</span>
                                                  <input
                                                    type="date"
                                                    value={completedAtDraft}
                                                    onChange={(e) =>
                                                      setCompletedAtDraft(
                                                        e.target.value
                                                      )
                                                    }
                                                    className="px-2 py-1 text-[11px] font-mono tabular-nums bg-topo-surface border border-topo-border rounded text-topo-ink focus:outline-none focus:border-trail-accent"
                                                  />
                                                </label>
                                              )}
                                            </div>

                                            <div>
                                              <label className="block text-[11px] font-medium text-topo-muted mb-1">
                                                Personal Completion Notes
                                              </label>
                                              <textarea
                                                rows={3}
                                                value={notesDraft}
                                                onChange={(e) =>
                                                  setNotesDraft(e.target.value)
                                                }
                                                placeholder="Road surface, climb pacing, gearing, water stops, weather..."
                                                className="w-full px-2.5 py-2 text-xs bg-topo-surface border border-topo-border rounded-md text-topo-ink placeholder:text-topo-muted/70 focus:outline-none focus:border-trail-accent resize-y"
                                              />
                                            </div>

                                            <div className="flex items-center justify-end gap-2">
                                              <button
                                                type="button"
                                                disabled={
                                                  isUpdatingThis || !notesDirty
                                                }
                                                onClick={() =>
                                                  void onSaveRouteCompletionDetails(
                                                    route,
                                                    {
                                                      completed: Boolean(
                                                        route.completed
                                                      ),
                                                      completedAt: route.completed
                                                        ? completedAtDraft
                                                        : route.completedAt,
                                                      completionNotes:
                                                        notesDraft.trim(),
                                                    }
                                                  )
                                                }
                                                className="px-3 py-1.5 text-xs font-semibold text-white bg-trail-accent hover:bg-trail-accent-hover disabled:opacity-45 rounded-md transition-colors whitespace-nowrap"
                                              >
                                                {isUpdatingThis
                                                  ? 'Saving...'
                                                  : 'Save Notes'}
                                              </button>
                                            </div>
                                          </div>

                                          {aiEnabled && (
                                            <div className="pt-3 border-t border-topo-border/70 space-y-2">
                                              <div className="flex items-center justify-between gap-2">
                                                <span className="text-xs font-semibold text-topo-ink inline-flex items-center gap-1.5">
                                                  <Activity className="w-3.5 h-3.5 text-trail-accent" />
                                                  Route Analysis
                                                </span>
                                                <button
                                                  type="button"
                                                  disabled={
                                                    isAnalyzingThis ||
                                                    isUpdatingThis
                                                  }
                                                  onClick={() => {
                                                    setAiErrorsByKey(
                                                      (prev) => {
                                                        const copy = {
                                                          ...prev,
                                                        };
                                                        delete copy[routeKey];
                                                        return copy;
                                                      }
                                                    );
                                                    void onAnalyzeSavedRoute(
                                                      route
                                                    ).then((errMsg) => {
                                                      if (errMsg) {
                                                        setAiErrorsByKey(
                                                          (prev) => ({
                                                            ...prev,
                                                            [routeKey]: errMsg,
                                                          })
                                                        );
                                                      }
                                                    });
                                                  }}
                                                  className="px-2.5 py-1 text-[11px] font-medium text-topo-ink bg-topo-surface border border-topo-border hover:border-trail-accent disabled:opacity-45 rounded transition-colors whitespace-nowrap"
                                                >
                                                  {isAnalyzingThis
                                                    ? 'Analyzing...'
                                                    : route.aiAnalysis
                                                      ? 'Re-analyze'
                                                      : 'Analyze Route'}
                                                </button>
                                              </div>

                                              {aiError && (
                                                <div
                                                  role="alert"
                                                  className="p-2 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded text-[11px] text-red-800 dark:text-red-200"
                                                >
                                                  {aiError}
                                                </div>
                                              )}

                                              {isAnalyzingThis &&
                                                !route.aiAnalysis && (
                                                  <p className="text-[11px] text-topo-muted">
                                                    Reviewing distance, elevation gain, and gradient profile...
                                                  </p>
                                                )}

                                              {route.aiAnalysis && (
                                                <div className="space-y-2 text-xs leading-relaxed">
                                                  <p className="text-[11px] font-mono tabular-nums text-topo-muted">
                                                    <span
                                                      className={`font-semibold ${difficultyToneClass(
                                                        route.aiAnalysis
                                                          .difficulty
                                                      )}`}
                                                      title="AI difficulty rating"
                                                    >
                                                      <Sparkles
                                                        aria-hidden="true"
                                                        className="inline-block w-3 h-3 mr-1 align-[-0.125em]"
                                                      />
                                                      {
                                                        route.aiAnalysis
                                                          .difficulty
                                                      }
                                                    </span>
                                                    {' · Analyzed '}
                                                    {formatShortDate(
                                                      route.aiAnalysis
                                                        .analyzedAt
                                                    )}
                                                  </p>
                                                  <p className="text-topo-ink">
                                                    {route.aiAnalysis.summary}
                                                  </p>
                                                  {route.aiAnalysis
                                                    .terrainNotes && (
                                                    <p className="text-topo-muted">
                                                      {
                                                        route.aiAnalysis
                                                          .terrainNotes
                                                      }
                                                    </p>
                                                  )}
                                                  {route.aiAnalysis.pacingTips
                                                    .length > 0 && (
                                                    <ul className="list-disc pl-4 space-y-1 text-topo-muted text-[11px]">
                                                      {route.aiAnalysis.pacingTips.map(
                                                        (tip, tipIdx) => (
                                                          <li key={tipIdx}>
                                                            {tip}
                                                          </li>
                                                        )
                                                      )}
                                                    </ul>
                                                  )}
                                                </div>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      </motion.div>
                                    )}
                                  </AnimatePresence>
                                </div>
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
                          {formatDistance(
                            route.summary.distanceMeters,
                            config.unitSystem
                          )}{' '}
                          · {route.waypoints.length} stops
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
        )}
      </div>
    </aside>
  );
}
