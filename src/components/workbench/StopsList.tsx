import { useRef, useState } from 'react';
import { GripVertical, Trash2 } from 'lucide-react';
import type { SegmentMode, Waypoint } from '../../types/route';

interface StopsListProps {
  waypoints: Waypoint[];
  onRemoveWaypoint: (id: string) => void;
  onReorderWaypoint: (from: number, to: number) => void;
}

export function StopsList({
  waypoints,
  onRemoveWaypoint,
  onReorderWaypoint,
}: StopsListProps) {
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

  return waypoints.length === 0 ? (
    <div className="p-4 border border-dashed border-topo-border rounded-md bg-topo-canvas/60 text-xs text-topo-muted space-y-2">
      <p className="leading-relaxed">
        Click or tap on the map to place routed stops, right-click (or hold on
        mobile) to connect an unmapped trail directly, or import a Google Maps
        link or GPX file.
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
        const isFinish = idx === waypoints.length - 1 && waypoints.length > 1;
        const segMode: SegmentMode =
          idx > 0 && wp.segmentMode === 'direct' ? 'direct' : 'routed';
        const code = isStart ? 'S' : isFinish ? 'F' : String(idx + 1);
        const offset = stopDragOffset(idx);
        const isDragged = stopDrag?.from === idx;
        return (
          <li
            key={wp.id}
            style={
              offset ? { transform: `translateY(${offset}px)` } : undefined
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
              onPointerDown={(e) => handleStopGripPointerDown(e, idx)}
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
  );
}
