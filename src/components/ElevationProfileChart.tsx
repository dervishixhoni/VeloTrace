import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  ClimbSegment,
  ElevationSmoothing,
  ElevationTrackPoint,
  RouteSummary,
  UnitSystem,
} from '../types/route';
import {
  formatDistance,
  formatDuration,
  formatElevation,
  getGradeColor,
} from '../utils/geo';

interface ElevationProfileChartProps {
  trackPoints: ElevationTrackPoint[];
  summary: RouteSummary | null;
  climbs: ClimbSegment[];
  unitSystem: UnitSystem;
  elevationSmoothing: ElevationSmoothing;
  isLoading: boolean;
  loadingStage: 'routing' | 'elevation' | null;
  selectedClimbIndex: number | null;
  hoveredIndex: number | null;
  onHoverPoint: (index: number | null) => void;
  variant?: 'docked' | 'sheet';
}

const Y_AXIS_WIDTH = 54;
const MOBILE_SCROLL_POINT_THRESHOLD = 65;
const MOBILE_PX_PER_POINT = 6;

export function ElevationProfileChart({
  trackPoints,
  summary,
  climbs,
  unitSystem,
  elevationSmoothing,
  isLoading,
  loadingStage,
  selectedClimbIndex,
  hoveredIndex,
  onHoverPoint,
  variant = 'docked',
}: ElevationProfileChartProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 920, height: 174 });

  useEffect(() => {
    const el = scrollAreaRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const width = Math.max(220, Math.round(rect.width));
      const height = Math.max(120, Math.round(rect.height));
      setViewportSize((prev) =>
        prev.width === width && prev.height === height
          ? prev
          : { width, height }
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const isScrollable =
    variant === 'sheet' &&
    trackPoints.length > MOBILE_SCROLL_POINT_THRESHOLD &&
    trackPoints.length * MOBILE_PX_PER_POINT > viewportSize.width;

  const chartWidth = isScrollable
    ? Math.max(
        viewportSize.width,
        Math.round(trackPoints.length * MOBILE_PX_PER_POINT)
      )
    : viewportSize.width;
  const chartHeight = isScrollable
    ? Math.max(110, viewportSize.height - 14)
    : viewportSize.height;

  const padLeft = 10;
  const padRight = 22;
  const padTop = 14;
  const padBottom = 24;

  const plotWidth = Math.max(100, chartWidth - padLeft - padRight);
  const plotHeight = Math.max(60, chartHeight - padTop - padBottom);

  const chartModel = useMemo(() => {
    if (trackPoints.length < 2) return null;

    const totalDist =
      trackPoints[trackPoints.length - 1].cumulativeDistanceMeters || 1;
    let minEle = trackPoints[0].eleMeters;
    let maxEle = trackPoints[0].eleMeters;
    for (const pt of trackPoints) {
      if (pt.eleMeters < minEle) minEle = pt.eleMeters;
      if (pt.eleMeters > maxEle) maxEle = pt.eleMeters;
      if (elevationSmoothing !== 'raw') {
        if (pt.rawEleMeters < minEle) minEle = pt.rawEleMeters;
        if (pt.rawEleMeters > maxEle) maxEle = pt.rawEleMeters;
      }
    }

    const eleSpan = Math.max(20, maxEle - minEle);
    const paddedMin = minEle - eleSpan * 0.08;
    const paddedMax = maxEle + eleSpan * 0.12;
    const paddedSpan = paddedMax - paddedMin || 1;

    const coords = trackPoints.map((pt) => {
      const x = padLeft + (pt.cumulativeDistanceMeters / totalDist) * plotWidth;
      const y =
        padTop +
        plotHeight -
        ((pt.eleMeters - paddedMin) / paddedSpan) * plotHeight;
      const rawY =
        padTop +
        plotHeight -
        ((pt.rawEleMeters - paddedMin) / paddedSpan) * plotHeight;
      return { x, y, rawY, pt };
    });

    const linePath = coords
      .map(
        (c, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`
      )
      .join(' ');

    const rawLinePath = coords
      .map(
        (c, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.rawY.toFixed(1)}`
      )
      .join(' ');

    const segments: Array<{ path: string; color: string }> = [];
    if (coords.length > 1) {
      let currentBandColor = getGradeColor(coords[1].pt.gradePercent);
      let segmentPts: Array<{ x: number; y: number }> = [coords[0]];

      for (let i = 1; i < coords.length; i += 1) {
        const bandColor = getGradeColor(coords[i].pt.gradePercent);
        if (bandColor !== currentBandColor && segmentPts.length >= 2) {
          const first = segmentPts[0];
          const last = segmentPts[segmentPts.length - 1];
          const poly = [
            `M ${first.x.toFixed(1)} ${(padTop + plotHeight).toFixed(1)}`,
            ...segmentPts.map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`),
            `L ${last.x.toFixed(1)} ${(padTop + plotHeight).toFixed(1)}`,
            'Z',
          ].join(' ');
          segments.push({ path: poly, color: currentBandColor });
          currentBandColor = bandColor;
          segmentPts = [coords[i - 1], coords[i]];
        } else {
          segmentPts.push(coords[i]);
        }
      }
      if (segmentPts.length >= 2) {
        const first = segmentPts[0];
        const last = segmentPts[segmentPts.length - 1];
        const poly = [
          `M ${first.x.toFixed(1)} ${(padTop + plotHeight).toFixed(1)}`,
          ...segmentPts.map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`),
          `L ${last.x.toFixed(1)} ${(padTop + plotHeight).toFixed(1)}`,
          'Z',
        ].join(' ');
        segments.push({ path: poly, color: currentBandColor });
      }
    }

    const yTickRatios = variant === 'sheet' ? [0, 0.33, 0.67, 1] : [0, 0.5, 1];
    const yTicks = yTickRatios.map((ratio) => {
      const ele = paddedMin + ratio * paddedSpan;
      const y = padTop + plotHeight - ratio * plotHeight;
      return { ele, y };
    });

    const tickCount = isScrollable
      ? Math.max(5, Math.min(28, Math.round(plotWidth / 95)))
      : chartWidth >= 1100
        ? 6
        : 4;
    const xTicks = Array.from({ length: tickCount + 1 }, (_, i) => {
      const ratio = i / tickCount;
      const dist = ratio * totalDist;
      const x = padLeft + ratio * plotWidth;
      return { dist, x };
    });

    return {
      totalDist,
      coords,
      linePath,
      rawLinePath,
      segments,
      yTicks,
      xTicks,
    };
  }, [
    trackPoints,
    plotWidth,
    plotHeight,
    chartWidth,
    elevationSmoothing,
    isScrollable,
    variant,
  ]);

  const updatePointFromClientX = (clientX: number) => {
    if (!svgRef.current || !chartModel) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * chartWidth;
    const clampedRatio = Math.max(0, Math.min(1, (relX - padLeft) / plotWidth));
    const targetDist = clampedRatio * chartModel.totalDist;

    let closestIdx = 0;
    let closestDelta = Infinity;
    for (let i = 0; i < trackPoints.length; i += 1) {
      const d = Math.abs(trackPoints[i].cumulativeDistanceMeters - targetDist);
      if (d < closestDelta) {
        closestDelta = d;
        closestIdx = i;
      }
    }
    onHoverPoint(closestIdx);
  };

  const activePoint =
    hoveredIndex !== null && chartModel?.coords[hoveredIndex]
      ? chartModel.coords[hoveredIndex]
      : null;

  const selectedClimb =
    selectedClimbIndex !== null
      ? (climbs.find((c) => c.index === selectedClimbIndex) ?? null)
      : null;

  const showRawDiff =
    summary &&
    elevationSmoothing !== 'raw' &&
    summary.rawMaxGradePercent - summary.maxGradePercent >= 1.0;

  return (
    <section
      aria-label="Route elevation profile"
      className={
        variant === 'sheet'
          ? 'flex-1 min-h-0 bg-topo-surface flex flex-col select-none'
          : 'h-[224px] shrink-0 bg-topo-surface border-t border-topo-border flex flex-col select-none'
      }
    >
      {/* Top metric summary strip */}
      <div className="px-4 py-2 border-b border-topo-border/80 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
        {summary && trackPoints.length > 0 ? (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-topo-ink font-mono tabular-nums">
            <span className="font-semibold">
              {formatDistance(summary.distanceMeters, unitSystem)}
            </span>
            <span className="text-topo-muted" aria-hidden="true">
              ·
            </span>
            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
              +{formatElevation(summary.elevationGainMeters, unitSystem)} climb
            </span>
            <span className="text-topo-muted" aria-hidden="true">
              ·
            </span>
            <span className="text-topo-muted">
              -{formatElevation(summary.elevationLossMeters, unitSystem)}{' '}
              descent
            </span>
            <span className="text-topo-muted" aria-hidden="true">
              ·
            </span>
            <span>
              Max {summary.maxGradePercent.toFixed(1)}%
              {showRawDiff && (
                <span className="text-topo-muted font-normal">
                  {' '}
                  (raw {summary.rawMaxGradePercent.toFixed(1)}%)
                </span>
              )}
            </span>
            <span className="text-topo-muted" aria-hidden="true">
              ·
            </span>
            <span className="text-topo-muted">
              {formatElevation(summary.minElevationMeters, unitSystem)} –{' '}
              {formatElevation(summary.maxElevationMeters, unitSystem)}
            </span>
            {summary.durationMillis > 0 && (
              <>
                <span className="text-topo-muted" aria-hidden="true">
                  ·
                </span>
                <span className="text-topo-muted">
                  Est. {formatDuration(summary.durationMillis)}
                </span>
              </>
            )}
          </div>
        ) : (
          <div className="text-topo-muted">
            {isLoading
              ? loadingStage === 'elevation'
                ? 'Sampling elevation along route geometry...'
                : 'Computing route geometry...'
              : 'Add at least 2 waypoints, paste a Google Maps link, or upload a GPX file.'}
          </div>
        )}

        {/* Grade legend or active cursor readout */}
        <div className="flex items-center gap-3 font-mono tabular-nums text-[11px]">
          {activePoint ? (
            <div className="flex items-center gap-2 text-topo-ink font-medium">
              <span>
                {formatDistance(
                  activePoint.pt.cumulativeDistanceMeters,
                  unitSystem
                )}
              </span>
              <span className="text-topo-muted" aria-hidden="true">
                ·
              </span>
              <span>
                {formatElevation(activePoint.pt.eleMeters, unitSystem)}
              </span>
              <span className="text-topo-muted" aria-hidden="true">
                ·
              </span>
              <span
                style={{
                  color: getGradeColor(activePoint.pt.gradePercent),
                }}
              >
                {activePoint.pt.gradePercent >= 0 ? '+' : ''}
                {activePoint.pt.gradePercent.toFixed(1)}%
              </span>
            </div>
          ) : (
            <div className="hidden sm:flex items-center gap-3 text-topo-muted">
              <span className="flex items-center gap-1">
                <span className="inline-block w-2.5 h-1.5 rounded-xs bg-[#16A34A]" />
                &lt;4%
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-2.5 h-1.5 rounded-xs bg-[#D97706]" />
                4–8%
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-2.5 h-1.5 rounded-xs bg-[#EA580C]" />
                8–12%
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-2.5 h-1.5 rounded-xs bg-[#DC2626]" />
                12%+
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Chart body with pinned Y-axis and horizontally scrollable plot */}
      <div className="relative flex-1 min-h-0 px-2 py-1.5 flex">
        {isLoading && (
          <div className="absolute inset-0 z-10 bg-topo-surface/85 backdrop-blur-[1px] flex items-center justify-center">
            <div className="w-[94%] h-[78%] rounded bg-topo-canvas border border-topo-border animate-pulse flex items-center justify-center text-xs text-topo-muted font-medium">
              {loadingStage === 'elevation'
                ? 'Querying terrain elevation samples...'
                : 'Calculating route polyline...'}
            </div>
          </div>
        )}

        {chartModel && (
          <svg
            width={Y_AXIS_WIDTH}
            height={chartHeight}
            viewBox={`0 0 ${Y_AXIS_WIDTH} ${chartHeight}`}
            style={{ width: `${Y_AXIS_WIDTH}px`, height: `${chartHeight}px` }}
            className="shrink-0 block select-none"
            aria-hidden="true"
          >
            {chartModel.yTicks.map((tick, idx) => (
              <text
                key={idx}
                x={Y_AXIS_WIDTH - 6}
                y={tick.y + 4}
                textAnchor="end"
                fill="var(--color-topo-muted)"
                className="text-[11px] font-mono"
              >
                {formatElevation(tick.ele, unitSystem)}
              </text>
            ))}
          </svg>
        )}

        <div
          ref={scrollAreaRef}
          className={`flex-1 min-w-0 h-full ${
            isScrollable
              ? 'overflow-x-auto overflow-y-hidden topo-scroll-x overscroll-x-contain'
              : 'overflow-hidden'
          }`}
        >
          {chartModel ? (
            <svg
              ref={svgRef}
              width={chartWidth}
              height={chartHeight}
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              style={{ width: `${chartWidth}px`, height: `${chartHeight}px` }}
              className={`block cursor-crosshair overflow-visible ${
                isScrollable ? 'touch-pan-x' : 'touch-none'
              }`}
              onPointerDown={(e) => {
                pointerDownRef.current = { x: e.clientX, y: e.clientY };
                if (!isScrollable) {
                  if (e.currentTarget.setPointerCapture) {
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      // ignore unsupported pointer capture
                    }
                  }
                  updatePointFromClientX(e.clientX);
                }
              }}
              onPointerMove={(e) => {
                if (!isScrollable || e.pointerType === 'mouse') {
                  updatePointFromClientX(e.clientX);
                }
              }}
              onPointerUp={(e) => {
                if (isScrollable && pointerDownRef.current) {
                  const dx = e.clientX - pointerDownRef.current.x;
                  const dy = e.clientY - pointerDownRef.current.y;
                  if (Math.hypot(dx, dy) < 8) {
                    updatePointFromClientX(e.clientX);
                  }
                }
                pointerDownRef.current = null;
                if (variant === 'docked') {
                  onHoverPoint(null);
                }
              }}
              onPointerLeave={() => {
                if (variant === 'docked') {
                  onHoverPoint(null);
                }
              }}
            >
              {chartModel.yTicks.map((tick, idx) => (
                <line
                  key={idx}
                  x1={padLeft}
                  y1={tick.y}
                  x2={chartWidth - padRight}
                  y2={tick.y}
                  stroke="var(--color-topo-border)"
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
              ))}

              {selectedClimb &&
                chartModel.coords[selectedClimb.startIndex] &&
                chartModel.coords[selectedClimb.endIndex] && (
                  <rect
                    x={chartModel.coords[selectedClimb.startIndex].x}
                    y={padTop}
                    width={Math.max(
                      4,
                      chartModel.coords[selectedClimb.endIndex].x -
                        chartModel.coords[selectedClimb.startIndex].x
                    )}
                    height={plotHeight}
                    fill="#EA580C"
                    fillOpacity={0.14}
                  />
                )}

              {chartModel.segments.map((seg, idx) => (
                <path
                  key={idx}
                  d={seg.path}
                  fill={seg.color}
                  fillOpacity={0.25}
                />
              ))}

              {elevationSmoothing !== 'raw' && (
                <path
                  d={chartModel.rawLinePath}
                  fill="none"
                  stroke="var(--color-topo-muted)"
                  strokeWidth={1}
                  strokeDasharray="2 3"
                  strokeOpacity={0.55}
                />
              )}

              <path
                d={chartModel.linePath}
                fill="none"
                stroke="var(--color-topo-ink)"
                strokeWidth={1.75}
                strokeLinejoin="round"
              />

              {chartModel.xTicks.map((tick, idx) => (
                <text
                  key={idx}
                  x={tick.x}
                  y={padTop + plotHeight + 17}
                  textAnchor={
                    idx === 0
                      ? 'start'
                      : idx === chartModel.xTicks.length - 1
                        ? 'end'
                        : 'middle'
                  }
                  fill="var(--color-topo-muted)"
                  className="text-[11px] font-mono"
                >
                  {formatDistance(tick.dist, unitSystem)}
                </text>
              ))}

              {activePoint && (
                <g>
                  <line
                    x1={activePoint.x}
                    y1={padTop}
                    x2={activePoint.x}
                    y2={padTop + plotHeight}
                    stroke="var(--color-topo-ink)"
                    strokeWidth={1}
                    strokeDasharray="2 2"
                  />
                  <circle
                    cx={activePoint.x}
                    cy={activePoint.y}
                    r={4.5}
                    fill={getGradeColor(activePoint.pt.gradePercent)}
                    stroke="var(--color-topo-surface)"
                    strokeWidth={2}
                  />
                </g>
              )}
            </svg>
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-topo-muted text-center px-4">
              Elevation profile and grade bands will appear here once a route is
              loaded.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
