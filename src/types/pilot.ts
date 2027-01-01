import { AirportData, GeoPoint, XYPoint } from './atc';

export type PilotLevel = 1 | 2 | 3;
export type FlightMissionType = 'PATTERN' | 'CROSS_COUNTRY';

export interface CrossCountryPlan {
  originIcao: string;
  originName: string;
  originCenter: GeoPoint;
  destAirport: AirportData;
  distanceNm: number;
  courseDeg: number;
  cruiseAltFt: number;
}

export interface LevelConfig {
  level: PilotLevel;
  name: string;
  subtitle: string;
  badge: string;
  windDir: number;
  windSpeedKts: number;
  aiTrafficCount: number;
  showPatternGuide: boolean;
  highlightRecommendedBox: boolean;
  requireReadbacks: boolean;
  goAroundChance: number; // 0 to 1
  description: string;
}

export const PILOT_LEVELS: Record<PilotLevel, LevelConfig> = {
  1: {
    level: 1,
    name: 'Level 1: Student Solo',
    subtitle: 'Calm winds • Clear pattern • Guided calls',
    badge: 'LEVEL 1',
    windDir: 270,
    windSpeedKts: 5,
    aiTrafficCount: 1,
    showPatternGuide: true,
    highlightRecommendedBox: true,
    requireReadbacks: false,
    goAroundChance: 0,
    description: 'Learn the full takeoff, left traffic pattern, and landing cycle with guided ATC calls and pattern overlays.',
  },
  2: {
    level: 2,
    name: 'Level 2: Busy Tower',
    subtitle: 'Active traffic • Sequencing • Mandatory readbacks',
    badge: 'LEVEL 2',
    windDir: 285,
    windSpeedKts: 11,
    aiTrafficCount: 3,
    showPatternGuide: true,
    highlightRecommendedBox: false,
    requireReadbacks: true,
    goAroundChance: 0.25,
    description: 'Share the airport with airliner traffic. Read back hold-short and runway clearances accurately.',
  },
  3: {
    level: 3,
    name: 'Level 3: Checkride Pro',
    subtitle: 'Heavy traffic • Crosswind • Go-around test',
    badge: 'LEVEL 3',
    windDir: 315,
    windSpeedKts: 16,
    aiTrafficCount: 4,
    showPatternGuide: false,
    highlightRecommendedBox: false,
    requireReadbacks: true,
    goAroundChance: 0.85,
    description: 'High-density tower ops with crosswinds, traffic sequencing, and an unexpected Tower Go-Around.',
  },
};

export type PilotStage =
  | 'AT_RAMP'
  | 'AWAITING_TAXI_READBACK'
  | 'TAXIING_TO_RUNWAY'
  | 'HOLDING_SHORT'
  | 'AWAITING_TAKEOFF_READBACK'
  | 'TAKEOFF_ROLL'
  | 'UPWIND'
  | 'CROSSWIND'
  | 'DOWNWIND'
  | 'BASE'
  | 'FINAL'
  | 'GO_AROUND'
  | 'DEPARTURE_HANDOFF'
  | 'ENROUTE_CRUISE'
  | 'DEST_APPROACH_HANDOFF'
  | 'DEST_INBOUND'
  | 'LANDING_ROLL'
  | 'CLEAR_OF_RUNWAY'
  | 'TAXIING_TO_RAMP'
  | 'MISSION_COMPLETE';

export interface PatternWaypoint {
  id: 'UPWIND' | 'CROSSWIND' | 'DOWNWIND_ENTRY' | 'MIDFIELD_DOWNWIND' | 'DOWNWIND_ABEAM' | 'BASE' | 'FINAL' | 'THRESHOLD';
  label: string;
  x: number;
  y: number;
  targetAltFt: number;
  targetSpeedKts: number;
}

export interface PilotAircraft {
  callsign: string; // N172SP
  spokenCallsign: string; // Skyhawk 172 Sierra Papa
  aircraftType: string; // C172
  x: number;
  y: number;
  headingDeg: number;
  speedKts: number;
  altitudeFt: number;
  verticalSpeedFpm: number;
  stage: PilotStage;
  routeNodeIds: string[];
  routeIndex: number;
  assignedTaxiway: string;
  homeGateName: string;
  targetRunway: string;
  clearedToTaxi: boolean;
  clearedForTakeoff: boolean;
  clearedToLand: boolean;
  reportedDownwind: boolean;
  contactedDeparture: boolean;
  contactedDestTower: boolean;
  switchedToDestAirport: boolean;
  goAroundTriggered: boolean;
  missionType: FlightMissionType;
  trail: XYPoint[];
  manualOverride: boolean;
  score: number;
  radioCallsGood: number;
  readbacksMissed: number;
}

export interface WordTile {
  id: string;
  text: string;
  kind: 'FACILITY' | 'CALLSIGN' | 'ACTION' | 'LOCATION' | 'RUNWAY';
}

export interface HintStep {
  label: string; // e.g. "Who to", "Who you are", "Where you are", "What you want"
  guide: string;
}

export interface WordBankChallenge {
  hintSteps: HintStep[]; // Shown only when user clicks the Hint button
  tiles: WordTile[];
}

export interface PremadeRadioBox {
  id: string;
  label: string;
  category: 'GROUND' | 'TOWER' | 'READBACK' | 'PATTERN';
  phrase: string;
  recommended?: boolean;
}

export interface PilotCommsEntry {
  id: string;
  simTimeSec: number;
  speaker: 'ATC_GROUND' | 'ATC_TOWER' | 'ATC_DEPARTURE' | 'PILOT' | 'AI_PILOT' | 'CFI_COACH';
  callsign?: string;
  text: string;
  severity: 'info' | 'success' | 'warning' | 'error';
}
