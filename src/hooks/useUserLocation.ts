import { useCallback, useEffect, useRef, useState } from 'react';
import type { LatLngPoint } from '../types/route';

export function useUserLocation(
  waypointCount: number,
  showToast: (msg: string) => void
) {
  const [userLocation, setUserLocation] = useState<LatLngPoint | null>(null);
  const [locateTrigger, setLocateTrigger] = useState(0);

  const waypointsLenRef = useRef(0);
  waypointsLenRef.current = waypointCount;

  const requestUserLocation = useCallback(
    (manualTrigger: boolean) => {
      if (!navigator.geolocation) {
        if (manualTrigger) {
          showToast('Geolocation is not supported by your browser.');
        }
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords: LatLngPoint = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
          };
          setUserLocation(coords);
          if (manualTrigger || waypointsLenRef.current === 0) {
            setLocateTrigger((c) => c + 1);
          }
        },
        () => {
          if (manualTrigger) {
            showToast(
              'Location permission unavailable. Search or pan the map.'
            );
          }
        },
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
      );
    },
    [showToast]
  );

  useEffect(() => {
    requestUserLocation(false);
  }, [requestUserLocation]);

  return { userLocation, locateTrigger, requestUserLocation };
}
