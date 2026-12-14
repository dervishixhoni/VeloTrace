import { useCallback, useRef, useState } from 'react';
import type {
  LatLngPoint,
  ParsedGpxImport,
  RouteConfig,
  SavedRoute,
  SupportedTravelMode,
  Waypoint,
} from '../types/route';
import type { DecodedShareRoute } from '../utils/shareLink';
import { DEFAULT_CONFIG, makeId } from '../utils/workspace';

export function useRouteEditor(showToast: (msg: string) => void) {
  const [routeName, setRouteName] = useState('Untitled Cycling Route');
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [importedGpx, setImportedGpx] = useState<ParsedGpxImport | null>(null);
  const [config, setConfig] = useState<RouteConfig>(DEFAULT_CONFIG);
  const [selectedClimbIndex, setSelectedClimbIndex] = useState<number | null>(
    null
  );
  const [hoveredPointIndex, setHoveredPointIndex] = useState<number | null>(
    null
  );
  const [autoFitNonce, setAutoFitNonce] = useState(1);

  const waypointsLenRef = useRef(0);
  waypointsLenRef.current = waypoints.length;

  const handleAddWaypoint = useCallback((wp: Omit<Waypoint, 'id'>) => {
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setWaypoints((prev) => [...prev, { ...wp, id: makeId('wp') }]);
  }, []);

  const handleMapClick = useCallback(
    (coords: LatLngPoint) => {
      if (importedGpx) return;
      setSelectedClimbIndex(null);
      setWaypoints((prev) => [
        ...prev,
        {
          id: makeId('wp'),
          label: `Pin ${prev.length + 1}`,
          lat: coords.lat,
          lng: coords.lng,
          source: 'map-click',
          segmentMode: 'routed',
        },
      ]);
    },
    [importedGpx]
  );

  const handleMapDirectTrail = useCallback(
    (coords: LatLngPoint) => {
      if (importedGpx) return;
      setSelectedClimbIndex(null);
      setWaypoints((prev) => {
        const isFirst = prev.length === 0;
        const nextWp: Waypoint = {
          id: makeId('wp'),
          label: isFirst ? 'Pin 1' : `Direct ${prev.length + 1}`,
          lat: coords.lat,
          lng: coords.lng,
          source: 'map-click',
          segmentMode: isFirst ? 'routed' : 'direct',
        };
        return [...prev, nextWp];
      });
      const isFirstPin = waypointsLenRef.current === 0;
      waypointsLenRef.current += 1;
      showToast(
        isFirstPin
          ? 'Dropped start pin.'
          : 'Dropped Direct Trail straight-line stop.'
      );
    },
    [importedGpx, showToast]
  );

  const handleMarkerDragEnd = useCallback(
    (id: string, coords: LatLngPoint) => {
      if (importedGpx) return;
      setSelectedClimbIndex(null);
      setWaypoints((prev) =>
        prev.map((wp) =>
          wp.id === id ? { ...wp, lat: coords.lat, lng: coords.lng } : wp
        )
      );
    },
    [importedGpx]
  );

  const handleRemoveWaypoint = useCallback((id: string) => {
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setWaypoints((prev) => {
      const filtered = prev.filter((wp) => wp.id !== id);
      if (filtered.length > 0 && filtered[0].segmentMode === 'direct') {
        filtered[0] = { ...filtered[0], segmentMode: 'routed' };
      }
      return filtered;
    });
  }, []);

  const handleReorderWaypoint = useCallback((from: number, to: number) => {
    if (from === to) return;
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setWaypoints((prev) => {
      if (to < 0 || to >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(from, 1);
      copy.splice(to, 0, item);
      if (copy.length > 0 && copy[0].segmentMode === 'direct') {
        copy[0] = { ...copy[0], segmentMode: 'routed' };
      }
      return copy;
    });
  }, []);

  const handleReverseWaypoints = useCallback(() => {
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setWaypoints((prev) => {
      if (prev.length < 2) return prev;
      const edgeModes = prev
        .slice(1)
        .map((w) => w.segmentMode ?? 'routed')
        .reverse();
      return [...prev].reverse().map((wp, idx) => ({
        ...wp,
        segmentMode: idx === 0 ? 'routed' : edgeModes[idx - 1],
      }));
    });
  }, []);

  const handleClearWaypoints = useCallback(() => {
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setHoveredPointIndex(null);
    setWaypoints([]);
    setRouteName('Untitled Cycling Route');
  }, []);

  const handleImportWaypoints = useCallback(
    (
      name: string,
      wps: Array<{ label: string; lat: number; lng: number }>,
      mode?: SupportedTravelMode
    ) => {
      setImportedGpx(null);
      setSelectedClimbIndex(null);
      setHoveredPointIndex(null);
      setRouteName(name);
      setWaypoints(
        wps.map((w) => ({
          id: makeId('wp'),
          label: w.label,
          lat: w.lat,
          lng: w.lng,
          source: 'url-import',
          segmentMode: 'routed',
        }))
      );
      if (mode) {
        setConfig((prev) => ({
          ...prev,
          travelMode: mode === 'DRIVING' ? 'DRIVING' : 'WALKING',
          loopToStart: false,
        }));
      }
      setAutoFitNonce((n) => n + 1);
    },
    []
  );

  const handleImportGpxFile = useCallback(
    (parsed: ParsedGpxImport) => {
      setSelectedClimbIndex(null);
      setHoveredPointIndex(null);
      setRouteName(parsed.name);
      setWaypoints(parsed.waypoints);
      setImportedGpx(parsed);
      setAutoFitNonce((n) => n + 1);
      showToast(`Loaded GPX "${parsed.name}" (${parsed.rawPoints.length} pts)`);
    },
    [showToast]
  );

  const handleConfigChange = useCallback((patch: Partial<RouteConfig>) => {
    setSelectedClimbIndex(null);
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const loadSavedRoute = useCallback((saved: SavedRoute) => {
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setHoveredPointIndex(null);
    setRouteName(saved.name);
    setWaypoints(saved.waypoints);
    const normalizedMode: SupportedTravelMode =
      (saved.config as { travelMode?: string }).travelMode === 'DRIVING'
        ? 'DRIVING'
        : 'WALKING';
    setConfig({
      ...DEFAULT_CONFIG,
      ...saved.config,
      travelMode: normalizedMode,
    });
    setAutoFitNonce((n) => n + 1);
  }, []);

  const loadSharedRoute = useCallback((decoded: DecodedShareRoute) => {
    setImportedGpx(null);
    setSelectedClimbIndex(null);
    setHoveredPointIndex(null);
    setRouteName(decoded.routeName);
    setWaypoints(decoded.waypoints);
    setConfig((prev) => ({
      ...prev,
      travelMode: decoded.travelMode,
      loopToStart: decoded.loopToStart,
    }));
    setAutoFitNonce((n) => n + 1);
  }, []);

  return {
    routeName,
    setRouteName,
    waypoints,
    importedGpx,
    config,
    selectedClimbIndex,
    setSelectedClimbIndex,
    hoveredPointIndex,
    setHoveredPointIndex,
    autoFitNonce,
    handleAddWaypoint,
    handleMapClick,
    handleMapDirectTrail,
    handleMarkerDragEnd,
    handleRemoveWaypoint,
    handleReorderWaypoint,
    handleReverseWaypoints,
    handleClearWaypoints,
    handleImportWaypoints,
    handleImportGpxFile,
    handleConfigChange,
    loadSavedRoute,
    loadSharedRoute,
  };
}
