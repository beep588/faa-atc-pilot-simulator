import {
  Aircraft,
  AirportData,
  ParsedCommand,
  RadioLogEntry,
  RoutingGraph,
  SafetyAlert,
  SafetyMetrics,
  WakeCategory,
} from '../types/atc';
import { getRunwayEndPosition } from '../data/faaAirports';
import {
  angleDiffDeg,
  bearingXY,
  closestPointOnSegment,
  distXY,
  geoToXY,
  headingToUnitXY,
  ktsToMetersPerSec,
  metersToNm,
  nmToMeters,
  normalizeHeading,
} from '../utils/geo';
import {
  findDepartureHoldShortNode,
  findGateNode,
  findNearestGraphNode,
  findTaxiRoute,
  getAllAirportTaxiwayNames,
} from './routingGraph';
import { runwayToSpoken, taxiwayToPhonetic } from './phraseology';

interface CallsignTemplate {
  callsign: string;
  spoken: string;
  airline: string;
  type: string;
  wake: WakeCategory;
}

const CALLSIGN_POOL: CallsignTemplate[] = [
  { callsign: 'SWA89', spoken: 'Southwest 89', airline: 'Southwest', type: 'B738', wake: 'MEDIUM' },
  { callsign: 'UAL412', spoken: 'United 412', airline: 'United', type: 'A320', wake: 'MEDIUM' },
  { callsign: 'DAL104', spoken: 'Delta 104', airline: 'Delta', type: 'B739', wake: 'MEDIUM' },
  { callsign: 'N172SP', spoken: 'Skyhawk 172 Sierra Papa', airline: 'General Aviation', type: 'C172', wake: 'LIGHT' },
  { callsign: 'ASA318', spoken: 'Alaska 318', airline: 'Alaska', type: 'B738', wake: 'MEDIUM' },
  { callsign: 'AAL742', spoken: 'American 742', airline: 'American', type: 'A321', wake: 'MEDIUM' },
  { callsign: 'SKW5201', spoken: 'SkyWest 5201', airline: 'SkyWest', type: 'E175', wake: 'MEDIUM' },
  { callsign: 'FDX88', spoken: 'FedEx 88 Heavy', airline: 'FedEx', type: 'B763', wake: 'HEAVY' },
  { callsign: 'JBU615', spoken: 'JetBlue 615', airline: 'JetBlue', type: 'A320', wake: 'MEDIUM' },
  { callsign: 'SWA2140', spoken: 'Southwest 2140', airline: 'Southwest', type: 'B737', wake: 'MEDIUM' },
];

export interface SimEvent {
  type: 'RADIO' | 'ALERT';
  entry?: Omit<RadioLogEntry, 'id' | 'simTimeSec'>;
  speakText?: string;
  voiceSeed?: number;
  voicePitch?: number;
  voiceRate?: number;
}

export function createInitialMetrics(): SafetyMetrics {
  return {
    score: 100,
    arrivalsCompleted: 0,
    departuresCompleted: 0,
    separationConflicts: 0,
    runwayIncursions: 0,
    missedApproaches: 0,
    phraseologyWarnings: 0,
    activeAlerts: [],
  };
}

function pickTemplate(existing: Aircraft[], preferredCallsign?: string): CallsignTemplate {
  const used = new Set(existing.map((a) => a.callsign));
  if (preferredCallsign) {
    const match = CALLSIGN_POOL.find((t) => t.callsign === preferredCallsign && !used.has(t.callsign));
    if (match) return match;
  }
  const available = CALLSIGN_POOL.filter((t) => !used.has(t.callsign));
  if (available.length > 0) {
    return available[Math.floor(Math.random() * available.length)];
  }
  const num = 100 + Math.floor(Math.random() * 899);
  return {
    callsign: `SWA${num}`,
    spoken: `Southwest ${num}`,
    airline: 'Southwest',
    type: 'B738',
    wake: 'MEDIUM',
  };
}

