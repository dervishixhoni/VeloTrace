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
  showCyclingLayer: boolean;
  onMapClick: (coords: LatLngPoint) => void;
  onMarkerDragEnd: (id: string, coords: LatLngPoint) => void;
  fitTrigger: number;
  autoFitNonce: number;
  userLocation: LatLngPoint | null;
  locateTrigger: number;
}

function RouteOverlaysController({
  trackPoints,
  viewport,
  climbs,
  selectedClimbIndex,
  showCyclingLayer,
  fitTrigger,
  autoFitNonce,
}: {
  trackPoints: ElevationTrackPoint[];
  viewport: google.maps.LatLngBounds | null;
  climbs: ClimbSegment[];
  selectedClimbIndex: number | null;
  showCyclingLayer: boolean;
  fitTrigger: number;
  autoFitNonce: number;
}) {
  const map = useMap();
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const cyclingLayerRef = useRef<google.maps.BicyclingLayer | null>(null);
  const lastFitTriggerRef = useRef(fitTrigger);
  const lastAutoFitNonceRef = useRef(0);
  const pendingAutoFitRef = useRef(true);
  const staleViewportRef = useRef<google.maps.LatLngBounds | null>(null);
  const lastSeenViewportRef = useRef<google.maps.LatLngBounds | null>(null);

  // Manage optional Bicycling Layer
  useEffect(() => {
    if (!map) return;
    if (!cyclingLayerRef.current) {
      cyclingLayerRef.current = new google.maps.BicyclingLayer();
    }
    cyclingLayerRef.current.setMap(showCyclingLayer ? map : null);

    return () => {
      cyclingLayerRef.current?.setMap(null);
    };
  }, [map, showCyclingLayer]);

  // Draw crisp cased gradient-colored polylines stored in useRef
  useEffect(() => {
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    if (!map || trackPoints.length < 2) return;

    const created: google.maps.Polyline[] = [];

    // White halo casing beneath the route for crisp legibility on terrain tiles
    const casing = new google.maps.Polyline({
      path: trackPoints.map((pt) => ({ lat: pt.lat, lng: pt.lng })),
      strokeColor: '#FFFFFF',
      strokeOpacity: 0.92,
      strokeWeight: 7.5,
      zIndex: 10,
      map,
    });
    created.push(casing);

    // Group contiguous trackpoints sharing the same gradient color band
    let currentColor = getGradeColor(trackPoints[1].gradePercent);
    let chunk: google.maps.LatLngLiteral[] = [
      { lat: trackPoints[0].lat, lng: trackPoints[0].lng },
    ];

    for (let i = 1; i < trackPoints.length; i += 1) {
      const nextColor = getGradeColor(trackPoints[i].gradePercent);
      const ptLiteral = { lat: trackPoints[i].lat, lng: trackPoints[i].lng };

      if (nextColor !== currentColor && chunk.length >= 2) {
        created.push(
          new google.maps.Polyline({
            path: chunk,
            strokeColor: currentColor,
            strokeOpacity: 0.95,
            strokeWeight: 4.5,
            zIndex: 20,
            map,
          })
        );
        currentColor = nextColor;
        chunk = [chunk[chunk.length - 1], ptLiteral];
      } else {
        chunk.push(ptLiteral);
      }
    }

    if (chunk.length >= 2) {
      created.push(
        new google.maps.Polyline({
          path: chunk,
          strokeColor: currentColor,
          strokeOpacity: 0.95,
          strokeWeight: 4.5,
          zIndex: 20,
          map,
        })
      );
    }

    polylinesRef.current = created;

    return () => {
      created.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, [map, trackPoints]);

  // Fit map bounds ONLY on initial load, preset/URL/GPX load, or explicit Fit Route button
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
    map.setMapTypeId(mapType);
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
  showCyclingLayer,
  onMapClick,
  onMarkerDragEnd,
  fitTrigger,
  autoFitNonce,
  userLocation,
  locateTrigger,
}: RouteMapCanvasProps) {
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
        <RouteOverlaysController
          trackPoints={trackPoints}
          viewport={viewport}
          climbs={climbs}
          selectedClimbIndex={selectedClimbIndex}
          showCyclingLayer={showCyclingLayer}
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
              title={`${wp.label} (drag to move)`}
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
                }`}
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
