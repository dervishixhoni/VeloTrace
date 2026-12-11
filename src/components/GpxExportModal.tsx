import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Copy, Download, X } from 'lucide-react';
import type {
  ElevationSmoothing,
  ElevationTrackPoint,
  ExportDensity,
  RouteSummary,
  SupportedTravelMode,
  UnitSystem,
  Waypoint,
} from '../types/route';
import { formatDistance, formatElevation } from '../utils/geo';
import {
  buildGpx11String,
  downloadGpxFile,
  sanitizeFilename,
} from '../utils/gpx';

interface GpxExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  routeName: string;
  onRouteNameChange: (name: string) => void;
  waypoints: Waypoint[];
  trackPoints: ElevationTrackPoint[];
  summary: RouteSummary | null;
  unitSystem: UnitSystem;
  exportDensity: ExportDensity;
  onExportDensityChange: (density: ExportDensity) => void;
  elevationSmoothing: ElevationSmoothing;
  onElevationSmoothingChange: (smoothing: ElevationSmoothing) => void;
  isGpxMode: boolean;
  travelMode: SupportedTravelMode;
  onAfterExport: (name: string, gpxXml: string) => void;
}

export function GpxExportModal({
  isOpen,
  onClose,
  routeName,
  onRouteNameChange,
  waypoints,
  trackPoints,
  summary,
  unitSystem,
  exportDensity,
  onExportDensityChange,
  elevationSmoothing,
  onElevationSmoothingChange,
  isGpxMode,
  travelMode,
  onAfterExport,
}: GpxExportModalProps) {
  const [includeWaypoints, setIncludeWaypoints] = useState(true);
  const [copied, setCopied] = useState(false);

  const gpxString = useMemo(() => {
    if (!isOpen || trackPoints.length === 0) return '';
    return buildGpx11String({
      routeName,
      waypoints,
      trackPoints,
      includeWaypoints,
      travelMode,
    });
  }, [isOpen, routeName, waypoints, trackPoints, includeWaypoints, travelMode]);

  if (!isOpen) return null;

  const previewLines = gpxString.split('\n').slice(0, 16).join('\n');
  const approxKb = Math.max(1, Math.round(new Blob([gpxString]).size / 1024));

  const handleDownload = () => {
    downloadGpxFile(routeName, gpxString);
    onAfterExport(routeName, gpxString);
    onClose();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(gpxString);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (err) {
      console.error('Copy failed:', err);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gpx-export-title"
    >
      <div className="bg-topo-surface border border-topo-border rounded-lg w-full max-w-xl shadow-xl overflow-hidden max-h-[90dvh] flex flex-col">
        <div className="px-5 py-4 border-b border-topo-border flex items-center justify-between shrink-0">
          <div>
            <h2
              id="gpx-export-title"
              className="font-display text-base font-bold text-topo-ink"
            >
              Export GPX 1.1 Route
            </h2>
            <p className="text-xs text-topo-muted mt-0.5">
              Compatible with Garmin, Wahoo, Hammerhead, Strava, and Komoot
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-topo-muted hover:text-topo-ink rounded-md hover:bg-topo-canvas transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center"
            aria-label="Close export modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto topo-scroll">
          <div>
            <label
              htmlFor="export-route-name"
              className="block text-xs font-medium text-topo-ink mb-1.5"
            >
              Route Name &amp; Filename
            </label>
            <input
              id="export-route-name"
              type="text"
              value={routeName}
              onChange={(e) => onRouteNameChange(e.target.value)}
              placeholder="e.g. Tirana Farke Hekal Loop"
              className="w-full px-3 py-2 text-sm bg-topo-canvas text-topo-ink border border-topo-border rounded-md focus:outline-none focus:border-trail-accent"
            />
            <p className="text-[11px] font-mono text-topo-muted mt-1">
              File: {sanitizeFilename(routeName)} · ~{approxKb} KB
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <span className="block text-xs font-medium text-topo-ink mb-1.5">
                Elevation Smoothing (&lt;ele&gt;)
              </span>
              <div className="flex items-center gap-1 p-1 bg-topo-canvas border border-topo-border rounded-md">
                {(
                  [
                    { value: 'raw', label: 'Raw' },
                    { value: 'balanced', label: 'Balanced' },
                    { value: 'strong', label: 'Smooth' },
                  ] as const
                ).map((opt) => {
                  const isActive = elevationSmoothing === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onElevationSmoothingChange(opt.value)}
                      className={`relative flex-1 py-1.5 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                        isActive
                          ? 'text-topo-ink'
                          : 'text-topo-muted hover:text-topo-ink'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="export-smoothing-pill"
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

            {!isGpxMode ? (
              <div>
                <span className="block text-xs font-medium text-topo-ink mb-1.5">
                  Trackpoint Density
                </span>
                <div className="flex items-center gap-1 p-1 bg-topo-canvas border border-topo-border rounded-md">
                  {(
                    [
                      { value: 'standard', label: 'Standard (~360)' },
                      { value: 'high', label: 'High (~600)' },
                    ] as const
                  ).map((opt) => {
                    const isActive = exportDensity === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => onExportDensityChange(opt.value)}
                        className={`relative flex-1 py-1.5 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                          isActive
                            ? 'text-topo-ink'
                            : 'text-topo-muted hover:text-topo-ink'
                        }`}
                      >
                        {isActive && (
                          <motion.span
                            layoutId="export-density-pill"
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
            ) : (
              <div className="flex flex-col justify-end">
                <label className="flex items-center gap-2.5 px-3 py-2 border border-topo-border rounded-md bg-topo-canvas cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeWaypoints}
                    onChange={(e) => setIncludeWaypoints(e.target.checked)}
                    className="accent-trail-accent w-4 h-4"
                  />
                  <span className="text-xs font-medium text-topo-ink">
                    Include &lt;wpt&gt; stops ({waypoints.length})
                  </span>
                </label>
              </div>
            )}
          </div>

          {!isGpxMode && (
            <label className="flex items-center gap-2.5 px-3 py-2 border border-topo-border rounded-md bg-topo-canvas cursor-pointer">
              <input
                type="checkbox"
                checked={includeWaypoints}
                onChange={(e) => setIncludeWaypoints(e.target.checked)}
                className="accent-trail-accent w-4 h-4"
              />
              <span className="text-xs font-medium text-topo-ink">
                Include named &lt;wpt&gt; stops ({waypoints.length})
              </span>
            </label>
          )}

          {summary && (
            <div className="py-2.5 px-3 bg-topo-canvas border border-topo-border rounded-md text-xs font-mono tabular-nums space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-topo-ink">
                <span className="font-semibold">
                  {formatDistance(summary.distanceMeters, unitSystem)}
                </span>
                <span className="text-topo-muted">·</span>
                <span>
                  +{formatElevation(summary.elevationGainMeters, unitSystem)}{' '}
                  gain
                </span>
                <span className="text-topo-muted">·</span>
                <span>Max {summary.maxGradePercent.toFixed(1)}%</span>
                <span className="text-topo-muted">·</span>
                <span className="text-topo-muted">
                  {trackPoints.length} &lt;trkpt&gt;
                </span>
              </div>
              {elevationSmoothing !== 'raw' && (
                <div className="text-[11px] text-topo-muted">
                  Raw DEM comparison: Max grade{' '}
                  {summary.rawMaxGradePercent.toFixed(1)}% →{' '}
                  <span className="text-topo-ink font-medium">
                    {summary.maxGradePercent.toFixed(1)}%
                  </span>
                  {' · '}
                  Gain{' '}
                  {formatElevation(
                    summary.rawElevationGainMeters,
                    unitSystem
                  )}{' '}
                  →{' '}
                  <span className="text-topo-ink font-medium">
                    {formatElevation(summary.elevationGainMeters, unitSystem)}
                  </span>
                </div>
              )}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-medium text-topo-ink">
                GPX 1.1 XML Preview
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 text-xs text-topo-muted hover:text-topo-ink transition-colors"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    Copied XML
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy XML
                  </>
                )}
              </button>
            </div>
            <pre className="p-3 bg-topo-canvas border border-topo-border rounded-md text-[11px] font-mono text-topo-muted overflow-x-auto max-h-36 leading-relaxed">
              {previewLines}
              {'\n  ...'}
            </pre>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-topo-canvas border-t border-topo-border flex items-center justify-end gap-3 shrink-0 pb-[calc(0.875rem+env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-topo-muted hover:text-topo-ink transition-colors whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={trackPoints.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-trail-accent hover:bg-trail-accent-hover disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Download .GPX
          </button>
        </div>
      </div>
    </div>
  );
}
