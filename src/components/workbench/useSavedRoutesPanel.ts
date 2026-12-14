import { useState } from 'react';
import type { SavedRoute } from '../../types/route';
import { localDateString } from '../../utils/workspace';

export type SavedFilter = 'all' | 'planned' | 'completed';

export function useSavedRoutesPanel({
  onAnalyzeSavedRoute,
}: {
  onAnalyzeSavedRoute: (saved: SavedRoute) => Promise<string | null>;
}) {
  const [savedFilter, setSavedFilter] = useState<SavedFilter>('all');
  const [expandedRouteKey, setExpandedRouteKey] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState('');
  const [completedAtDraft, setCompletedAtDraft] = useState('');
  const [aiErrorsByKey, setAiErrorsByKey] = useState<Record<string, string>>(
    {}
  );

  const openOrToggleRouteDetails = (route: SavedRoute) => {
    const key = route.driveFileId || route.id;
    if (expandedRouteKey === key) {
      setExpandedRouteKey(null);
      return;
    }
    setExpandedRouteKey(key);
    setNotesDraft(route.completionNotes ?? '');
    setCompletedAtDraft(route.completedAt?.slice(0, 10) || localDateString());
  };

  const analyzeRoute = (route: SavedRoute) => {
    const routeKey = route.driveFileId || route.id;
    setAiErrorsByKey((prev) => {
      const copy = { ...prev };
      delete copy[routeKey];
      return copy;
    });
    void onAnalyzeSavedRoute(route).then((errMsg) => {
      if (errMsg) {
        setAiErrorsByKey((prev) => ({
          ...prev,
          [routeKey]: errMsg,
        }));
      }
    });
  };

  return {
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
  };
}
