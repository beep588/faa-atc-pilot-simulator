export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface XYPoint {
  x: number; // meters East of airport center
  y: number; // meters North of airport center
}

export interface RunwayEnd {
  designator: string; // e.g. "09", "27", "24R"
  headingDeg: number; // true heading in degrees (0-360)
  threshold: GeoPoint;
}

export interface RunwayFeature {
  id: string;
  designator: string; // e.g. "09/27"
  end1: RunwayEnd;
  end2: RunwayEnd;
  widthMeters: number;
  lengthMeters: number;
  polygon?: GeoPoint[];
  centerline: [GeoPoint, GeoPoint];
}

export interface TaxiwayFeature {
  id: string;
  name: string; // e.g. "A", "B", "B1", "C"
  centerline: GeoPoint[];
  polygon?: GeoPoint[];
  widthMeters: number;
}

export interface GateSpot {
  id: string;
  name: string; // e.g. "G1", "T2-24"
  terminal: string;
  position: GeoPoint;
  headingDeg: number; // nose-in parking heading
}

export interface ApronFeature {
  id: string;
  name: string;
  polygon: GeoPoint[];
}

export interface HotspotFeature {
  id: string; // e.g. "HS 1"
  title: string;
  description: string;
  center: GeoPoint;
  polygon: GeoPoint[];
}

export interface HoldShortLine {
  id: string;
  taxiwayName: string;
  runwayDesignator: string;
  position: GeoPoint;
  headingDeg: number; // orientation of the bar itself
}

export type DataSourceType = 'FAA_ARCGIS_LIVE' | 'LOCAL_FAA_FALLBACK' | 'CUSTOM_GEOJSON';

export type BaseMapStyle = 'FAA_TAC' | 'FAA_SECTIONAL' | 'SATELLITE' | 'DARK_RADAR';

export interface AirportData {
  icao: string;
  iata: string;
  name: string;
  city: string;
  elevationFt: number;
  center: GeoPoint;
  activeRunway: string; // e.g. "27"
  wind: {
    directionDeg: number;
    speedKts: number;
  };
  altimeter: string;
  atisCode: string;
  source: DataSourceType;
  faaDiagramFile?: string; // Official FAA d-TPP Airport Diagram PDF (e.g. "00373AD.PDF")
  faaLayerCounts?: {
    runways: number;
    taxiways: number;
    aprons: number;
    hotspots: number;
  };
  liveRunwayPolygons?: GeoPoint[][];
  runways: RunwayFeature[];
  taxiways: TaxiwayFeature[];
  aprons: ApronFeature[];
  hotspots: HotspotFeature[];
  holdShortLines: HoldShortLine[];
  gates: GateSpot[];
}

export type GraphNodeType =
  | 'taxiway'
  | 'hold_short'
  | 'runway_entry'
  | 'runway_center'
  | 'gate';

export interface GraphNode {
  id: string;
  lat: number;
  lon: number;
  x: number;
  y: number;
  type: GraphNodeType;
  taxiwayNames: string[];
  runwayDesignator?: string;
  holdShortForRunway?: string;
  gateName?: string;
}

export interface GraphEdge {
  to: string;
  weight: number;
  taxiwayName: string;
  isRunway: boolean;
}

export interface RoutingGraph {
  nodes: Map<string, GraphNode>;
  edges: Map<string, GraphEdge[]>;
}

export type AircraftRole = 'ARRIVAL' | 'DEPARTURE';

export type WakeCategory = 'LIGHT' | 'MEDIUM' | 'HEAVY';

export type AircraftPhase =
  | 'APPROACH'
  | 'SHORT_FINAL'
  | 'LANDING_ROLL'
  | 'VACATING_RUNWAY'
  | 'TAXI_IN'
  | 'AT_GATE'
  | 'READY_TO_TAXI'
  | 'TAXI_OUT'
  | 'HOLDING_SHORT'
  | 'LINE_UP_WAIT'
  | 'TAKEOFF_ROLL'
  | 'AIRBORNE'
  | 'GO_AROUND';

export interface Aircraft {
  id: string;
  callsign: string;
  spokenCallsign: string; // e.g., "Southwest 89"
  airline: string;
  aircraftType: string; // B738, A320, E175, C172
  wakeCategory: WakeCategory;
  role: AircraftRole;
  phase: AircraftPhase;
  x: number;
  y: number;
  headingDeg: number;
  speedKts: number;
  targetSpeedKts: number;
  altitudeFt: number;
  verticalSpeedFpm: number;
  routeNodeIds: string[];
  routeIndex: number;
  assignedTaxiways: string[];
  targetRunway: string;
  assignedGate: string;
  holdShortRunway: string | null;
  clearedToCrossRunway: string | null;
  clearedForTakeoff: boolean;
  clearedToLand: boolean;
  linedUp: boolean;
  trail: XYPoint[];
  voicePitch: number;
  voiceRate: number;
  voiceSeed: number;
  statusNote: string;
  hasConflict: boolean;
  conflictReason?: string;
  lastRadioPromptAt: number;
  vacatedNotified: boolean;
  holdShortNotified: boolean;
  spawnTimeSec: number;
}

export interface RadioLogEntry {
  id: string;
  simTimeSec: number;
  speaker: 'ATC' | 'PILOT' | 'COACH' | 'SYSTEM';
  callsign?: string;
  text: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  ruleRef?: string;
}

export interface SafetyAlert {
  id: string;
  type: 'SEPARATION' | 'RUNWAY_INCURSION' | 'MISSED_APPROACH';
  message: string;
  aircraftCallsigns: string[];
  timestampSec: number;
}

export interface SafetyMetrics {
  score: number;
  arrivalsCompleted: number;
  departuresCompleted: number;
  separationConflicts: number;
  runwayIncursions: number;
  missedApproaches: number;
  phraseologyWarnings: number;
  activeAlerts: SafetyAlert[];
}

export type ClearanceAction =
  | 'TAXI_TO_RUNWAY'
  | 'TAXI_TO_GATE'
  | 'HOLD_SHORT'
  | 'HOLD_POSITION'
  | 'CONTINUE_TAXI'
  | 'CROSS_RUNWAY'
  | 'LINE_UP_WAIT'
  | 'CLEARED_TAKEOFF'
  | 'CLEARED_LAND'
  | 'GO_AROUND';

export interface ParsedCommand {
  raw: string;
  callsign: string | null;
  action: ClearanceAction | null;
  runway?: string;
  gate?: string;
  viaTaxiways: string[];
  holdShortRunway?: string;
  coachingTips: { message: string; ruleRef: string; severity: 'warning' | 'error' }[];
}

export interface LayerVisibility {
  aprons: boolean;
  taxiways: boolean;
  hotspots: boolean;
  holdShort: boolean;
  labels: boolean;
  routingGraph: boolean;
  radarRings: boolean;
}
