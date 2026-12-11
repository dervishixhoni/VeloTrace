export type SupportedTravelMode = 'BICYCLING' | 'WALKING' | 'DRIVING';
export type UnitSystem = 'metric' | 'imperial';
export type ExportDensity = 'standard' | 'high';
export type ElevationSmoothing = 'raw' | 'balanced' | 'strong';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface Waypoint {
  id: string;
  label: string;
  lat: number;
  lng: number;
  placeId?: string;
  source: 'search' | 'map-click' | 'url-import' | 'sample' | 'gpx-import';
}

export interface RouteConfig {
  travelMode: SupportedTravelMode;
  avoidHighways: boolean;
  avoidTolls: boolean;
  avoidFerries: boolean;
  loopToStart: boolean;
  unitSystem: UnitSystem;
  exportDensity: ExportDensity;
  elevationSmoothing: ElevationSmoothing;
}

export interface ElevationTrackPoint {
  lat: number;
  lng: number;
  rawEleMeters: number;
  eleMeters: number;
  cumulativeDistanceMeters: number;
  gradePercent: number;
  resolutionMeters?: number;
}

export interface ClimbSegment {
  index: number;
  startDistanceMeters: number;
  endDistanceMeters: number;
  lengthMeters: number;
  elevationGainMeters: number;
  averageGradePercent: number;
  maxGradePercent: number;
  startIndex: number;
  endIndex: number;
}

export interface RouteSummary {
  distanceMeters: number;
  durationMillis: number;
  elevationGainMeters: number;
  elevationLossMeters: number;
  minElevationMeters: number;
  maxElevationMeters: number;
  maxGradePercent: number;
  avgGradePercent: number;
  rawElevationGainMeters: number;
  rawMaxGradePercent: number;
}

export interface SavedRoute {
  id: string;
  name: string;
  createdAt: string;
  waypoints: Waypoint[];
  config: RouteConfig;
  summary: RouteSummary;
}

export interface ParsedMapsUrlResult {
  waypoints: Array<{
    label: string;
    lat?: number;
    lng?: number;
    needsGeocoding: boolean;
  }>;
  travelMode?: SupportedTravelMode;
  rawExpandedUrl: string;
}

export interface ParsedGpxImport {
  name: string;
  waypoints: Waypoint[];
  rawPoints: Array<LatLngPoint & { eleMeters: number | null }>;
  hasElevation: boolean;
}
