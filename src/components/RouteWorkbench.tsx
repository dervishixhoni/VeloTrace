import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  FileUp,
  Link2,
  MapPin,
  Mountain,
  Plus,
  RotateCcw,
  Search,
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
  SupportedTravelMode,
  Waypoint,
} from '../types/route';
import {
  formatDistance,
  formatElevation,
  getGradeColor,
} from '../utils/geo';
import { parseGpxXmlString } from '../utils/gpxImport';
import { parseGoogleMapsUrl } from '../utils/mapsUrlParser';
import { notifyQuotaExceededIfRelevant } from '../utils/quota';

export type WorkbenchTab = 'builder' | 'import' | 'climbs' | 'saved';

interface RouteWorkbenchProps {
  activeTab: WorkbenchTab;
  onTabChange: (tab: WorkbenchTab) => void;
  waypoints: Waypoint[];
  isGpxMode: boolean;
  onExitGpxMode: () => void;
  onImportGpxFile: (parsed: ParsedGpxImport) => void;
  onAddWaypoint: (wp: Omit<Waypoint, 'id'>) => void;
  onRemoveWaypoint: (id: string) => void;
  onMoveWaypoint: (index: number, direction: -1 | 1) => void;
  onReverseWaypoints: () => void;
  onClearWaypoints: () => void;
  onImportWaypoints: (
    name: string,
    wps: Array<{ label: string; lat: number; lng: number }>,
    mode?: SupportedTravelMode
  ) => void;
  config: RouteConfig;
  onConfigChange: (patch: Partial<RouteConfig>) => void;
  showCyclingLayer: boolean;
  onToggleCyclingLayer: () => void;
  climbs: ClimbSegment[];
  selectedClimbIndex: number | null;
  onSelectClimb: (index: number | null) => void;
  savedRoutes: SavedRoute[];
  onLoadSavedRoute: (saved: SavedRoute) => void;
  onDeleteSavedRoute: (id: string) => void;
  onSaveCurrentRoute: () => void;
  currentSummary: RouteSummary | null;
  routeError: string | null;
  onRetryRoute: () => void;
}

