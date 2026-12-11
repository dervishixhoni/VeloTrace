import { useEffect, useRef } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  useMap,
} from '@vis.gl/react-google-maps';
import type {
  ClimbSegment,
  ElevationTrackPoint,
  LatLngPoint,
  SegmentMode,
  Waypoint,
} from '../types/route';
import { getGradeColor } from '../utils/geo';

interface RouteMapCanvasProps {
  waypoints: Waypoint[];
  trackPoints: ElevationTrackPoint[];
  viewport: google.maps.LatLngBounds | null;
  climbs: ClimbSegment[];
  selectedClimbIndex: number | null;
  hoveredIndex: number | null;
  mapType: 'terrain' | 'roadmap' | 'satellite';
  onMapClick: (coords: LatLngPoint) => void;
  onMapDirectTrail: (coords: LatLngPoint) => void;
  onMarkerDragEnd: (id: string, coords: LatLngPoint) => void;
  fitTrigger: number;
  autoFitNonce: number;
  userLocation: LatLngPoint | null;
  locateTrigger: number;
}

function MapDirectTrailGestureHelper({
  onMapDirectTrail,
  suppressNextClickUntilRef,
}: {
  onMapDirectTrail: (coords: LatLngPoint) => void;
  suppressNextClickUntilRef: { current: number };
}) {
  const map = useMap();
  const callbackRef = useRef(onMapDirectTrail);

  useEffect(() => {
    callbackRef.current = onMapDirectTrail;
  }, [onMapDirectTrail]);

  useEffect(() => {
    if (!map) return;

    // Lightweight OverlayView solely to project mobile touch coordinates to LatLng
    class TouchProjectionHelper extends google.maps.OverlayView {
      onAdd() {}
      draw() {}
      onRemove() {}
    }
    const overlay = new TouchProjectionHelper();
    overlay.setMap(map);

    const rightClickListener = map.addListener(
      'rightclick',
      (ev: google.maps.MapMouseEvent) => {
        if (ev.latLng) {
          suppressNextClickUntilRef.current = Date.now() + 300;
          callbackRef.current({
            lat: ev.latLng.lat(),
            lng: ev.latLng.lng(),
          });
        }
      }
    );

    const mapDiv = map.getDiv();
    let longPressTimer: number | null = null;
    let startX = 0;
    let startY = 0;

    const clearLongPress = () => {
      if (longPressTimer !== null) {
        window.clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const handleTouchStart = (e: TouchEvent) => {
      clearLongPress();
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      const rect = mapDiv.getBoundingClientRect();
      startX = touch.clientX - rect.left;
      startY = touch.clientY - rect.top;

      longPressTimer = window.setTimeout(() => {
        longPressTimer = null;
        const projection = overlay.getProjection();
        if (!projection) return;
        const latLng = projection.fromContainerPixelToLatLng(
          new google.maps.Point(startX, startY)
        );
        if (!latLng) return;

        suppressNextClickUntilRef.current = Date.now() + 500;
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          navigator.vibrate(18);
        }
        callbackRef.current({
          lat: latLng.lat(),
          lng: latLng.lng(),
        });
      }, 500);
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (longPressTimer === null) return;
      if (e.touches.length !== 1) {
        clearLongPress();
        return;
      }
      const touch = e.touches[0];
      const rect = mapDiv.getBoundingClientRect();
      const dx = touch.clientX - rect.left - startX;
      const dy = touch.clientY - rect.top - startY;
      if (Math.hypot(dx, dy) > 8) {
        clearLongPress();
      }
    };

    mapDiv.addEventListener('contextmenu', handleContextMenu);
    mapDiv.addEventListener('touchstart', handleTouchStart, { passive: true });
    mapDiv.addEventListener('touchmove', handleTouchMove, { passive: true });
    mapDiv.addEventListener('touchend', clearLongPress, { passive: true });
    mapDiv.addEventListener('touchcancel', clearLongPress, { passive: true });

    return () => {
      clearLongPress();
      rightClickListener.remove();
      overlay.setMap(null);
      mapDiv.removeEventListener('contextmenu', handleContextMenu);
      mapDiv.removeEventListener('touchstart', handleTouchStart);
      mapDiv.removeEventListener('touchmove', handleTouchMove);
      mapDiv.removeEventListener('touchend', clearLongPress);
      mapDiv.removeEventListener('touchcancel', clearLongPress);
    };
  }, [map, suppressNextClickUntilRef]);

  return null;
}

function RouteOverlaysController({
  trackPoints,
  viewport,
  climbs,
  selectedClimbIndex,
  fitTrigger,
  autoFitNonce,
}: {
  trackPoints: ElevationTrackPoint[];
  viewport: google.maps.LatLngBounds | null;
  climbs: ClimbSegment[];
  selectedClimbIndex: number | null;
  fitTrigger: number;
  autoFitNonce: number;
}) {
  const map = useMap();
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastFitTriggerRef = useRef(fitTrigger);
  const lastAutoFitNonceRef = useRef(0);
  const pendingAutoFitRef = useRef(true);
  const staleViewportRef = useRef<google.maps.LatLngBounds | null>(null);
  const lastSeenViewportRef = useRef<google.maps.LatLngBounds | null>(null);

  // Draw crisp cased gradient-colored polylines (solid for routed, dashed for Direct Trail)
  useEffect(() => {
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    if (!map || trackPoints.length < 2) return;

    const created: google.maps.Polyline[] = [];

    const emitSpan = (
      path: google.maps.LatLngLiteral[],
      color: string,
      mode: SegmentMode
    ) => {
      if (path.length < 2) return;
      if (mode === 'direct') {
        created.push(
          new google.maps.Polyline({
            path,
            strokeColor: '#FFFFFF',
            strokeOpacity: 0.35,
            strokeWeight: 6,
            zIndex: 12,
            map,
          }),
          new google.maps.Polyline({
            path,
            strokeOpacity: 0,
            zIndex: 22,
            map,
            icons: [
              {
                icon: {
                  path: 'M 0,-1 0,1',
                  strokeOpacity: 0.98,
                  scale: 3.3,
                  strokeColor: color,
                },
                offset: '0',
                repeat: '13px',
              },
            ],
          })
        );
      } else {
        created.push(
          new google.maps.Polyline({
            path,
            strokeColor: '#FFFFFF',
            strokeOpacity: 0.92,
            strokeWeight: 7.5,
            zIndex: 10,
            map,
          }),
          new google.maps.Polyline({
            path,
            strokeColor: color,
            strokeOpacity: 0.96,
            strokeWeight: 4.5,
            zIndex: 20,
            map,
          })
        );
      }
    };

    let currentColor = getGradeColor(trackPoints[1].gradePercent);
    let currentMode: SegmentMode = trackPoints[1].segmentMode ?? 'routed';
    let chunk: google.maps.LatLngLiteral[] = [
      { lat: trackPoints[0].lat, lng: trackPoints[0].lng },
    ];

    for (let i = 1; i < trackPoints.length; i += 1) {
      const nextColor = getGradeColor(trackPoints[i].gradePercent);
      const nextMode: SegmentMode = trackPoints[i].segmentMode ?? 'routed';
      const ptLiteral = { lat: trackPoints[i].lat, lng: trackPoints[i].lng };

      if (
        (nextColor !== currentColor || nextMode !== currentMode) &&
        chunk.length >= 2
      ) {
        emitSpan(chunk, currentColor, currentMode);
        currentColor = nextColor;
        currentMode = nextMode;
        chunk = [chunk[chunk.length - 1], ptLiteral];
      } else {
        chunk.push(ptLiteral);
      }
    }

    if (chunk.length >= 2) {
      emitSpan(chunk, currentColor, currentMode);
    }

    polylinesRef.current = created;

    return () => {
      created.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, [map, trackPoints]);

  // Fit map bounds ONLY on initial load, imported/saved route load, or explicit Fit Route button
  useEffect(() => {
    if (autoFitNonce !== lastAutoFitNonceRef.current) {
      lastAutoFitNonceRef.current = autoFitNonce;
      pendingAutoFitRef.current = true;
      staleViewportRef.current = lastSeenViewportRef.current;
    }

    if (map && viewport) {
      if (fitTrigger !== lastFitTriggerRef.current) {
        lastFitTriggerRef.current = fitTrigger;
        pendingAutoFitRef.current = false;
        staleViewportRef.current = null;
        map.fitBounds(viewport, { top: 44, right: 44, bottom: 44, left: 44 });
      } else if (
        pendingAutoFitRef.current &&
        viewport !== staleViewportRef.current
      ) {
        pendingAutoFitRef.current = false;
        staleViewportRef.current = null;
        map.fitBounds(viewport, { top: 44, right: 44, bottom: 44, left: 44 });
      }
    }

    lastSeenViewportRef.current = viewport;
  }, [map, viewport, fitTrigger, autoFitNonce]);

  // Focus map on a selected climb segment when clicked in Climbs tab
  useEffect(() => {
    if (!map || selectedClimbIndex === null || trackPoints.length < 2) return;
    const climb = climbs.find((c) => c.index === selectedClimbIndex);
    if (!climb) return;

    const bounds = new google.maps.LatLngBounds();
    for (
      let i = climb.startIndex;
      i <= Math.min(climb.endIndex, trackPoints.length - 1);
      i += 1
    ) {
      bounds.extend({ lat: trackPoints[i].lat, lng: trackPoints[i].lng });
    }
    map.fitBounds(bounds, { top: 64, right: 64, bottom: 64, left: 64 });
  }, [map, selectedClimbIndex, climbs, trackPoints]);

  return null;
}

function MapTypeSync({
  mapType,
  waypoints,
  userLocation,
  locateTrigger,
}: {
  mapType: 'terrain' | 'roadmap' | 'satellite';
  waypoints: Waypoint[];
  userLocation: LatLngPoint | null;
  locateTrigger: number;
}) {
  const map = useMap();
  const prevLenRef = useRef(waypoints.length);
  const lastLocateTriggerRef = useRef(0);

  useEffect(() => {
    if (!map) return;
    // Plain satellite imagery has no roads or labels; hybrid overlays them.
    map.setMapTypeId(mapType === 'satellite' ? 'hybrid' : mapType);
  }, [map, mapType]);

  useEffect(() => {
    if (!map) return;
    if (
      waypoints.length === 1 &&
      prevLenRef.current === 0 &&
      waypoints[0].source === 'search'
    ) {
      map.panTo({ lat: waypoints[0].lat, lng: waypoints[0].lng });
      if ((map.getZoom() ?? 10) < 11) {
        map.setZoom(12);
      }
    }
    prevLenRef.current = waypoints.length;
  }, [map, waypoints]);

  useEffect(() => {
    if (!map || !userLocation) return;
    if (locateTrigger !== lastLocateTriggerRef.current) {
      lastLocateTriggerRef.current = locateTrigger;
      map.setCenter(userLocation);
      if ((map.getZoom() ?? 2) < 12) {
        map.setZoom(13);
      }
    }
  }, [map, userLocation, locateTrigger]);

  return null;
}

export function RouteMapCanvas({
  waypoints,
  trackPoints,
  viewport,
  climbs,
  selectedClimbIndex,
  hoveredIndex,
  mapType,
  onMapClick,
  onMapDirectTrail,
  onMarkerDragEnd,
  fitTrigger,
  autoFitNonce,
  userLocation,
  locateTrigger,
}: RouteMapCanvasProps) {
  const suppressNextClickUntilRef = useRef(0);

  const hoveredPoint =
    hoveredIndex !== null && trackPoints[hoveredIndex]
      ? trackPoints[hoveredIndex]
      : null;

  return (
    <div className="w-full h-full relative">
      <GoogleMap
        mapId="d2e9318ec90df6f38a9796e6"
        defaultCenter={{ lat: 20, lng: 0 }}
        defaultZoom={2}
        gestureHandling="greedy"
        mapTypeControl={false}
        streetViewControl={false}
        fullscreenControl={false}
        style={{ width: '100%', height: '100%' }}
        onClick={(ev) => {
          if (Date.now() < suppressNextClickUntilRef.current) {
            return;
          }
          if (ev.detail?.latLng) {
            onMapClick({
              lat: ev.detail.latLng.lat,
              lng: ev.detail.latLng.lng,
            });
          }
        }}
      >
        <MapTypeSync
          mapType={mapType}
          waypoints={waypoints}
          userLocation={userLocation}
          locateTrigger={locateTrigger}
        />
        <MapDirectTrailGestureHelper
          onMapDirectTrail={onMapDirectTrail}
          suppressNextClickUntilRef={suppressNextClickUntilRef}
        />
        <RouteOverlaysController
          trackPoints={trackPoints}
          viewport={viewport}
          climbs={climbs}
          selectedClimbIndex={selectedClimbIndex}
          fitTrigger={fitTrigger}
          autoFitNonce={autoFitNonce}
        />

        {userLocation && (
          <AdvancedMarker
            position={userLocation}
            title="Your current location"
            zIndex={5}
          >
            <div className="w-5 h-5 rounded-full bg-blue-500/20 flex items-center justify-center pointer-events-none">
              <div className="w-3 h-3 rounded-full bg-blue-600 border-2 border-white shadow-sm" />
            </div>
          </AdvancedMarker>
        )}

        {waypoints.map((wp, idx) => {
          const isStart = idx === 0;
          const isFinish = idx === waypoints.length - 1 && waypoints.length > 1;
          const isDirect = idx > 0 && wp.segmentMode === 'direct';
          const badgeLabel = isStart
            ? 'S'
            : isFinish
              ? 'F'
              : String(idx + 1);

          return (
            <AdvancedMarker
              key={wp.id}
              position={{ lat: wp.lat, lng: wp.lng }}
              draggable={true}
              title={`${wp.label}${isDirect ? ' · Direct Trail' : ''} (drag to move)`}
              onDragEnd={(ev) => {
                if (ev.latLng) {
                  onMarkerDragEnd(wp.id, {
                    lat: ev.latLng.lat(),
                    lng: ev.latLng.lng(),
                  });
                }
              }}
            >
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-mono font-semibold shadow-md border-2 border-white transition-transform hover:scale-110 cursor-grab active:cursor-grabbing ${
                  isStart
                    ? 'bg-emerald-600 text-white'
                    : isFinish
                      ? 'bg-[#EA580C] text-white'
                      : 'bg-[#161A17] text-white'
                } ${isDirect ? 'outline-dashed outline-2 outline-offset-2 outline-[#FB923C]' : ''}`}
              >
                {badgeLabel}
              </div>
            </AdvancedMarker>
          );
        })}

        {hoveredPoint && (
          <AdvancedMarker
            position={{ lat: hoveredPoint.lat, lng: hoveredPoint.lng }}
            zIndex={999}
          >
            <div
              className="w-4 h-4 rounded-full border-2 border-white shadow-md pointer-events-none"
              style={{
                backgroundColor: getGradeColor(hoveredPoint.gradePercent),
              }}
            />
          </AdvancedMarker>
        )}
      </GoogleMap>
    </div>
  );
}
