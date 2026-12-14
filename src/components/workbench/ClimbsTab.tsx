import { Mountain } from 'lucide-react';
import type { ClimbSegment, UnitSystem } from '../../types/route';
import {
  formatDistance,
  formatElevation,
  getGradeColor,
} from '../../utils/geo';

interface ClimbsTabProps {
  climbs: ClimbSegment[];
  waypointCount: number;
  unitSystem: UnitSystem;
  selectedClimbIndex: number | null;
  onSelectClimb: (index: number | null) => void;
}

export function ClimbsTab({
  climbs,
  waypointCount,
  unitSystem,
  selectedClimbIndex,
  onSelectClimb,
}: ClimbsTabProps) {
  return (
    <div className="space-y-3">
      <div>
        <h2 className="hidden lg:block font-display text-sm font-bold text-topo-ink">
          Detected Climb Segments
        </h2>
        <p className="text-xs text-topo-muted lg:mt-0.5">
          Sustained ascents identified along your route. Select a climb to zoom
          and highlight it on the profile.
        </p>
      </div>

      {climbs.length === 0 ? (
        <div className="p-4 border border-dashed border-topo-border rounded-md bg-topo-canvas/60 text-xs text-topo-muted leading-relaxed">
          {waypointCount < 2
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
                onClick={() => onSelectClimb(isSelected ? null : climb.index)}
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
                  <span>{formatDistance(climb.lengthMeters, unitSystem)}</span>
                  <span>·</span>
                  <span>
                    +{formatElevation(climb.elevationGainMeters, unitSystem)}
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
  );
}