export function spawnDeparture(
  airport: AirportData,
  existing: Aircraft[],
  simTimeSec: number,
  preferredCallsign?: string
): { aircraft: Aircraft; event: SimEvent } {
  const tpl = pickTemplate(existing, preferredCallsign);
  const occupiedGates = new Set(
    existing
      .filter((a) => a.phase === 'READY_TO_TAXI' || a.phase === 'AT_GATE')
      .map((a) => a.assignedGate)
  );
  const freeGates = airport.gates.filter((g) => !occupiedGates.has(g.name));
  // Prefer GA gates for C172, commercial gates for airliners
  let chosenGate = freeGates[0] ?? airport.gates[0];
  if (tpl.wake === 'LIGHT') {
    const gaGate = freeGates.find((g) => g.terminal.toLowerCase().includes('ga'));
    if (gaGate) chosenGate = gaGate;
  } else {
    const termGate = freeGates.find((g) => !g.terminal.toLowerCase().includes('ga'));
    if (termGate) chosenGate = termGate;
  }

  const gateXY = geoToXY(chosenGate.position, airport.center);
  const seed = Math.floor(Math.random() * 100);

  const aircraft: Aircraft = {
    id: `AC_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    callsign: tpl.callsign,
    spokenCallsign: tpl.spoken,
    airline: tpl.airline,
    aircraftType: tpl.type,
    wakeCategory: tpl.wake,
    role: 'DEPARTURE',
    phase: 'READY_TO_TAXI',
    x: gateXY.x,
    y: gateXY.y,
    headingDeg: normalizeHeading(chosenGate.headingDeg + 180), // nose pointing toward taxiway
    speedKts: 0,
    targetSpeedKts: 0,
    altitudeFt: airport.elevationFt,
    verticalSpeedFpm: 0,
    routeNodeIds: [],
    routeIndex: 0,
    assignedTaxiways: [],
    targetRunway: airport.activeRunway,
    assignedGate: chosenGate.name,
    holdShortRunway: null,
    clearedToCrossRunway: null,
    clearedForTakeoff: false,
    clearedToLand: false,
    linedUp: false,
    trail: [{ x: gateXY.x, y: gateXY.y }],
    voicePitch: 0.85 + (seed % 7) * 0.06,
    voiceRate: 1.04 + (seed % 5) * 0.03,
    voiceSeed: seed,
    statusNote: `At ${chosenGate.name} — Ready to taxi RWY ${airport.activeRunway}`,
    hasConflict: false,
    lastRadioPromptAt: simTimeSec,
    vacatedNotified: false,
    holdShortNotified: false,
    spawnTimeSec: simTimeSec,
  };

  const radioText = `${airport.name.split(' ')[0]} Ground, ${tpl.spoken} at gate ${chosenGate.name} with information ${airport.atisCode}, request taxi to runway ${airport.activeRunway}.`;
  return {
    aircraft,
    event: {
      type: 'RADIO',
      entry: {
        speaker: 'PILOT',
        callsign: tpl.callsign,
        text: radioText,
        severity: 'info',
      },
      speakText: radioText,
      voiceSeed: seed,
      voicePitch: aircraft.voicePitch,
      voiceRate: aircraft.voiceRate,
    },
  };
}

export function spawnArrival(
  airport: AirportData,
  existing: Aircraft[],
  simTimeSec: number,
  preferredCallsign?: string,
  distanceNm = 2.4
): { aircraft: Aircraft; event: SimEvent } {
  const tpl = pickTemplate(existing, preferredCallsign);
  const rwyInfo = getRunwayEndPosition(airport, airport.activeRunway);
  // Approach vector comes from behind the landing threshold
  const approachHeading = rwyInfo.end.headingDeg;
  const backDir = headingToUnitXY((approachHeading + 180) % 360);
  const distM = nmToMeters(distanceNm);
  const startXY = {
    x: rwyInfo.startXY.x + backDir.x * distM,
    y: rwyInfo.startXY.y + backDir.y * distM,
  };

  const gsAltFt = Math.round(airport.elevationFt + distanceNm * 320);
  const appSpeed = tpl.wake === 'LIGHT' ? 78 : tpl.wake === 'HEAVY' ? 145 : 132;
  const occupiedGates = new Set(existing.map((a) => a.assignedGate));
  const freeGate =
    airport.gates.find((g) => !occupiedGates.has(g.name)) ?? airport.gates[0];
  const seed = Math.floor(Math.random() * 100);

  const aircraft: Aircraft = {
    id: `AC_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    callsign: tpl.callsign,
    spokenCallsign: tpl.spoken,
    airline: tpl.airline,
    aircraftType: tpl.type,
    wakeCategory: tpl.wake,
    role: 'ARRIVAL',
    phase: distanceNm < 1.2 ? 'SHORT_FINAL' : 'APPROACH',
    x: startXY.x,
    y: startXY.y,
    headingDeg: approachHeading,
    speedKts: appSpeed,
    targetSpeedKts: appSpeed,
    altitudeFt: gsAltFt,
    verticalSpeedFpm: -700,
    routeNodeIds: [],
    routeIndex: 0,
    assignedTaxiways: [],
    targetRunway: airport.activeRunway,
    assignedGate: freeGate.name,
    holdShortRunway: null,
    clearedToCrossRunway: null,
    clearedForTakeoff: false,
    clearedToLand: false,
    linedUp: false,
    trail: [{ x: startXY.x, y: startXY.y }],
    voicePitch: 0.85 + (seed % 7) * 0.06,
    voiceRate: 1.04 + (seed % 5) * 0.03,
    voiceSeed: seed,
    statusNote: `${distanceNm.toFixed(1)} NM final RWY ${airport.activeRunway} — Awaiting landing clearance`,
    hasConflict: false,
    lastRadioPromptAt: simTimeSec,
    vacatedNotified: false,
    holdShortNotified: false,
    spawnTimeSec: simTimeSec,
  };

  const radioText = `${airport.name.split(' ')[0]} Tower, ${tpl.spoken}, ${distanceNm.toFixed(1)} mile final runway ${airport.activeRunway}.`;
  return {
    aircraft,
    event: {
      type: 'RADIO',
      entry: {
        speaker: 'PILOT',
        callsign: tpl.callsign,
        text: radioText,
        severity: 'info',
      },
      speakText: radioText,
      voiceSeed: seed,
      voicePitch: aircraft.voicePitch,
      voiceRate: aircraft.voiceRate,
    },
  };
}

/**
 * Checks if any aircraft is currently occupying a runway surface
 */
export function getRunwayOccupants(
  aircraftList: Aircraft[],
  airport: AirportData,
  runwayDesignator?: string,
  excludeId?: string
): Aircraft[] {
  const occupants: Aircraft[] = [];
  for (const ac of aircraftList) {
    if (ac.id === excludeId) continue;
    if (ac.phase === 'AIRBORNE' || ac.phase === 'APPROACH' || ac.phase === 'GO_AROUND') continue;
    if (ac.altitudeFt > airport.elevationFt + 80) continue;

    for (const rwy of airport.runways) {
      if (
        runwayDesignator &&
        !rwy.designator.includes(runwayDesignator.toUpperCase()) &&
        rwy.end1.designator.toUpperCase() !== runwayDesignator.toUpperCase() &&
        rwy.end2.designator.toUpperCase() !== runwayDesignator.toUpperCase()
      ) {
        continue;
      }
      const p1 = geoToXY(rwy.centerline[0], airport.center);
      const p2 = geoToXY(rwy.centerline[1], airport.center);
      const proj = closestPointOnSegment({ x: ac.x, y: ac.y }, p1, p2);
      if (proj.dist < rwy.widthMeters * 0.72) {
        occupants.push(ac);
        break;
      }
    }
  }
  return occupants;
}

/**
 * Execute a parsed ATC command against simulation state, applying FAA JO 7110.65 safety interlocks
 */
