import type { ElevationTrackPoint, Waypoint } from '../types/route';
import { haversineDistanceMeters } from './geo';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function findNearestElevation(
  wp: { lat: number; lng: number },
  track: ElevationTrackPoint[]
): number | null {
  if (track.length === 0) return null;
  let bestDist = Infinity;
  let bestEle: number | null = null;
  for (const pt of track) {
    const d = haversineDistanceMeters(wp, pt);
    if (d < bestDist) {
      bestDist = d;
      bestEle = pt.eleMeters;
    }
  }
  return bestEle;
}

export interface GpxBuildInput {
  routeName: string;
  description?: string;
  waypoints: Waypoint[];
  trackPoints: ElevationTrackPoint[];
  includeWaypoints?: boolean;
  travelMode?: string;
}

export function buildGpx11String({
  routeName,
  description,
  waypoints,
  trackPoints,
  includeWaypoints = true,
  travelMode = 'BICYCLING',
}: GpxBuildInput): string {
  const safeName = escapeXml(routeName.trim() || 'VeloTrace Route');
  const safeDesc = escapeXml(
    description?.trim() ||
      `Cycling route exported from VeloTrace (${trackPoints.length} trackpoints with elevation).`
  );
  const isoTime = new Date().toISOString();
  const trackType =
    travelMode === 'BICYCLING'
      ? 'cycling'
      : travelMode === 'WALKING'
        ? 'hiking'
        : 'driving';

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="VeloTrace" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">',
    '  <metadata>',
    `    <name>${safeName}</name>`,
    `    <desc>${safeDesc}</desc>`,
    `    <time>${isoTime}</time>`,
    '  </metadata>',
  ];

  if (includeWaypoints) {
    waypoints.forEach((wp, index) => {
      const ele = findNearestElevation(wp, trackPoints);
      const role =
        index === 0
          ? 'Start'
          : index === waypoints.length - 1
            ? 'Finish'
            : `Stop ${index}`;
      const label = escapeXml(wp.label || role);
      lines.push(
        `  <wpt lat="${wp.lat.toFixed(6)}" lon="${wp.lng.toFixed(6)}">`
      );
      if (ele !== null) {
        lines.push(`    <ele>${ele.toFixed(1)}</ele>`);
      }
      lines.push(`    <name>${label}</name>`);
      lines.push(`    <desc>${escapeXml(role)}</desc>`);
      lines.push('  </wpt>');
    });
  }

  lines.push('  <trk>');
  lines.push(`    <name>${safeName}</name>`);
  lines.push(`    <type>${trackType}</type>`);
  lines.push('    <trkseg>');

  for (const pt of trackPoints) {
    lines.push(
      `      <trkpt lat="${pt.lat.toFixed(6)}" lon="${pt.lng.toFixed(6)}">`
    );
    lines.push(`        <ele>${pt.eleMeters.toFixed(1)}</ele>`);
    lines.push('      </trkpt>');
  }

  lines.push('    </trkseg>');
  lines.push('  </trk>');
  lines.push('</gpx>');

  return lines.join('\n');
}

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${cleaned || 'velotrace-route'}.gpx`;
}

export function downloadGpxFile(filename: string, xmlContent: string): void {
  const blob = new Blob([xmlContent], { type: 'application/gpx+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = sanitizeFilename(filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
