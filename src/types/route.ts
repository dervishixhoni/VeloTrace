export type SupportedTravelMode = 'WALKING' | 'DRIVING';
export type SegmentMode = 'routed' | 'direct';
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
  segmentMode?: SegmentMode;
}

export interface RouteConfig {
  travelMode: SupportedTravelMode;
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
  segmentMode?: SegmentMode;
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

export type AiDifficulty = 'Easy' | 'Moderate' | 'Challenging' | 'Very Hard';

export interface RouteAiAnalysis {
  difficulty: AiDifficulty;
  summary: string;
  terrainNotes: string;
  pacingTips: string[];
  model: string;
  analyzedAt: string;
}

export interface RouteClimbSummary {
  startMeters: number;
  lengthMeters: number;
  gainMeters: number;
  avgGradePercent: number;
  maxGradePercent: number;
}

export interface RouteSurfaceBreakdown {
  pavedMeters: number;
  unpavedMeters: number;
  trailMeters: number;
  stepsMeters: number;
  unmatchedMeters: number;
}

export interface RouteProfile {
  climbs: RouteClimbSummary[];
  directMeters: number;
  surface?: RouteSurfaceBreakdown;
}

export interface SavedRoute {
  id: string;
  name: string;
  createdAt: string;
  updatedAt?: string;
  waypoints: Waypoint[];
  config: RouteConfig;
  summary: RouteSummary;
  driveFileId?: string;
  driveGpxFileId?: string;
  completed?: boolean;
  completedAt?: string;
  completionNotes?: string;
  aiAnalysis?: RouteAiAnalysis;
  profile?: RouteProfile;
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
