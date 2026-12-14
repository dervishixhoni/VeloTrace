import type { RouteConfig, SavedRoute, UnitSystem } from '../types/route';
import { formatDistance } from './geo';

export const LEGACY_SAVED_ROUTES_KEY = 'velotrace_saved_routes_v1';

export const DEFAULT_CONFIG: RouteConfig = {
  travelMode: 'WALKING',
  loopToStart: false,
  unitSystem: 'metric',
  exportDensity: 'standard',
  elevationSmoothing: 'balanced',
};

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

// "<name>-<distance>-<YYYY-MM-DD-HHmm>", e.g. "route-42.3km-2026-12-11-1430".
// An earlier suffix is replaced so re-saving a loaded route doesn't stack them.
export function buildSavedRouteName(
  name: string,
  distanceMeters: number,
  unit: UnitSystem,
  at = new Date()
): string {
  const base = name
    .trim()
    .replace(/-\d+(?:\.\d+)?(?:km|mi)-\d{4}-\d{2}-\d{2}-\d{4}$/, '');
  const prefix = !base || base === 'Untitled Cycling Route' ? 'route' : base;
  const distance = formatDistance(distanceMeters, unit).replace(' ', '');
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}${pad(at.getMinutes())}`;
  return `${prefix}-${distance}-${date}-${time}`;
}

export function loadLegacyLocalRoutes(): SavedRoute[] {
  try {
    const raw = window.localStorage.getItem(LEGACY_SAVED_ROUTES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
