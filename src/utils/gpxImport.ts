import type { ParsedGpxImport, Waypoint } from '../types/route';

function makeWpId(idx: number): string {
  return `gpx_${Date.now().toString(36)}_${idx}`;
}

export function parseGpxXmlString(
  xmlText: string,
  fallbackFilename = 'Imported GPX Route'
): ParsedGpxImport {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error('The uploaded file is not valid GPX XML.');
  }

  const nameEl =
    doc.querySelector('trk > name') ??
    doc.querySelector('rte > name') ??
    doc.querySelector('metadata > name');
  const routeName =
    nameEl?.textContent?.trim() ||
    fallbackFilename.replace(/\.gpx$/i, '') ||
    'Imported GPX Route';

  let pointNodes = Array.from(doc.querySelectorAll('trkpt'));
  if (pointNodes.length === 0) {
    pointNodes = Array.from(doc.querySelectorAll('rtept'));
  }

  if (pointNodes.length < 2) {
    throw new Error(
      'GPX file must contain at least 2 <trkpt> or <rtept> coordinates.'
    );
  }

  const rawPoints: ParsedGpxImport['rawPoints'] = [];
  let eleCount = 0;

  for (const node of pointNodes) {
    const lat = Number(node.getAttribute('lat'));
    const lng = Number(node.getAttribute('lon'));
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      continue;
    }

    const eleText = node.querySelector('ele')?.textContent?.trim();
    const eleVal =
      eleText !== undefined && eleText !== '' ? Number(eleText) : NaN;
    const hasEle = Number.isFinite(eleVal);
    if (hasEle) eleCount += 1;

    rawPoints.push({
      lat,
      lng,
      eleMeters: hasEle ? eleVal : null,
    });
  }

  if (rawPoints.length < 2) {
    throw new Error('Could not find enough valid coordinates in the GPX file.');
  }

  const wptNodes = Array.from(doc.querySelectorAll('wpt'));
  let waypoints: Waypoint[] = [];

  if (wptNodes.length >= 2) {
    waypoints = wptNodes
      .map((node, idx): Waypoint | null => {
        const lat = Number(node.getAttribute('lat'));
        const lng = Number(node.getAttribute('lon'));
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        const label =
          node.querySelector('name')?.textContent?.trim() || `Stop ${idx + 1}`;
        return {
          id: makeWpId(idx),
          label,
          lat,
          lng,
          source: 'gpx-import',
        };
      })
      .filter((w): w is Waypoint => w !== null);
  }

  if (waypoints.length < 2) {
    const first = rawPoints[0];
    const last = rawPoints[rawPoints.length - 1];
    waypoints = [
      {
        id: makeWpId(0),
        label: 'GPX Start',
        lat: first.lat,
        lng: first.lng,
        source: 'gpx-import',
      },
      {
        id: makeWpId(1),
        label: 'GPX Finish',
        lat: last.lat,
        lng: last.lng,
        source: 'gpx-import',
      },
    ];
  }

  return {
    name: routeName,
    waypoints,
    rawPoints,
    hasElevation: eleCount >= Math.floor(rawPoints.length * 0.5),
  };
}