export function applyAtcCommand(
  parsed: ParsedCommand,
  aircraftList: Aircraft[],
  airport: AirportData,
  graph: RoutingGraph
): {
  updatedAircraft: Aircraft[];
  events: SimEvent[];
  phraseologyWarningsAdded: number;
} {
  const events: SimEvent[] = [];
  let phraseologyWarningsAdded = 0;

  // Emit any phraseology coaching tips first
  for (const tip of parsed.coachingTips) {
    phraseologyWarningsAdded++;
    events.push({
      type: 'RADIO',
      entry: {
        speaker: 'COACH',
        callsign: parsed.callsign ?? undefined,
        text: tip.message,
        severity: tip.severity,
        ruleRef: tip.ruleRef,
      },
    });
  }

  if (!parsed.callsign) {
    events.push({
      type: 'RADIO',
      entry: {
        speaker: 'COACH',
        text: 'Could not identify target aircraft callsign. Select an aircraft or start your command with a valid callsign (e.g., SWA89).',
        severity: 'error',
        ruleRef: 'JO 7110.65 2-4-20',
      },
    });
    return { updatedAircraft: aircraftList, events, phraseologyWarningsAdded: phraseologyWarningsAdded + 1 };
  }

  const target = aircraftList.find((a) => a.callsign === parsed.callsign);
  if (!target) {
    events.push({
      type: 'RADIO',
      entry: {
        speaker: 'SYSTEM',
        text: `Aircraft ${parsed.callsign} is not currently on frequency.`,
        severity: 'warning',
      },
    });
    return { updatedAircraft: aircraftList, events, phraseologyWarningsAdded };
  }

  if (!parsed.action) {
    const reply = `Say again for ${target.spokenCallsign}?`;
    events.push({
      type: 'RADIO',
      entry: {
        speaker: 'PILOT',
        callsign: target.callsign,
        text: reply,
        severity: 'warning',
      },
      speakText: reply,
      voiceSeed: target.voiceSeed,
      voicePitch: target.voicePitch,
      voiceRate: target.voiceRate,
    });
    return { updatedAircraft: aircraftList, events, phraseologyWarningsAdded };
  }

  // Reject invalid taxiway errors before routing
  const hasInvalidTwyError = parsed.coachingTips.some(
    (t) => t.severity === 'error' && t.ruleRef === 'JO 7110.65 3-7-2'
  );
  if (hasInvalidTwyError) {
    const reply = `Ground, ${target.spokenCallsign}, unable — verify taxiway routing at ${airport.icao}.`;
    events.push({
      type: 'RADIO',
      entry: {
        speaker: 'PILOT',
        callsign: target.callsign,
        text: reply,
        severity: 'warning',
      },
      speakText: reply,
      voiceSeed: target.voiceSeed,
      voicePitch: target.voicePitch,
      voiceRate: target.voiceRate,
    });
    return { updatedAircraft: aircraftList, events, phraseologyWarningsAdded };
  }

  const ac: Aircraft = { ...target, routeNodeIds: [...target.routeNodeIds], assignedTaxiways: [...target.assignedTaxiways] };
  const targetRwy = parsed.runway ?? ac.targetRunway ?? airport.activeRunway;
  const rwyInfo = getRunwayEndPosition(airport, targetRwy);
  const occupants = getRunwayOccupants(aircraftList, airport, targetRwy, ac.id);
  const shortFinalTraffic = aircraftList.find(
    (other) =>
      other.id !== ac.id &&
      (other.phase === 'SHORT_FINAL' || other.phase === 'APPROACH') &&
      metersToNm(distXY(other, rwyInfo.startXY)) < 1.35
  );

  let readback = '';

  switch (parsed.action) {
    case 'TAXI_TO_RUNWAY': {
      if (ac.phase === 'APPROACH' || ac.phase === 'SHORT_FINAL' || ac.phase === 'AIRBORNE' || ac.phase === 'TAKEOFF_ROLL') {
        readback = `Unable taxi, ${ac.spokenCallsign} is airborne.`;
        break;
      }
      const startNode = findNearestGraphNode(graph, ac);
      const goalNode = findDepartureHoldShortNode(airport, graph, targetRwy, ac);
      if (!startNode || !goalNode) {
        readback = `Ground, ${ac.spokenCallsign}, unable to find route to runway ${targetRwy}.`;
        break;
      }
      const route = findTaxiRoute(graph, startNode.id, goalNode.id, {
        viaTaxiways: parsed.viaTaxiways,
      });
      if (route.length === 0) {
        readback = `Ground, ${ac.spokenCallsign}, unable to plot taxi route to runway ${targetRwy}.`;
        break;
      }
      ac.routeNodeIds = route;
      ac.routeIndex = 0;
      ac.targetRunway = targetRwy;
      ac.assignedTaxiways = parsed.viaTaxiways.length > 0 ? parsed.viaTaxiways : [airport.taxiways[0]?.name ?? 'B'];
      ac.holdShortRunway = parsed.holdShortRunway ?? targetRwy;
      ac.phase = 'TAXI_OUT';
      ac.holdShortNotified = false;
      ac.statusNote = `Taxiing to RWY ${targetRwy}${parsed.viaTaxiways.length ? ` via ${parsed.viaTaxiways.join(', ')}` : ''}`;

      const viaSpoken =
        parsed.viaTaxiways.length > 0
          ? ` via ${parsed.viaTaxiways.map(taxiwayToPhonetic).join(', ')}`
          : '';
      readback = `Taxi to runway ${runwayToSpoken(targetRwy)}${viaSpoken}, hold short runway ${runwayToSpoken(ac.holdShortRunway)}, ${ac.spokenCallsign}.`;
      break;
    }

    case 'TAXI_TO_GATE': {
      if (ac.phase === 'APPROACH' || ac.phase === 'SHORT_FINAL' || ac.phase === 'AIRBORNE') {
        readback = `Unable, ${ac.spokenCallsign} is still on approach.`;
        break;
      }
      const chosenGateName = parsed.gate
        ? airport.gates.find((g) => g.name.toUpperCase() === parsed.gate?.toUpperCase())?.name ?? ac.assignedGate
        : ac.assignedGate;
      const startNode = findNearestGraphNode(graph, ac);
      const gateNode = findGateNode(graph, chosenGateName) ?? findGateNode(graph, airport.gates[0].name);
      if (!startNode || !gateNode) {
        readback = `Ground, ${ac.spokenCallsign}, unable to locate gate ${chosenGateName}.`;
        break;
      }
      const route = findTaxiRoute(graph, startNode.id, gateNode.id, {
        viaTaxiways: parsed.viaTaxiways,
      });
      ac.assignedGate = gateNode.gateName ?? chosenGateName;
      ac.routeNodeIds = route;
      // If aircraft is already sitting on the first node (e.g. a hold-short exit after vacating runway), advance to node 1
      ac.routeIndex = route.length > 1 && distXY(ac, startNode) < 22 ? 1 : 0;
      ac.assignedTaxiways = parsed.viaTaxiways;
      ac.holdShortRunway = null;
      ac.holdShortNotified = false;
      ac.phase = 'TAXI_IN';
      ac.statusNote = `Taxiing to gate ${ac.assignedGate}${parsed.viaTaxiways.length ? ` via ${parsed.viaTaxiways.join(', ')}` : ''}`;

      const viaSpoken =
        parsed.viaTaxiways.length > 0
          ? ` via ${parsed.viaTaxiways.map(taxiwayToPhonetic).join(', ')}`
          : '';
      readback = `Taxi to gate ${ac.assignedGate}${viaSpoken}, ${ac.spokenCallsign}.`;
      break;
    }

    case 'HOLD_SHORT': {
      ac.holdShortRunway = parsed.holdShortRunway ?? targetRwy;
      ac.clearedToCrossRunway = null;
      ac.statusNote = `Holding short RWY ${ac.holdShortRunway}`;
      readback = `Hold short of runway ${runwayToSpoken(ac.holdShortRunway)}, ${ac.spokenCallsign}.`;
      break;
    }

    case 'HOLD_POSITION': {
      ac.targetSpeedKts = 0;
      ac.statusNote = 'Holding position';
      readback = `Holding position, ${ac.spokenCallsign}.`;
      break;
    }

    case 'CONTINUE_TAXI': {
      if (ac.phase === 'TAXI_OUT' || ac.phase === 'TAXI_IN') {
        ac.targetSpeedKts = 16;
        ac.statusNote = 'Continuing taxi';
        readback = `Continuing taxi, ${ac.spokenCallsign}.`;
      } else {
        readback = `${ac.spokenCallsign}, ready for taxi instructions.`;
      }
      break;
    }

    case 'CROSS_RUNWAY': {
      if (occupants.length > 0 || shortFinalTraffic) {
        const trafficCs = occupants[0]?.callsign ?? shortFinalTraffic?.callsign ?? 'traffic';
        readback = `Tower, ${ac.spokenCallsign}, unable to cross runway ${runwayToSpoken(targetRwy)}, we see ${trafficCs} on final or runway!`;
        events.push({
          type: 'RADIO',
          entry: {
            speaker: 'COACH',
            callsign: ac.callsign,
            text: `UNSAFE CROSSING CLEARANCE: ${trafficCs} is occupying or on short final for RWY ${targetRwy}. Hold aircraft short until runway is clear.`,
            severity: 'error',
            ruleRef: 'JO 7110.65 3-7-2',
          },
        });
        phraseologyWarningsAdded++;
        break;
      }
      ac.clearedToCrossRunway = targetRwy;
      ac.holdShortRunway = null;
      if (ac.phase === 'HOLDING_SHORT') {
        ac.phase = ac.role === 'DEPARTURE' ? 'TAXI_OUT' : 'TAXI_IN';
      }
      ac.statusNote = `Cleared to cross RWY ${targetRwy}`;
      readback = `Cross runway ${runwayToSpoken(targetRwy)}, ${ac.spokenCallsign}.`;
      break;
    }

    case 'LINE_UP_WAIT': {
      if (ac.phase !== 'HOLDING_SHORT' && ac.phase !== 'TAXI_OUT') {
        readback = `Tower, ${ac.spokenCallsign}, unable line up and wait — we are ${ac.phase.toLowerCase().replace('_', ' ')}.`;
        break;
      }
      // Verify aircraft is reasonably close to runway hold short
      const nearHs = distXY(ac, rwyInfo.startXY) < 420 || ac.phase === 'HOLDING_SHORT';
      if (!nearHs) {
        readback = `Tower, ${ac.spokenCallsign}, we are still taxiing toward runway ${runwayToSpoken(targetRwy)}.`;
        break;
      }
      if (occupants.length > 0 || shortFinalTraffic) {
        const trafficCs = occupants[0]?.callsign ?? shortFinalTraffic?.callsign ?? 'traffic';
        readback = `Tower, ${ac.spokenCallsign}, holding short — traffic ${trafficCs} on runway ${runwayToSpoken(targetRwy)}!`;
        events.push({
          type: 'RADIO',
          entry: {
            speaker: 'COACH',
            callsign: ac.callsign,
            text: `UNSAFE LUAW: ${trafficCs} is currently on RWY ${targetRwy} or short final (<1.3 NM). Do not issue Line Up and Wait with conflicting runway traffic.`,
            severity: 'error',
            ruleRef: 'JO 7110.65 3-9-4',
          },
        });
        phraseologyWarningsAdded++;
        break;
      }
      ac.phase = 'LINE_UP_WAIT';
      ac.linedUp = true;
      ac.holdShortRunway = null;
      ac.targetRunway = targetRwy;
      ac.statusNote = `Lining up & waiting RWY ${targetRwy}`;
      readback = `Runway ${runwayToSpoken(targetRwy)}, line up and wait, ${ac.spokenCallsign}.`;
      break;
    }

    case 'CLEARED_TAKEOFF': {
      if (ac.phase !== 'HOLDING_SHORT' && ac.phase !== 'LINE_UP_WAIT') {
        readback = `Tower, ${ac.spokenCallsign}, unable takeoff — we are not at runway ${runwayToSpoken(targetRwy)} hold short yet.`;
        events.push({
          type: 'RADIO',
          entry: {
            speaker: 'COACH',
            callsign: ac.callsign,
            text: `${ac.callsign} must taxi to the RWY ${targetRwy} hold-short line before being cleared for takeoff.`,
            severity: 'warning',
            ruleRef: 'JO 7110.65 3-9-9',
          },
        });
        phraseologyWarningsAdded++;
        break;
      }
      if (occupants.length > 0 || shortFinalTraffic) {
        const trafficCs = occupants[0]?.callsign ?? shortFinalTraffic?.callsign ?? 'traffic';
        readback = `Tower, ${ac.spokenCallsign}, unable! Traffic ${trafficCs} on runway ${runwayToSpoken(targetRwy)}!`;
        events.push({
          type: 'RADIO',
          entry: {
            speaker: 'COACH',
            callsign: ac.callsign,
            text: `RUNWAY SEPARATION VIOLATION PREVENTED: ${trafficCs} is occupying or on short final for RWY ${targetRwy}. Wait until runway is clear.`,
            severity: 'error',
            ruleRef: 'JO 7110.65 3-9-6',
          },
        });
        phraseologyWarningsAdded++;
        break;
      }
      ac.clearedForTakeoff = true;
      ac.holdShortRunway = null;
      ac.targetRunway = targetRwy;
      ac.phase = 'TAKEOFF_ROLL';
      ac.statusNote = `Cleared for takeoff RWY ${targetRwy}`;
      readback = `Runway ${runwayToSpoken(targetRwy)}, cleared for takeoff, ${ac.spokenCallsign}.`;
      break;
    }

    case 'CLEARED_LAND': {
      if (ac.phase !== 'APPROACH' && ac.phase !== 'SHORT_FINAL') {
        readback = `Tower, ${ac.spokenCallsign} is not on approach.`;
        break;
      }
      if (occupants.length > 0) {
        const trafficCs = occupants[0].callsign;
        events.push({
          type: 'RADIO',
          entry: {
            speaker: 'COACH',
            callsign: ac.callsign,
            text: `CAUTION (Anticipated Separation): ${trafficCs} is currently on RWY ${targetRwy}. Ensure runway will be vacated before ${ac.callsign} crosses threshold, or instruct Go Around.`,
            severity: 'warning',
            ruleRef: 'JO 7110.65 3-10-6',
          },
        });
        phraseologyWarningsAdded++;
      }
      ac.clearedToLand = true;
      ac.targetRunway = targetRwy;
      ac.statusNote = `Cleared to land RWY ${targetRwy}`;
      readback = `Runway ${runwayToSpoken(targetRwy)}, cleared to land, ${ac.spokenCallsign}.`;
      break;
    }

    case 'GO_AROUND': {
      if (ac.phase !== 'APPROACH' && ac.phase !== 'SHORT_FINAL' && ac.phase !== 'LANDING_ROLL') {
        readback = `${ac.spokenCallsign} is on the ground, unable go around.`;
        break;
      }
      ac.phase = 'GO_AROUND';
      ac.clearedToLand = false;
      ac.targetSpeedKts = ac.wakeCategory === 'LIGHT' ? 85 : 165;
      ac.verticalSpeedFpm = 2000;
      ac.statusNote = 'Executing Go Around — climbing 2,000 ft';
      readback = `Going around, climbing runway heading, ${ac.spokenCallsign}.`;
      break;
    }
  }

  if (readback) {
    events.push({
      type: 'RADIO',
      entry: {
        speaker: 'PILOT',
        callsign: ac.callsign,
        text: readback,
        severity: readback.toLowerCase().includes('unable') ? 'warning' : 'success',
      },
      speakText: readback,
      voiceSeed: ac.voiceSeed,
      voicePitch: ac.voicePitch,
      voiceRate: ac.voiceRate,
    });
  }

  const updatedAircraft = aircraftList.map((item) => (item.id === ac.id ? ac : item));
  return { updatedAircraft, events, phraseologyWarningsAdded };
}

