import type { ParsedMapsUrlResult, SupportedTravelMode } from '../types/route';

function isShortGoogleMapsUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  return host === 'maps.app.goo.gl' || host === 'goo.gl';
}

function parseCoordString(raw: string): { lat: number; lng: number } | null {
  const match = raw.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return { lat, lng };
}

function cleanPlaceLabel(segment: string): string {
  try {
    const decoded = decodeURIComponent(segment.replace(/\+/g, ' ')).trim();
    return decoded;
  } catch {
    return segment.replace(/\+/g, ' ').trim();
  }
}

function detectTravelMode(
  urlStr: string,
  urlObj: URL
): SupportedTravelMode | undefined {
  const queryMode = (
    urlObj.searchParams.get('travelmode') ||
    urlObj.searchParams.get('dirflg') ||
    ''
  ).toLowerCase();

  if (queryMode === 'bicycling' || queryMode === 'b') return 'WALKING';
  if (queryMode === 'walking' || queryMode === 'w') return 'WALKING';
  if (queryMode === 'driving' || queryMode === 'd') return 'DRIVING';

  // Google Maps data= travel mode flags: !3e1 = bike (use walking/path), !3e2 = walk, !3e0 = drive
  if (urlStr.includes('!3e1')) return 'WALKING';
  if (urlStr.includes('!3e2')) return 'WALKING';
  if (urlStr.includes('!3e0')) return 'DRIVING';

  return undefined;
}

/**
 * Extracts exact !1d<lng>!2d<lat> coordinate pairs embedded in Google Maps /dir/.../data=... URLs.
 */
function extractDataCoordinates(
  dataPart: string
): Array<{ lat: number; lng: number }> {
  const coords: Array<{ lat: number; lng: number }> = [];
  const regex = /!1d(-?\d+(?:\.\d+)?)!2d(-?\d+(?:\.\d+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(dataPart)) !== null) {
    const lng = Number(match[1]);
    const lat = Number(match[2]);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      coords.push({ lat, lng });
    }
  }
  return coords;
}

export async function parseGoogleMapsUrl(
  rawInput: string
): Promise<ParsedMapsUrlResult> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Paste a Google Maps route link first.');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    throw new Error('Please paste a complete https:// Google Maps link.');
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('Only HTTP/HTTPS Google Maps links are supported.');
  }

  let expandedUrl = parsedUrl.toString();
  if (isShortGoogleMapsUrl(parsedUrl)) {
    const response = await fetch('/api/resolve-maps-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: expandedUrl }),
    });
    const payload = (await response.json()) as {
      resolvedUrl?: string;
      error?: string;
    };
    if (!response.ok || !payload.resolvedUrl) {
      throw new Error(
        payload.error || 'Could not expand Google Maps shortlink.'
      );
    }
    expandedUrl = payload.resolvedUrl;
    parsedUrl = new URL(expandedUrl);
  }

  const travelMode = detectTravelMode(expandedUrl, parsedUrl);

  // Case 1: Official Google Maps Directions API URL (?api=1&origin=...&destination=...)
  const originParam =
    parsedUrl.searchParams.get('origin') || parsedUrl.searchParams.get('saddr');
  const destParam =
    parsedUrl.searchParams.get('destination') ||
    parsedUrl.searchParams.get('daddr');
  if (originParam || destParam) {
    const rawStops: string[] = [];
    if (originParam) rawStops.push(originParam);
    const waypointsParam = parsedUrl.searchParams.get('waypoints');
    if (waypointsParam) {
      waypointsParam
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((s) => rawStops.push(s));
    }
    if (destParam) rawStops.push(destParam);

    const waypoints = rawStops.map((stop) => {
      const coords = parseCoordString(stop);
      if (coords) {
        return {
          label: `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`,
          lat: coords.lat,
          lng: coords.lng,
          needsGeocoding: false,
        };
      }
      return {
        label: cleanPlaceLabel(stop),
        needsGeocoding: true,
      };
    });

    if (waypoints.length > 0) {
      return { waypoints, travelMode, rawExpandedUrl: expandedUrl };
    }
  }

  // Case 2: Standard /maps/dir/<stop1>/<stop2>/.../@lat,lng,z/data=...
  const path = parsedUrl.pathname;
  const dirIndex = path.indexOf('/maps/dir/');
  if (dirIndex !== -1) {
    const afterDir = path.slice(dirIndex + '/maps/dir/'.length);
    const segments = afterDir.split('/').filter(Boolean);

    const stopSegments: string[] = [];
    let dataSegment = '';
    for (const seg of segments) {
      if (seg.startsWith('@')) continue;
      if (seg.startsWith('data=')) {
        dataSegment = seg;
        continue;
      }
      if (seg.startsWith('am=')) continue;
      stopSegments.push(seg);
    }

    const dataCoords = extractDataCoordinates(dataSegment || expandedUrl);
    const waypoints: ParsedMapsUrlResult['waypoints'] = [];

    if (stopSegments.length > 0) {
      let dataCoordIdx = 0;
      for (const rawSeg of stopSegments) {
        const cleaned = cleanPlaceLabel(rawSeg);
        if (!cleaned) continue;

        const directCoords = parseCoordString(cleaned);
        if (directCoords) {
          waypoints.push({
            label: `${directCoords.lat.toFixed(4)}, ${directCoords.lng.toFixed(4)}`,
            lat: directCoords.lat,
            lng: directCoords.lng,
            needsGeocoding: false,
          });
        } else if (dataCoords[dataCoordIdx]) {
          // Match embedded coordinate from data= when length aligns
          const coord = dataCoords[dataCoordIdx];
          dataCoordIdx += 1;
          waypoints.push({
            label: cleaned,
            lat: coord.lat,
            lng: coord.lng,
            needsGeocoding: false,
          });
        } else {
          waypoints.push({
            label: cleaned,
            needsGeocoding: true,
          });
        }
      }
    } else if (dataCoords.length >= 2) {
      dataCoords.forEach((coord, idx) => {
        waypoints.push({
          label:
            idx === 0
              ? 'Start'
              : idx === dataCoords.length - 1
                ? 'Finish'
                : `Waypoint ${idx}`,
          lat: coord.lat,
          lng: coord.lng,
          needsGeocoding: false,
        });
      });
    }

    if (waypoints.length >= 1) {
      return { waypoints, travelMode, rawExpandedUrl: expandedUrl };
    }
  }

  // Case 3: Single place URL (/maps/place/Name/@lat,lng...)
  const placeMatch = expandedUrl.match(
    /\/maps\/place\/([^/]+)\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/
  );
  if (placeMatch) {
    const label = cleanPlaceLabel(placeMatch[1]);
    const lat = Number(placeMatch[2]);
    const lng = Number(placeMatch[3]);
    return {
      waypoints: [{ label, lat, lng, needsGeocoding: false }],
      travelMode,
      rawExpandedUrl: expandedUrl,
    };
  }

  // Fallback: Look for @lat,lng anywhere in the URL
  const atMatch = expandedUrl.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    return {
      waypoints: [
        {
          label: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
          lat,
          lng,
          needsGeocoding: false,
        },
      ],
      travelMode,
      rawExpandedUrl: expandedUrl,
    };
  }

  throw new Error(
    'Could not find route stops in this Google Maps link. Try copying the directions URL from your browser address bar.'
  );
}
