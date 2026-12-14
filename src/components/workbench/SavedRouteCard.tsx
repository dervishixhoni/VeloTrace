import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  Circle,
  MapPin,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { SavedRoute, UnitSystem } from '../../types/route';
import { formatDistance, formatElevation } from '../../utils/geo';
import { localDateString } from '../../utils/workspace';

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

interface SavedRouteCardProps {
  route: SavedRoute;
  unitSystem: UnitSystem;
  aiEnabled: boolean;
  isExpanded: boolean;
  isUpdatingThis: boolean;
  isAnalyzingThis: boolean;
  aiError: string | undefined;
  notesDraft: string;
  onNotesDraftChange: (value: string) => void;
  completedAtDraft: string;
  onCompletedAtDraftChange: (value: string) => void;
  onToggleDetails: (route: SavedRoute) => void;
  onAnalyze: (route: SavedRoute) => void;
  onToggleRouteCompleted: (saved: SavedRoute) => Promise<void> | void;
  onSaveRouteCompletionDetails: (
    saved: SavedRoute,
    patch: {
      completed: boolean;
      completedAt?: string;
      completionNotes: string;
    }
  ) => Promise<void> | void;
  onLoadSavedRoute: (saved: SavedRoute) => void;
  onRequestDeleteDriveRoute: (saved: SavedRoute) => void;
}

export function SavedRouteCard({
  route,
  unitSystem,
  aiEnabled,
  isExpanded,
  isUpdatingThis,
  isAnalyzingThis,
  aiError,
  notesDraft,
  onNotesDraftChange,
  completedAtDraft,
  onCompletedAtDraftChange,
  onToggleDetails,
  onAnalyze,
  onToggleRouteCompleted,
  onSaveRouteCompletionDetails,
  onLoadSavedRoute,
  onRequestDeleteDriveRoute,
}: SavedRouteCardProps) {
  const savedNotes = route.completionNotes ?? '';
  const savedDate = route.completedAt?.slice(0, 10) || localDateString();
  const notesDirty =
    isExpanded &&
    (notesDraft !== savedNotes ||
      (Boolean(route.completed) && completedAtDraft !== savedDate));

  return (
    <div>
      <div className="p-3 flex items-start justify-between gap-2 hover:bg-topo-canvas/50 transition-colors">
        <button
          type="button"
          disabled={isUpdatingThis}
          onClick={() => void onToggleRouteCompleted(route)}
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
            <span className="truncate">{route.name}</span>
          </p>
          <div className="mt-1 flex flex-col gap-0.5 text-[11px] font-mono tabular-nums text-topo-muted">
            <p>
              {formatDistance(route.summary.distanceMeters, unitSystem)} · +
              {formatElevation(route.summary.elevationGainMeters, unitSystem)} ·{' '}
              {route.waypoints.length} stops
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
                <Sparkles aria-hidden="true" className="w-3 h-3 shrink-0" />
                {route.aiAnalysis.difficulty}
              </p>
            )}
          </div>
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onToggleDetails(route)}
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
            onClick={() => onRequestDeleteDriveRoute(route)}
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
                    onClick={() => void onToggleRouteCompleted(route)}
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
                    {route.completed ? 'Completed' : 'Mark as completed'}
                  </button>

                  {route.completed && (
                    <label className="flex items-center gap-1.5 text-[11px] text-topo-muted">
                      <span>Date</span>
                      <input
                        type="date"
                        value={completedAtDraft}
                        onChange={(e) =>
                          onCompletedAtDraftChange(e.target.value)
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
                    onChange={(e) => onNotesDraftChange(e.target.value)}
                    placeholder="Road surface, climb pacing, gearing, water stops, weather..."
                    className="w-full px-2.5 py-2 text-xs bg-topo-surface border border-topo-border rounded-md text-topo-ink placeholder:text-topo-muted/70 focus:outline-none focus:border-trail-accent resize-y"
                  />
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={isUpdatingThis || !notesDirty}
                    onClick={() =>
                      void onSaveRouteCompletionDetails(route, {
                        completed: Boolean(route.completed),
                        completedAt: route.completed
                          ? completedAtDraft
                          : route.completedAt,
                        completionNotes: notesDraft.trim(),
                      })
                    }
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-trail-accent hover:bg-trail-accent-hover disabled:opacity-45 rounded-md transition-colors whitespace-nowrap"
                  >
                    {isUpdatingThis ? 'Saving...' : 'Save Notes'}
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
                      disabled={isAnalyzingThis || isUpdatingThis}
                      onClick={() => onAnalyze(route)}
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

                  {isAnalyzingThis && !route.aiAnalysis && (
                    <p className="text-[11px] text-topo-muted">
                      Reviewing distance, elevation gain, and gradient
                      profile...
                    </p>
                  )}

                  {route.aiAnalysis && (
                    <div className="space-y-2 text-xs leading-relaxed">
                      <p className="text-[11px] font-mono tabular-nums text-topo-muted">
                        <span
                          className={`font-semibold ${difficultyToneClass(
                            route.aiAnalysis.difficulty
                          )}`}
                          title="AI difficulty rating"
                        >
                          <Sparkles
                            aria-hidden="true"
                            className="inline-block w-3 h-3 mr-1 align-[-0.125em]"
                          />
                          {route.aiAnalysis.difficulty}
                        </span>
                        {' · Analyzed '}
                        {formatShortDate(route.aiAnalysis.analyzedAt)}
                      </p>
                      <p className="text-topo-ink">
                        {route.aiAnalysis.summary}
                      </p>
                      {route.aiAnalysis.terrainNotes && (
                        <p className="text-topo-muted">
                          {route.aiAnalysis.terrainNotes}
                        </p>
                      )}
                      {route.aiAnalysis.pacingTips.length > 0 && (
                        <ul className="list-disc pl-4 space-y-1 text-topo-muted text-[11px]">
                          {route.aiAnalysis.pacingTips.map((tip, tipIdx) => (
                            <li key={tipIdx}>{tip}</li>
                          ))}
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
}
