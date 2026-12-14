import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import type {
  ClimbSegment,
  ElevationSmoothing,
  ElevationTrackPoint,
  RouteSummary,
  UnitSystem,
} from '../types/route';
import { ElevationProfileChart } from './ElevationProfileChart';

interface MobileElevationSheetProps {
  isOpen: boolean;
  onClose: () => void;
  routeName: string;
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
}

// Mobile Slide-Up Interactive Elevation Overlay Sheet
export function MobileElevationSheet({
  isOpen,
  onClose,
  routeName,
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
}: MobileElevationSheetProps) {
  const [sheetDragY, setSheetDragY] = useState(0);
  const [isDraggingSheet, setIsDraggingSheet] = useState(false);
  const sheetDragStartYRef = useRef<number | null>(null);
  const sheetDragStartTimeRef = useRef<number>(0);

  useEffect(() => {
    if (!isOpen) {
      setSheetDragY(0);
      setIsDraggingSheet(false);
      sheetDragStartYRef.current = null;
      return;
    }

    const htmlStyle = document.documentElement.style;
    const bodyStyle = document.body.style;
    const prevHtmlOverscroll = htmlStyle.overscrollBehaviorY;
    const prevBodyOverscroll = bodyStyle.overscrollBehaviorY;
    const prevBodyOverflow = bodyStyle.overflow;

    htmlStyle.overscrollBehaviorY = 'contain';
    bodyStyle.overscrollBehaviorY = 'contain';
    bodyStyle.overflow = 'hidden';

    return () => {
      htmlStyle.overscrollBehaviorY = prevHtmlOverscroll;
      bodyStyle.overscrollBehaviorY = prevBodyOverscroll;
      bodyStyle.overflow = prevBodyOverflow;
    };
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end overscroll-y-contain"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-elevation-sheet-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 bg-black/55 backdrop-blur-[1px] touch-none"
            onClick={onClose}
          />
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: sheetDragY }}
            exit={{ y: '100%' }}
            transition={
              isDraggingSheet
                ? { duration: 0 }
                : { type: 'spring', stiffness: 360, damping: 34, mass: 0.85 }
            }
            className="relative z-10 w-full h-[76dvh] max-h-[86dvh] bg-topo-surface border-t border-topo-border rounded-t-2xl rounded-b-none shadow-2xl flex flex-col pb-[env(safe-area-inset-bottom)] overscroll-y-contain"
          >
            {/* Interactive Grab Handle & Sheet Header */}
            <div
              className="touch-none select-none cursor-grab active:cursor-grabbing shrink-0"
              onPointerDown={(e) => {
                sheetDragStartYRef.current = e.clientY;
                sheetDragStartTimeRef.current = Date.now();
                setIsDraggingSheet(true);
                if (e.currentTarget.setPointerCapture) {
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore unsupported capture
                  }
                }
              }}
              onPointerMove={(e) => {
                if (sheetDragStartYRef.current === null) return;
                const delta = Math.max(
                  0,
                  e.clientY - sheetDragStartYRef.current
                );
                setSheetDragY(delta);
              }}
              onPointerUp={() => {
                if (sheetDragStartYRef.current === null) return;
                const elapsed = Date.now() - sheetDragStartTimeRef.current;
                const shouldClose =
                  sheetDragY > 95 || (sheetDragY > 36 && elapsed < 260);
                sheetDragStartYRef.current = null;
                setIsDraggingSheet(false);
                if (shouldClose) {
                  setSheetDragY(0);
                  onClose();
                } else {
                  setSheetDragY(0);
                }
              }}
              onPointerCancel={() => {
                sheetDragStartYRef.current = null;
                setIsDraggingSheet(false);
                setSheetDragY(0);
              }}
            >
              <div className="pt-3 pb-1.5 flex justify-center">
                <div className="w-12 h-1.5 bg-topo-muted/45 rounded-full" />
              </div>
              <div className="px-4 pb-2.5 border-b border-topo-border flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2
                    id="mobile-elevation-sheet-title"
                    className="font-display text-sm font-bold text-topo-ink"
                  >
                    Elevation Profile
                  </h2>
                  <p className="text-[11px] text-topo-muted truncate">
                    {routeName} · Tap graph or slide sideways to inspect
                  </p>
                </div>
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={onClose}
                  className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-md text-topo-muted hover:text-topo-ink hover:bg-topo-canvas transition-colors"
                  aria-label="Close elevation profile"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <ElevationProfileChart
                variant="sheet"
                trackPoints={trackPoints}
                summary={summary}
                climbs={climbs}
                unitSystem={unitSystem}
                elevationSmoothing={elevationSmoothing}
                isLoading={isLoading}
                loadingStage={loadingStage}
                selectedClimbIndex={selectedClimbIndex}
                hoveredIndex={hoveredIndex}
                onHoverPoint={onHoverPoint}
              />
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