export function RouteWorkbench({
  activeTab,
  onTabChange,
  waypoints,
  isGpxMode,
  onExitGpxMode,
  onImportGpxFile,
  onAddWaypoint,
  onRemoveWaypoint,
  onMoveWaypoint,
  onReverseWaypoints,
  onClearWaypoints,
  onImportWaypoints,
  config,
  onConfigChange,
  showCyclingLayer,
  onToggleCyclingLayer,
  climbs,
  selectedClimbIndex,
  onSelectClimb,
  savedRoutes,
  onLoadSavedRoute,
  onDeleteSavedRoute,
  onSaveCurrentRoute,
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
        parsed.travelMode ?? 'BICYCLING'
      );
      setImportStatus(
        `Imported ${resolvedStops.length} ${resolvedStops.length === 1 ? 'location' : 'stops'}.`
      );
      setUrlInput('');
      onTabChange('builder');
    } catch (err: unknown) {
      notifyQuotaExceededIfRelevant(err);
      setImportError(
        err instanceof Error
          ? err.message
          : 'Failed to import Google Maps URL.'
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
    <aside className="w-full lg:w-[390px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-topo-border flex flex-col min-h-0">
      <div className="flex-1 overflow-y-auto topo-scroll p-4 space-y-5">
        {activeTab === 'builder' && (
          <>
            {isGpxMode ? (
              <div className="p-3 bg-topo-canvas border border-topo-border rounded-md space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-topo-ink">
                    Inspecting Uploaded GPX Track
                  </span>
                  <button
                    type="button"
                    onClick={onExitGpxMode}
                    className="text-[11px] font-medium text-trail-accent hover:underline whitespace-nowrap"
                  >
                    Switch to Route Builder
                  </button>
                </div>
                <p className="text-[11px] text-topo-muted leading-relaxed">
                  Adjust Elevation Smoothing below to filter single-segment DEM
                  grade spikes, then export the cleaned GPX 1.1 file.
                </p>
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="waypoint-search-input"
                    className="text-xs font-semibold text-topo-ink"
                  >
                    Add Waypoint
                  </label>
                  <span className="text-[11px] text-topo-muted">
                    Or click map
                  </span>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-topo-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="waypoint-search-input"
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search trailhead, pass, or address..."
                    className="w-full pl-9 pr-3 py-2 text-sm bg-topo-canvas border border-topo-border rounded-md focus:outline-none focus:border-trail-accent transition-colors"
                  />
                </div>

                {searchError && (
                  <div className="mt-2 p-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800 flex items-center justify-between gap-2">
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
                  <div className="mt-1.5 border border-topo-border rounded-md bg-white shadow-sm divide-y divide-topo-border/70 max-h-52 overflow-y-auto">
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
                            className="w-full text-left px-3 py-2 hover:bg-topo-canvas transition-colors flex items-start gap-2.5"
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

            {routeError && (
              <div
                role="alert"
                className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-950 space-y-2"
              >
                <p className="leading-relaxed">{routeError}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onRetryRoute}
                    className="px-2.5 py-1 bg-white border border-amber-300 rounded font-medium hover:bg-amber-100 transition-colors whitespace-nowrap"
                  >
                    Retry
                  </button>
                  {config.travelMode === 'BICYCLING' && (
                    <button
                      type="button"
                      onClick={() =>
                        onConfigChange({ travelMode: 'DRIVING' })
                      }
                      className="px-2.5 py-1 bg-amber-900 text-white rounded font-medium hover:bg-amber-800 transition-colors whitespace-nowrap"
                    >
                      Use Road Geometry Fallback
                    </button>
                  )}
                </div>
              </div>
            )}

            {!isGpxMode && (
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
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-topo-muted hover:text-red-600 transition-colors whitespace-nowrap"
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
                      Click directly on the map to drop your start and finish
                      pins, search places above, or import a Google Maps link or
                      GPX file.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-topo-border border border-topo-border rounded-md bg-white">
                    {waypoints.map((wp, idx) => {
                      const isStart = idx === 0;
                      const isFinish =
                        idx === waypoints.length - 1 && waypoints.length > 1;
                      const code = isStart
                        ? 'S'
                        : isFinish
                          ? 'F'
                          : String(idx + 1);
                      return (
                        <li
                          key={wp.id}
                          className="px-3 py-2 flex items-center gap-2.5 hover:bg-topo-canvas/50 transition-colors"
                        >
                          <span
                            className={`w-5 h-5 rounded-full shrink-0 flex items-center justify-center text-[10px] font-mono font-semibold text-white ${
                              isStart
                                ? 'bg-emerald-600'
                                : isFinish
                                  ? 'bg-trail-accent'
                                  : 'bg-topo-ink'
                            }`}
                          >
                            {code}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium text-topo-ink truncate">
                              {wp.label}
                            </p>
                            <p className="text-[11px] font-mono text-topo-muted tabular-nums">
                              {wp.lat.toFixed(4)}, {wp.lng.toFixed(4)}
                            </p>
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => onMoveWaypoint(idx, -1)}
                              className="p-1 text-topo-muted hover:text-topo-ink disabled:opacity-30"
                              aria-label="Move stop up"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === waypoints.length - 1}
                              onClick={() => onMoveWaypoint(idx, 1)}
                              className="p-1 text-topo-muted hover:text-topo-ink disabled:opacity-30"
                              aria-label="Move stop down"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onRemoveWaypoint(wp.id)}
                              className="p-1 text-topo-muted hover:text-red-600"
                              aria-label="Remove stop"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}

            {/* Elevation Smoothing & DEM Spike Filter */}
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
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        onConfigChange({ elevationSmoothing: opt.value })
                      }
                      className={`flex-1 py-1.5 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                        config.elevationSmoothing === opt.value
                          ? 'bg-white text-topo-ink shadow-xs border border-topo-border/60'
                          : 'text-topo-muted hover:text-topo-ink'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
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
                    <span className="block text-xs font-semibold text-topo-ink mb-1.5">
                      Routing Mode
                    </span>
                    <div className="flex items-center gap-1 p-1 bg-topo-canvas border border-topo-border rounded-md">
                      {(
                        [
                          { value: 'BICYCLING', label: 'Road & Bike' },
                          { value: 'WALKING', label: 'Gravel / Path' },
                          { value: 'DRIVING', label: 'Road (Full)' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            onConfigChange({ travelMode: opt.value })
                          }
                          className={`flex-1 py-1.5 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                            config.travelMode === opt.value
                              ? 'bg-white text-topo-ink shadow-xs border border-topo-border/60'
                              : 'text-topo-muted hover:text-topo-ink'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex items-center gap-2 px-2.5 py-2 border border-topo-border rounded-md bg-topo-canvas/60 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.loopToStart}
                        onChange={(e) =>
                          onConfigChange({ loopToStart: e.target.checked })
                        }
                        className="accent-trail-accent"
                      />
                      <span>Loop to start</span>
                    </label>

                    <label className="flex items-center gap-2 px-2.5 py-2 border border-topo-border rounded-md bg-topo-canvas/60 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showCyclingLayer}
                        onChange={onToggleCyclingLayer}
                        className="accent-trail-accent"
                      />
                      <span>Bike lanes</span>
                    </label>
                  </div>

                  {config.travelMode === 'DRIVING' && (
                    <div className="flex flex-wrap items-center gap-3 text-xs text-topo-muted">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={config.avoidHighways}
                          onChange={(e) =>
                            onConfigChange({ avoidHighways: e.target.checked })
                          }
                          className="accent-trail-accent"
                        />
                        <span>Avoid highways</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={config.avoidTolls}
                          onChange={(e) =>
                            onConfigChange({ avoidTolls: e.target.checked })
                          }
                          className="accent-trail-accent"
                        />
                        <span>Avoid tolls</span>
                      </label>
                    </div>
                  )}
                </>
              )}

              <div className="flex items-center justify-between pt-1">
                <div className="flex items-center gap-1 p-0.5 bg-topo-canvas border border-topo-border rounded-md">
                  <button
                    type="button"
                    onClick={() => onConfigChange({ unitSystem: 'metric' })}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                      config.unitSystem === 'metric'
                        ? 'bg-white text-topo-ink shadow-xs'
                        : 'text-topo-muted hover:text-topo-ink'
                    }`}
                  >
                    km / m
                  </button>
                  <button
                    type="button"
                    onClick={() => onConfigChange({ unitSystem: 'imperial' })}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                      config.unitSystem === 'imperial'
                        ? 'bg-white text-topo-ink shadow-xs'
                        : 'text-topo-muted hover:text-topo-ink'
                    }`}
                  >
                    mi / ft
                  </button>
                </div>

                {!isGpxMode && currentSummary && waypoints.length >= 2 && (
                  <button
                    type="button"
                    onClick={onSaveCurrentRoute}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-topo-border rounded-md hover:bg-topo-canvas transition-colors whitespace-nowrap"
                  >
                    <Bookmark className="w-3.5 h-3.5 text-trail-accent" />
                    Save Route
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
                <h2 className="font-display text-sm font-bold text-topo-ink">
                  Import Google Maps Route Link
                </h2>
                <p className="text-xs text-topo-muted mt-1 leading-relaxed">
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
                    className="w-full p-3 text-xs font-mono bg-topo-canvas border border-topo-border rounded-md focus:outline-none focus:border-trail-accent resize-none"
                  />
                </div>

                {importError && (
                  <div
                    role="alert"
                    className="p-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800"
                  >
                    {importError}
                  </div>
                )}

                {importStatus && (
                  <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
                    {importStatus}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isImportingUrl || !urlInput.trim()}
                  className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-trail-accent hover:bg-trail-accent-hover disabled:opacity-50 rounded-md transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  {isImportingUrl ? 'Resolving Route...' : 'Import Route'}
                </button>
              </form>
            </div>

            {/* Existing GPX upload for smoothing & grade spike inspection */}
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
                  className="p-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800"
                >
                  {gpxUploadError}
                </div>
              )}

              <button
                type="button"
                onClick={() => gpxFileInputRef.current?.click()}
                className="w-full py-3 px-4 border border-dashed border-topo-border hover:border-trail-accent bg-topo-canvas/60 hover:bg-topo-canvas rounded-md text-xs font-medium text-topo-ink transition-colors inline-flex items-center justify-center gap-2"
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
              <h2 className="font-display text-sm font-bold text-topo-ink">
                Detected Climb Segments
              </h2>
              <p className="text-xs text-topo-muted mt-0.5">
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
                        isSelected ? 'bg-orange-50/70' : 'hover:bg-topo-canvas'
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
                          {formatDistance(climb.lengthMeters, config.unitSystem)}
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
          <div className="space-y-3">
            <div>
              <h2 className="font-display text-sm font-bold text-topo-ink">
                Saved Routes
              </h2>
              <p className="text-xs text-topo-muted mt-0.5">
                Stored locally in your browser for quick re-export.
              </p>
            </div>

            {savedRoutes.length === 0 ? (
              <div className="p-4 border border-dashed border-topo-border rounded-md bg-topo-canvas/60 text-xs text-topo-muted leading-relaxed">
                No saved routes yet. Save a route from the Builder or export a
                GPX file to keep it here.
              </div>
            ) : (
              <div className="divide-y divide-topo-border border border-topo-border rounded-md">
                {savedRoutes.map((route) => (
                  <div
                    key={route.id}
                    className="p-3 flex items-start justify-between gap-2 hover:bg-topo-canvas/60 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onLoadSavedRoute(route)}
                      className="text-left min-w-0 flex-1"
                    >
                      <p className="text-xs font-semibold text-topo-ink truncate flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-trail-accent shrink-0" />
                        <span className="truncate">{route.name}</span>
                      </p>
                      <p className="mt-1 text-[11px] font-mono tabular-nums text-topo-muted">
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
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSavedRoute(route.id)}
                      className="p-1.5 text-topo-muted hover:text-red-600 shrink-0"
                      aria-label="Delete saved route"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