/**
 * Advances all aircraft physics, routing, hold-short logic, runway vacation, and safety monitoring by `dtSec`.
 */
export function stepSimulation(
  aircraftList: Aircraft[],
  metrics: SafetyMetrics,
  simTimeSec: number,
  dtSec: number,
  airport: AirportData,
  graph: RoutingGraph
): {
  aircraft: Aircraft[];
  metrics: SafetyMetrics;
  events: SimEvent[];
} {
  const events: SimEvent[] = [];
  const nextMetrics: SafetyMetrics = {
    ...metrics,
    activeAlerts: [],
  };

  const nextAircraft: Aircraft[] = [];

  for (const orig of aircraftList) {
    const ac: Aircraft = {
      ...orig,
      hasConflict: false,
      conflictReason: undefined,
    };

    const rwyInfo = getRunwayEndPosition(airport, ac.targetRunway || airport.activeRunway);
    const rwyDir = headingToUnitXY(rwyInfo.end.headingDeg);
    const distToThreshold = distXY(ac, rwyInfo.startXY);

    // Follow ground routing graph helper
    const followGroundRoute = (maxSpeedKts: number, stopAtHoldShort: boolean) => {
      if (ac.routeIndex >= ac.routeNodeIds.length) {
        ac.speedKts = Math.max(0, ac.speedKts - 14 * dtSec);
        return 'DONE';
      }

      const nextNode = graph.nodes.get(ac.routeNodeIds[ac.routeIndex]);
      if (!nextNode) {
        ac.routeIndex++;
        return 'MOVING';
      }

      const dist = distXY(ac, nextNode);

      // Automatic hold-short check!
      // Only stop at a hold_short node if:
      // 1) It is the final destination node for a departure taxiing out, OR
      // 2) The very next node in the route is a runway_entry (meaning the aircraft is about to cross a runway)
      const subsequentNode =
        ac.routeIndex + 1 < ac.routeNodeIds.length
          ? graph.nodes.get(ac.routeNodeIds[ac.routeIndex + 1])
          : null;
      const isAboutToEnterRunway =
        (ac.role === 'DEPARTURE' && ac.routeIndex === ac.routeNodeIds.length - 1) ||
        subsequentNode?.type === 'runway_entry';

      if (
        stopAtHoldShort &&
        isAboutToEnterRunway &&
        nextNode.type === 'hold_short' &&
        nextNode.holdShortForRunway &&
        (!ac.clearedToCrossRunway || !nextNode.holdShortForRunway.includes(ac.clearedToCrossRunway)) &&
        !ac.clearedForTakeoff &&
        !ac.linedUp
      ) {
        if (dist < 14) {
          ac.speedKts = 0;
          ac.phase = 'HOLDING_SHORT';
          const twyLabel = nextNode.taxiwayNames[0] ?? 'connector';
          const isDepartureHold = ac.role === 'DEPARTURE' && ac.routeIndex === ac.routeNodeIds.length - 1;
          ac.statusNote = isDepartureHold
            ? `Holding short RWY ${ac.targetRunway} at ${twyLabel}`
            : `Holding short RWY ${ac.targetRunway} at ${twyLabel} (request crossing)`;
          if (!ac.holdShortNotified) {
            ac.holdShortNotified = true;
            const msg = isDepartureHold
              ? `${airport.name.split(' ')[0]} Tower, ${ac.spokenCallsign} holding short runway ${ac.targetRunway} at ${taxiwayToPhonetic(twyLabel)}, ready for departure.`
              : `${airport.name.split(' ')[0]} Tower, ${ac.spokenCallsign} holding short runway ${ac.targetRunway} at ${taxiwayToPhonetic(twyLabel)}, request crossing to gate ${ac.assignedGate}.`;
            events.push({
              type: 'RADIO',
              entry: {
                speaker: 'PILOT',
                callsign: ac.callsign,
                text: msg,
                severity: 'info',
              },
              speakText: msg,
              voiceSeed: ac.voiceSeed,
              voicePitch: ac.voicePitch,
              voiceRate: ac.voiceRate,
            });
          }
          return 'HOLDING_SHORT';
        }
      }

      // Check in-trail spacing behind another ground aircraft directly ahead moving the same way (queueing)
      let blockedAhead = false;
      for (const other of aircraftList) {
        if (other.id === ac.id) continue;
        if (other.altitudeFt > airport.elevationFt + 50) continue;
        if (other.phase === 'AT_GATE' || other.phase === 'READY_TO_TAXI') continue;
        const d = distXY(ac, other);
        if (d < 85) {
          const bearingToOther = bearingXY(ac, other);
          const sameDirection = Math.abs(angleDiffDeg(ac.headingDeg, other.headingDeg)) < 75;
          if (Math.abs(angleDiffDeg(ac.headingDeg, bearingToOther)) < 42 && sameDirection) {
            blockedAhead = true;
            break;
          }
        }
      }

      const desiredBearing = bearingXY(ac, nextNode);
      const diff = angleDiffDeg(ac.headingDeg, desiredBearing);
      const maxTurnRate = 48; // deg/sec nosewheel steering
      const turnStep = Math.sign(diff) * Math.min(Math.abs(diff), maxTurnRate * dtSec);
      ac.headingDeg = normalizeHeading(ac.headingDeg + turnStep);

      let targetSpd = maxSpeedKts;
      if (blockedAhead) targetSpd = 0;
      else if (Math.abs(diff) > 35) targetSpd = Math.min(targetSpd, 8);
      else if (dist < 38 && ac.routeIndex === ac.routeNodeIds.length - 1) targetSpd = Math.min(targetSpd, 7);

      const accel = targetSpd > ac.speedKts ? 6 : 12;
      if (ac.speedKts < targetSpd) {
        ac.speedKts = Math.min(targetSpd, ac.speedKts + accel * dtSec);
      } else {
        ac.speedKts = Math.max(targetSpd, ac.speedKts - accel * dtSec);
      }

      const moveDist = ktsToMetersPerSec(ac.speedKts) * dtSec;
      const unit = headingToUnitXY(ac.headingDeg);
      ac.x += unit.x * moveDist;
      ac.y += unit.y * moveDist;

      if (dist < Math.max(10, moveDist + 5)) {
        ac.routeIndex++;
      }

      return 'MOVING';
    };

    switch (ac.phase) {
      case 'APPROACH':
      case 'SHORT_FINAL': {
        const distNm = metersToNm(distToThreshold);
        const appSpeed = ac.wakeCategory === 'LIGHT' ? 75 : ac.wakeCategory === 'HEAVY' ? 140 : 128;
        ac.targetSpeedKts = distNm < 0.8 ? appSpeed - 8 : appSpeed;
        ac.speedKts += Math.sign(ac.targetSpeedKts - ac.speedKts) * Math.min(Math.abs(ac.targetSpeedKts - ac.speedKts), 8 * dtSec);

        // Steer directly toward threshold
        const desiredHdg = bearingXY(ac, rwyInfo.startXY);
        const hdgDiff = angleDiffDeg(ac.headingDeg, desiredHdg);
        ac.headingDeg = normalizeHeading(ac.headingDeg + Math.sign(hdgDiff) * Math.min(Math.abs(hdgDiff), 12 * dtSec));

        const stepM = ktsToMetersPerSec(ac.speedKts) * dtSec;
        const unit = headingToUnitXY(ac.headingDeg);
        ac.x += unit.x * stepM;
        ac.y += unit.y * stepM;

        // 3-degree glideslope altitude
        const targetAlt = Math.max(airport.elevationFt, Math.round(airport.elevationFt + distNm * 310));
        ac.altitudeFt = targetAlt;

        if (distNm < 1.1 && ac.phase === 'APPROACH') {
          ac.phase = 'SHORT_FINAL';
          if (!ac.clearedToLand) {
            ac.statusNote = `Short final RWY ${ac.targetRunway} — NEED LANDING CLEARANCE`;
          }
        }

        // Auto Go-Around if reaching decision height without clearance or runway occupied!
        if (distNm < 0.28) {
          const occupants = getRunwayOccupants(aircraftList, airport, ac.targetRunway, ac.id);
          if (!ac.clearedToLand || occupants.length > 0) {
            ac.phase = 'GO_AROUND';
            ac.clearedToLand = false;
            ac.verticalSpeedFpm = 2000;
            ac.targetSpeedKts = ac.wakeCategory === 'LIGHT' ? 85 : 165;
            nextMetrics.missedApproaches += 1;
            nextMetrics.score = Math.max(0, nextMetrics.score - 10);
            const reason = !ac.clearedToLand
              ? 'no landing clearance received'
              : `traffic ${occupants[0].callsign} on runway`;
            ac.statusNote = `GO AROUND (${reason})`;
            const msg = `${airport.name.split(' ')[0]} Tower, ${ac.spokenCallsign} going around runway ${ac.targetRunway} — ${reason}!`;
            events.push({
              type: 'RADIO',
              entry: {
                speaker: 'PILOT',
                callsign: ac.callsign,
                text: msg,
                severity: 'error',
              },
              speakText: msg,
              voiceSeed: ac.voiceSeed,
              voicePitch: ac.voicePitch,
              voiceRate: ac.voiceRate,
            });
            nextMetrics.activeAlerts.push({
              id: `GA_${ac.id}`,
              type: 'MISSED_APPROACH',
              message: `${ac.callsign} executed missed approach (${reason})`,
              aircraftCallsigns: [ac.callsign],
              timestampSec: simTimeSec,
            });
            break;
          }
        }

        // Touchdown!
        if (distToThreshold < 55) {
          ac.phase = 'LANDING_ROLL';
          ac.altitudeFt = airport.elevationFt;
          ac.verticalSpeedFpm = 0;
          ac.headingDeg = rwyInfo.end.headingDeg;
          ac.statusNote = `Touchdown RWY ${ac.targetRunway} — rolling out`;
        }
        break;
      }

      case 'LANDING_ROLL': {
        // Decelerate along runway centerline
        const decel = ac.wakeCategory === 'LIGHT' ? 9 : 11;
        ac.speedKts = Math.max(18, ac.speedKts - decel * dtSec);
        ac.headingDeg = rwyInfo.end.headingDeg;
        const stepM = ktsToMetersPerSec(ac.speedKts) * dtSec;
        ac.x += rwyDir.x * stepM;
        ac.y += rwyDir.y * stepM;

        // Once slowed below 32 kts, exit via nearest forward runway exit toward assigned gate side
        const alongRunway =
          (ac.x - rwyInfo.startXY.x) * rwyDir.x + (ac.y - rwyInfo.startXY.y) * rwyDir.y;

        if (ac.speedKts <= 30 || alongRunway > rwyInfo.runway.lengthMeters * 0.72) {
          const gateNode = findGateNode(graph, ac.assignedGate);
          // Find nearest hold_short node on same side as gate, slightly ahead along runway
          let bestExit: { hsId: string; score: number } | null = null;
          for (const n of graph.nodes.values()) {
            if (n.type !== 'hold_short') continue;
            const nAlong =
              (n.x - rwyInfo.startXY.x) * rwyDir.x + (n.y - rwyInfo.startXY.y) * rwyDir.y;
            if (nAlong < alongRunway - 80) continue; // prefer exits ahead
            const dToAc = distXY(ac, n);
            const dToGate = gateNode ? distXY(n, gateNode) * 0.25 : 0;
            const sc = dToAc + dToGate;
            if (!bestExit || sc < bestExit.score) {
              bestExit = { hsId: n.id, score: sc };
            }
          }
          if (bestExit) {
            ac.routeNodeIds = [bestExit.hsId];
            ac.routeIndex = 0;
            ac.phase = 'VACATING_RUNWAY';
            ac.statusNote = `Vacating RWY ${ac.targetRunway}`;
          }
        }
        break;
      }

      case 'VACATING_RUNWAY': {
        const res = followGroundRoute(16, false);
        if (res === 'DONE') {
          ac.speedKts = 0;
          const nearNode = findNearestGraphNode(graph, ac);
          const exitTwy = nearNode?.taxiwayNames[0] ?? 'B';
          ac.statusNote = `Clear of RWY ${ac.targetRunway} at ${exitTwy} — Request taxi to gate ${ac.assignedGate}`;
          if (!ac.vacatedNotified) {
            ac.vacatedNotified = true;
            const msg = `${airport.name.split(' ')[0]} Ground, ${ac.spokenCallsign} clear of runway ${ac.targetRunway} at ${taxiwayToPhonetic(exitTwy)}, request taxi to gate ${ac.assignedGate}.`;
            events.push({
              type: 'RADIO',
              entry: {
                speaker: 'PILOT',
                callsign: ac.callsign,
                text: msg,
                severity: 'info',
              },
              speakText: msg,
              voiceSeed: ac.voiceSeed,
              voicePitch: ac.voicePitch,
              voiceRate: ac.voiceRate,
            });
          }
        }
        break;
      }

      case 'TAXI_IN': {
        const res = followGroundRoute(17, true);
        if (res === 'DONE') {
          ac.phase = 'AT_GATE';
          ac.speedKts = 0;
          ac.statusNote = `Parked at gate ${ac.assignedGate} (Arrival Complete)`;
          nextMetrics.arrivalsCompleted += 1;
          nextMetrics.score = Math.min(100, nextMetrics.score + 5);
          const msg = `${ac.spokenCallsign} parked at gate ${ac.assignedGate}, good day!`;
          events.push({
            type: 'RADIO',
            entry: {
              speaker: 'PILOT',
              callsign: ac.callsign,
              text: msg,
              severity: 'success',
            },
            speakText: msg,
            voiceSeed: ac.voiceSeed,
            voicePitch: ac.voicePitch,
            voiceRate: ac.voiceRate,
          });
        }
        break;
      }

      case 'TAXI_OUT': {
        const res = followGroundRoute(17, true);
        if (res === 'DONE') {
          ac.phase = 'HOLDING_SHORT';
          ac.speedKts = 0;
          ac.statusNote = `Holding short RWY ${ac.targetRunway} — Ready for takeoff`;
          if (!ac.holdShortNotified) {
            ac.holdShortNotified = true;
            const msg = `${airport.name.split(' ')[0]} Tower, ${ac.spokenCallsign} holding short runway ${ac.targetRunway}, ready for departure.`;
            events.push({
              type: 'RADIO',
              entry: {
                speaker: 'PILOT',
                callsign: ac.callsign,
                text: msg,
                severity: 'info',
              },
              speakText: msg,
              voiceSeed: ac.voiceSeed,
              voicePitch: ac.voicePitch,
              voiceRate: ac.voiceRate,
            });
          }
        }
        break;
      }

      case 'LINE_UP_WAIT': {
        // Move onto runway centerline aligned with runway heading
        const lineupPoint = {
          x: rwyInfo.startXY.x + rwyDir.x * 75,
          y: rwyInfo.startXY.y + rwyDir.y * 75,
        };
        const d = distXY(ac, lineupPoint);
        if (d > 10) {
          const desired = bearingXY(ac, lineupPoint);
          const diff = angleDiffDeg(ac.headingDeg, desired);
          ac.headingDeg = normalizeHeading(ac.headingDeg + Math.sign(diff) * Math.min(Math.abs(diff), 42 * dtSec));
          ac.speedKts = Math.min(12, d * 0.35);
          const stepM = ktsToMetersPerSec(ac.speedKts) * dtSec;
          const unit = headingToUnitXY(ac.headingDeg);
          ac.x += unit.x * stepM;
          ac.y += unit.y * stepM;
        } else {
          const diff = angleDiffDeg(ac.headingDeg, rwyInfo.end.headingDeg);
          ac.headingDeg = normalizeHeading(ac.headingDeg + Math.sign(diff) * Math.min(Math.abs(diff), 50 * dtSec));
          ac.speedKts = 0;
          ac.statusNote = `Lined up & waiting RWY ${ac.targetRunway}`;
        }
        break;
      }

      case 'TAKEOFF_ROLL': {
        // First align onto runway centerline if still at hold-short
        const proj = closestPointOnSegment(ac, rwyInfo.startXY, rwyInfo.endXY);
        if (proj.dist > 14 && ac.speedKts < 25) {
          const targetPt = {
            x: proj.point.x + rwyDir.x * 45,
            y: proj.point.y + rwyDir.y * 45,
          };
          const desired = bearingXY(ac, targetPt);
          const diff = angleDiffDeg(ac.headingDeg, desired);
          ac.headingDeg = normalizeHeading(ac.headingDeg + Math.sign(diff) * Math.min(Math.abs(diff), 48 * dtSec));
          ac.speedKts = Math.min(16, ac.speedKts + 8 * dtSec);
        } else {
          const diff = angleDiffDeg(ac.headingDeg, rwyInfo.end.headingDeg);
          ac.headingDeg = normalizeHeading(ac.headingDeg + Math.sign(diff) * Math.min(Math.abs(diff), 45 * dtSec));
          const accel = ac.wakeCategory === 'LIGHT' ? 8.5 : ac.wakeCategory === 'HEAVY' ? 5.8 : 7.2;
          ac.speedKts = Math.min(175, ac.speedKts + accel * dtSec);
        }

        const stepM = ktsToMetersPerSec(ac.speedKts) * dtSec;
        const unit = headingToUnitXY(ac.headingDeg);
        ac.x += unit.x * stepM;
        ac.y += unit.y * stepM;

        const vrKts = ac.wakeCategory === 'LIGHT' ? 62 : ac.wakeCategory === 'HEAVY' ? 142 : 128;
        if (ac.speedKts >= vrKts) {
          ac.phase = 'AIRBORNE';
          ac.verticalSpeedFpm = ac.wakeCategory === 'LIGHT' ? 900 : 2200;
          ac.statusNote = `Airborne — climbing runway heading`;
        }
        break;
      }

      case 'AIRBORNE':
      case 'GO_AROUND': {
        const climbSpd = ac.wakeCategory === 'LIGHT' ? 95 : 185;
        ac.speedKts = Math.min(climbSpd, ac.speedKts + 6 * dtSec);
        ac.altitudeFt += (ac.verticalSpeedFpm / 60) * dtSec;
        const stepM = ktsToMetersPerSec(ac.speedKts) * dtSec;
        const unit = headingToUnitXY(ac.headingDeg);
        ac.x += unit.x * stepM;
        ac.y += unit.y * stepM;

        const distFromAirportNm = metersToNm(Math.hypot(ac.x, ac.y));
        if (distFromAirportNm > 3.2) {
          if (ac.phase === 'AIRBORNE') {
            nextMetrics.departuresCompleted += 1;
            nextMetrics.score = Math.min(100, nextMetrics.score + 5);
            const msg = `${ac.spokenCallsign} passing ${Math.round(ac.altitudeFt / 100) * 100} feet, contacting Departure. Good day!`;
            events.push({
              type: 'RADIO',
              entry: {
                speaker: 'PILOT',
                callsign: ac.callsign,
                text: msg,
                severity: 'success',
              },
              speakText: msg,
              voiceSeed: ac.voiceSeed,
              voicePitch: ac.voicePitch,
              voiceRate: ac.voiceRate,
            });
          }
          // Remove departed aircraft from local frequency
          continue;
        }
        break;
      }

      case 'READY_TO_TAXI':
      case 'HOLDING_SHORT':
      case 'AT_GATE': {
        ac.speedKts = 0;
        break;
      }
    }

    // Record radar history trail every ~15m moved
    const lastTrail = ac.trail[ac.trail.length - 1];
    if (!lastTrail || distXY(lastTrail, ac) > 16) {
      ac.trail = [...ac.trail.slice(-24), { x: ac.x, y: ac.y }];
    }

    nextAircraft.push(ac);
  }

  // Safety & Separation Monitoring
  // 1. Ground separation check (< 70m between two moving/active ground aircraft)
  for (let i = 0; i < nextAircraft.length; i++) {
    for (let j = i + 1; j < nextAircraft.length; j++) {
      const a = nextAircraft[i];
      const b = nextAircraft[j];
      if (a.phase === 'AT_GATE' || b.phase === 'AT_GATE') continue;
      if (a.phase === 'READY_TO_TAXI' && b.phase === 'READY_TO_TAXI') continue;
      if (Math.abs(a.altitudeFt - b.altitudeFt) > 350) continue;

      const d = distXY(a, b);
      if (d < 68) {
        a.hasConflict = true;
        b.hasConflict = true;
        a.conflictReason = `Separation < 70m with ${b.callsign}`;
        b.conflictReason = `Separation < 70m with ${a.callsign}`;
        nextMetrics.activeAlerts.push({
          id: `SEP_${a.callsign}_${b.callsign}`,
          type: 'SEPARATION',
          message: `Surface separation alert: ${a.callsign} & ${b.callsign} (${Math.round(d)}m)`,
          aircraftCallsigns: [a.callsign, b.callsign],
          timestampSec: simTimeSec,
        });
      }
    }
  }

  // 2. Runway incursion check (2+ aircraft simultaneously on same runway surface)
  for (const rwy of airport.runways) {
    const occ = getRunwayOccupants(nextAircraft, airport, rwy.designator);
    if (occ.length >= 2) {
      for (const a of occ) {
        a.hasConflict = true;
        a.conflictReason = `RUNWAY INCURSION RWY ${rwy.designator}`;
      }
      nextMetrics.activeAlerts.push({
        id: `INC_${rwy.designator}`,
        type: 'RUNWAY_INCURSION',
        message: `RUNWAY INCURSION on RWY ${rwy.designator}: ${occ.map((o) => o.callsign).join(' & ')}`,
        aircraftCallsigns: occ.map((o) => o.callsign),
        timestampSec: simTimeSec,
      });
    }
  }

  // Increment cumulative counters when new alerts appear
  const prevAlertIds = new Set(metrics.activeAlerts.map((a) => a.id));
  for (const alert of nextMetrics.activeAlerts) {
    if (!prevAlertIds.has(alert.id)) {
      if (alert.type === 'SEPARATION') {
        nextMetrics.separationConflicts += 1;
        nextMetrics.score = Math.max(0, nextMetrics.score - 5);
      } else if (alert.type === 'RUNWAY_INCURSION') {
        nextMetrics.runwayIncursions += 1;
        nextMetrics.score = Math.max(0, nextMetrics.score - 15);
      }
    }
  }

  return { aircraft: nextAircraft, metrics: nextMetrics, events };
}

export { getAllAirportTaxiwayNames };
