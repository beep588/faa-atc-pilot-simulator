import { AirportData, RoutingGraph } from '../types/atc';
import {
  CrossCountryPlan,
  FlightMissionType,
  LevelConfig,
  PatternWaypoint,
  PilotAircraft,
  PilotCommsEntry,
} from '../types/pilot';
import { getRunwayEndPosition } from '../data/faaAirports';
import {
  angleDiffDeg,
  bearingXY,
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
} from './routingGraph';

export interface PilotSimEvent {
  entry: Omit<PilotCommsEntry, 'id' | 'simTimeSec'>;
  speakText?: string;
  voiceRole?: 'GROUND' | 'TOWER';
  onSpeechComplete?: () => void;
}

/**
 * Computes a realistic FAA standard left-hand traffic pattern for the active runway
 */
export function computeTrafficPattern(
  airport: AirportData,
  runwayDesignator: string
): PatternWaypoint[] {
  const rwy = getRunwayEndPosition(airport, runwayDesignator);
  const hdg = rwy.end.headingDeg;
  const fwd = headingToUnitXY(hdg);
  const left = headingToUnitXY(normalizeHeading(hdg - 90));
  const tpa = airport.elevationFt + 1000; // 1,000 ft AGL traffic pattern altitude

  const depEnd = rwy.endXY;
  const arrThresh = rwy.startXY;
  const midRwy = {
    x: (arrThresh.x + depEnd.x) / 2,
    y: (arrThresh.y + depEnd.y) / 2,
  };

  const downwindOffsetM = nmToMeters(0.85);
  const upwindExtM = nmToMeters(0.55);
  const finalExtM = nmToMeters(0.85);

  return [
    {
      id: 'UPWIND',
      label: 'UPWIND',
      x: depEnd.x + fwd.x * upwindExtM,
      y: depEnd.y + fwd.y * upwindExtM,
      targetAltFt: airport.elevationFt + 750,
      targetSpeedKts: 80,
    },
    {
      id: 'CROSSWIND',
      label: 'CROSSWIND',
      x: depEnd.x + fwd.x * upwindExtM + left.x * downwindOffsetM,
      y: depEnd.y + fwd.y * upwindExtM + left.y * downwindOffsetM,
      targetAltFt: tpa,
      targetSpeedKts: 88,
    },
    {
      id: 'MIDFIELD_DOWNWIND',
      label: 'MIDFIELD DOWNWIND',
      x: midRwy.x + left.x * downwindOffsetM,
      y: midRwy.y + left.y * downwindOffsetM,
      targetAltFt: tpa,
      targetSpeedKts: 95,
    },
    {
      id: 'DOWNWIND_ABEAM',
      label: 'ABEAM NUMBERS',
      x: arrThresh.x - fwd.x * nmToMeters(0.45) + left.x * downwindOffsetM,
      y: arrThresh.y - fwd.y * nmToMeters(0.45) + left.y * downwindOffsetM,
      targetAltFt: airport.elevationFt + 850,
      targetSpeedKts: 82,
    },
    {
      id: 'BASE',
      label: 'LEFT BASE',
      x: arrThresh.x - fwd.x * finalExtM + left.x * (downwindOffsetM * 0.48),
      y: arrThresh.y - fwd.y * finalExtM + left.y * (downwindOffsetM * 0.48),
      targetAltFt: airport.elevationFt + 550,
      targetSpeedKts: 72,
    },
    {
      id: 'FINAL',
      label: 'FINAL',
      x: arrThresh.x - fwd.x * (finalExtM * 0.82),
      y: arrThresh.y - fwd.y * (finalExtM * 0.82),
      targetAltFt: airport.elevationFt + 320,
      targetSpeedKts: 66,
    },
    {
      id: 'THRESHOLD',
      label: `RWY ${runwayDesignator}`,
      x: arrThresh.x + fwd.x * 60,
      y: arrThresh.y + fwd.y * 60,
      targetAltFt: airport.elevationFt,
      targetSpeedKts: 58,
    },
  ];
}

export function createInitialPilot(
  airport: AirportData,
  missionType: FlightMissionType = 'PATTERN'
): PilotAircraft {
  // Spawn at a south-side gate or GA ramp so taxiway Bravo is straightforward
  const preferredGate =
    airport.gates.find((g) => g.name === 'G21' || g.name === 'G11') ??
    airport.gates[0];
  const gateXY = geoToXY(preferredGate.position, airport.center);
  const mainSouthTwy = airport.taxiways.find((t) => !t.id.startsWith('LEAD_') && t.centerline.length >= 2)?.name ?? 'B';

  return {
    callsign: 'N172SP',
    spokenCallsign: 'Skyhawk 172 Sierra Papa',
    aircraftType: 'C172',
    x: gateXY.x,
    y: gateXY.y,
    headingDeg: normalizeHeading(preferredGate.headingDeg + 180),
    speedKts: 0,
    altitudeFt: airport.elevationFt,
    verticalSpeedFpm: 0,
    stage: 'AT_RAMP',
    routeNodeIds: [],
    routeIndex: 0,
    assignedTaxiway: mainSouthTwy,
    homeGateName: preferredGate.name,
    targetRunway: airport.activeRunway,
    clearedToTaxi: false,
    clearedForTakeoff: false,
    clearedToLand: false,
    reportedDownwind: false,
    contactedDeparture: false,
    contactedDestTower: false,
    switchedToDestAirport: false,
    goAroundTriggered: false,
    missionType,
    trail: [{ x: gateXY.x, y: gateXY.y }],
    manualOverride: false,
    score: 100,
    radioCallsGood: 0,
    readbacksMissed: 0,
  };
}

export function plotPilotTaxiToRunway(
  pilot: PilotAircraft,
  airport: AirportData,
  graph: RoutingGraph
): string[] {
  const start = findNearestGraphNode(graph, pilot);
  const goal = findDepartureHoldShortNode(airport, graph, pilot.targetRunway, pilot);
  if (!start || !goal) return [];
  const route = findTaxiRoute(graph, start.id, goal.id, {
    viaTaxiways: [pilot.assignedTaxiway],
  });
  return route;
}

export function plotPilotTaxiToRamp(
  pilot: PilotAircraft,
  graph: RoutingGraph
): string[] {
  const start = findNearestGraphNode(graph, pilot);
  const goal = findGateNode(graph, pilot.homeGateName);
  if (!start || !goal) return [];
  const route = findTaxiRoute(graph, start.id, goal.id, {
    viaTaxiways: [pilot.assignedTaxiway],
  });
  if (route.length > 1 && distXY(pilot, start) < 22) {
    return route.slice(1);
  }
  return route;
}

/**
 * Steps the player's Cessna 172 through taxi, takeoff, left traffic pattern, landing, and taxi-back.
 */
export function stepPilotFlight(
  prev: PilotAircraft,
  dtSec: number,
  airport: AirportData,
  graph: RoutingGraph,
  pattern: PatternWaypoint[],
  levelConfig: LevelConfig,
  manualTurnDir: -1 | 0 | 1,
  flightPlan?: CrossCountryPlan | null
): { pilot: PilotAircraft; events: PilotSimEvent[]; switchToDestination?: boolean } {
  const p: PilotAircraft = { ...prev };
  const events: PilotSimEvent[] = [];
  let switchToDestination = false;
  const rwy = getRunwayEndPosition(airport, p.targetRunway);
  const rwyDir = headingToUnitXY(rwy.end.headingDeg);
  const towerName = `${airport.name.split(' ')[0]} Tower`;

  const flyTowardWaypoint = (wp: PatternWaypoint, maxTurnDegPerSec = 28): boolean => {
    const d = distXY(p, wp);
    const desiredHdg = bearingXY(p, wp);
    if (manualTurnDir !== 0) {
      p.headingDeg = normalizeHeading(p.headingDeg + manualTurnDir * 32 * dtSec);
    } else {
      const diff = angleDiffDeg(p.headingDeg, desiredHdg);
      p.headingDeg = normalizeHeading(
        p.headingDeg + Math.sign(diff) * Math.min(Math.abs(diff), maxTurnDegPerSec * dtSec)
      );
    }

    const spdDiff = wp.targetSpeedKts - p.speedKts;
    p.speedKts += Math.sign(spdDiff) * Math.min(Math.abs(spdDiff), 12 * dtSec);

    const altDiff = wp.targetAltFt - p.altitudeFt;
    const climbRateFpm = Math.abs(altDiff) > 25 ? Math.sign(altDiff) * 750 : 0;
    p.verticalSpeedFpm = climbRateFpm;
    p.altitudeFt = Math.max(airport.elevationFt, p.altitudeFt + (climbRateFpm / 60) * dtSec);

    const stepM = ktsToMetersPerSec(p.speedKts) * dtSec;
    const unit = headingToUnitXY(p.headingDeg);
    p.x += unit.x * stepM;
    p.y += unit.y * stepM;

    return d < 110;
  };

  const followTaxiRoute = (maxKts: number): boolean => {
    if (p.routeIndex >= p.routeNodeIds.length) {
      p.speedKts = 0;
      return true;
    }
    const nextNode = graph.nodes.get(p.routeNodeIds[p.routeIndex]);
    if (!nextNode) {
      p.routeIndex++;
      return false;
    }
    const d = distXY(p, nextNode);
    const desired = bearingXY(p, nextNode);
    const diff = angleDiffDeg(p.headingDeg, desired);
    p.headingDeg = normalizeHeading(p.headingDeg + Math.sign(diff) * Math.min(Math.abs(diff), 52 * dtSec));

    const targetSpd = Math.abs(diff) > 35 ? 9 : d < 30 && p.routeIndex === p.routeNodeIds.length - 1 ? 7 : maxKts;
    const accel = targetSpd > p.speedKts ? 7 : 12;
    p.speedKts =
      p.speedKts < targetSpd
        ? Math.min(targetSpd, p.speedKts + accel * dtSec)
        : Math.max(targetSpd, p.speedKts - accel * dtSec);

    const stepM = ktsToMetersPerSec(p.speedKts) * dtSec;
    const unit = headingToUnitXY(p.headingDeg);
    p.x += unit.x * stepM;
    p.y += unit.y * stepM;

    if (d < Math.max(11, stepM + 4)) {
      p.routeIndex++;
    }
    return p.routeIndex >= p.routeNodeIds.length;
  };

  switch (p.stage) {
    case 'TAXIING_TO_RUNWAY': {
      const arrived = followTaxiRoute(16);
      if (arrived) {
        p.stage = 'HOLDING_SHORT';
        p.speedKts = 0;
        events.push({
          entry: {
            speaker: 'CFI_COACH',
            text: `You reached the Runway ${p.targetRunway} hold-short line! Switch to Tower and call ready for departure.`,
            severity: 'info',
          },
        });
      }
      break;
    }

    case 'TAKEOFF_ROLL': {
      // Align onto runway centerline, accelerate to 60 kts, rotate!
      const lineupPt = {
        x: rwy.startXY.x + rwyDir.x * 90,
        y: rwy.startXY.y + rwyDir.y * 90,
      };
      const distLineup = distXY(p, lineupPt);
      if (distLineup > 25 && p.speedKts < 22) {
        const desired = bearingXY(p, lineupPt);
        const diff = angleDiffDeg(p.headingDeg, desired);
        p.headingDeg = normalizeHeading(p.headingDeg + Math.sign(diff) * Math.min(Math.abs(diff), 52 * dtSec));
        p.speedKts = Math.min(18, p.speedKts + 8 * dtSec);
      } else {
        const diff = angleDiffDeg(p.headingDeg, rwy.end.headingDeg);
        p.headingDeg = normalizeHeading(p.headingDeg + Math.sign(diff) * Math.min(Math.abs(diff), 45 * dtSec));
        p.speedKts = Math.min(75, p.speedKts + 9.5 * dtSec);
      }

      const stepM = ktsToMetersPerSec(p.speedKts) * dtSec;
      const unit = headingToUnitXY(p.headingDeg);
      p.x += unit.x * stepM;
      p.y += unit.y * stepM;

      if (p.speedKts >= 60) {
        p.stage = 'UPWIND';
        p.verticalSpeedFpm = 750;
        events.push({
          entry: {
            speaker: 'CFI_COACH',
            text: 'Airborne! Climbing out on Upwind leg. Left crosswind turn coming up at 700 ft AGL.',
            severity: 'success',
          },
        });
      }
      break;
    }

    case 'UPWIND': {
      if (flyTowardWaypoint(pattern[0])) {
        if (p.missionType === 'CROSS_COUNTRY' && flightPlan) {
          p.stage = 'DEPARTURE_HANDOFF';
          const msg = `${p.spokenCallsign}, ${towerName}, leaving my airspace, contact Departure on 119.6. Good day!`;
          events.push({
            entry: { speaker: 'ATC_TOWER', text: msg, severity: 'success' },
            speakText: msg,
            voiceRole: 'TOWER',
          });
          events.push({
            entry: {
              speaker: 'CFI_COACH',
              text: `Tower handed you off to Departure! Check in with Departure Control for your VFR flight to ${flightPlan.destAirport.icao}.`,
              severity: 'info',
            },
          });
        } else {
          p.stage = 'CROSSWIND';
        }
      }
      break;
    }

    case 'DEPARTURE_HANDOFF':
    case 'ENROUTE_CRUISE': {
      if (!flightPlan) break;
      const destXY = geoToXY(flightPlan.destAirport.center, airport.center);
      const distToDestNm = metersToNm(distXY(p, destXY));
      const cruiseWp: PatternWaypoint = {
        id: 'FINAL',
        label: flightPlan.destAirport.icao,
        x: destXY.x,
        y: destXY.y,
        targetAltFt: p.stage === 'ENROUTE_CRUISE' ? flightPlan.cruiseAltFt : airport.elevationFt + 1500,
        targetSpeedKts: p.stage === 'ENROUTE_CRUISE' ? 115 : 88,
      };
      flyTowardWaypoint(cruiseWp, 18);

      // Hand off to Destination Tower when within ~3.8 NM of destination (or 40% of short hops)
      const handoffDistNm = Math.min(3.8, Math.max(2.2, flightPlan.distanceNm * 0.45));
      if (distToDestNm <= handoffDistNm) {
        if (!p.switchedToDestAirport) {
          switchToDestination = true;
          p.switchedToDestAirport = true;
        }
        p.stage = 'DEST_APPROACH_HANDOFF';
        const destCity = flightPlan.destAirport.name.split(' ')[0];
        const msg = `${p.spokenCallsign}, Departure, ${flightPlan.destAirport.icao} is ${distToDestNm.toFixed(1)} miles ahead. Radar service terminated, contact ${destCity} Tower on 118.3.`;
        events.push({
          entry: { speaker: 'ATC_DEPARTURE', text: msg, severity: 'success' },
          speakText: msg,
          voiceRole: 'TOWER',
        });
        events.push({
          entry: {
            speaker: 'CFI_COACH',
            text: `Approaching ${flightPlan.destAirport.icao}! Contact ${destCity} Tower inbound for landing on Runway ${flightPlan.destAirport.activeRunway}.`,
            severity: 'info',
          },
        });
      }
      break;
    }

    case 'DEST_APPROACH_HANDOFF':
    case 'DEST_INBOUND': {
      // Fly inbound to the destination runway extended final entry point, then turn onto FINAL
      const wpFinal = pattern[5];
      const dFinal = distXY(p, wpFinal);
      flyTowardWaypoint(
        {
          ...wpFinal,
          targetAltFt: Math.max(airport.elevationFt + 450, Math.min(p.altitudeFt, airport.elevationFt + 1100)),
          targetSpeedKts: 82,
        },
        24
      );
      if (dFinal < 220) {
        p.stage = 'FINAL';
      }
      break;
    }

    case 'CROSSWIND': {
      if (flyTowardWaypoint(pattern[1])) {
        p.stage = 'DOWNWIND';
        if (!p.reportedDownwind) {
          events.push({
            entry: {
              speaker: 'CFI_COACH',
              text: `Turning Left Downwind for Runway ${p.targetRunway} at pattern altitude. Report midfield downwind to Tower to request landing clearance!`,
              severity: 'info',
            },
          });
        }
      }
      break;
    }

    case 'DOWNWIND': {
      // Fly cleanly through midfield downwind to abeam the numbers, then turn Base
      const wpAbeam = pattern[3];
      if (flyTowardWaypoint(wpAbeam)) {
        p.stage = 'BASE';
        if (!p.clearedToLand) {
          const msg = `${p.spokenCallsign}, ${towerName}, report turning base, runway ${p.targetRunway}.`;
          events.push({
            entry: { speaker: 'ATC_TOWER', text: msg, severity: 'info' },
            speakText: msg,
            voiceRole: 'TOWER',
          });
        }
      }
      break;
    }

    case 'BASE': {
      if (flyTowardWaypoint(pattern[4])) {
        p.stage = 'FINAL';
        if (!p.clearedToLand && levelConfig.level === 1) {
          // Helpful Level 1 reminder
          events.push({
            entry: {
              speaker: 'CFI_COACH',
              text: `You are turning Final for Runway ${p.targetRunway} without landing clearance! Request landing clearance now or Tower will send you around.`,
              severity: 'warning',
            },
          });
        }
      }
      break;
    }

    case 'FINAL': {
      const wpThresh = pattern[6];
      const dThreshNm = metersToNm(distXY(p, wpThresh));

      // Trigger Level 2/3 surprise Go-Around once on short final!
      if (
        !p.goAroundTriggered &&
        p.clearedToLand &&
        dThreshNm < 0.42 &&
        levelConfig.goAroundChance > 0 &&
        Math.random() < levelConfig.goAroundChance
      ) {
        p.goAroundTriggered = true;
        p.clearedToLand = false;
        p.stage = 'GO_AROUND';
        p.reportedDownwind = false;
        const msg = `${p.spokenCallsign}, GO AROUND! Traffic slow to vacate runway ${p.targetRunway}. Climb runway heading, make left closed traffic.`;
        events.push({
          entry: { speaker: 'ATC_TOWER', text: msg, severity: 'warning' },
          speakText: msg,
          voiceRole: 'TOWER',
        });
        events.push({
          entry: {
            speaker: 'CFI_COACH',
            text: 'Tower ordered a Go-Around! Acknowledge "Going around" via mic or pre-made box and fly the pattern again.',
            severity: 'warning',
          },
        });
        break;
      }

      // If reaching short final without landing clearance -> mandatory Go-Around
      if (!p.clearedToLand && dThreshNm < 0.25) {
        p.stage = 'GO_AROUND';
        p.reportedDownwind = false;
        p.score = Math.max(0, p.score - 10);
        const msg = `${p.spokenCallsign}, GO AROUND! You were not cleared to land on runway ${p.targetRunway}. Make left closed traffic.`;
        events.push({
          entry: { speaker: 'ATC_TOWER', text: msg, severity: 'error' },
          speakText: msg,
          voiceRole: 'TOWER',
        });
        break;
      }

      flyTowardWaypoint(wpThresh, 26);

      // Smooth glideslope to touchdown
      p.altitudeFt = Math.max(airport.elevationFt, airport.elevationFt + dThreshNm * 380);

      if (distXY(p, wpThresh) < 65) {
        p.stage = 'LANDING_ROLL';
        p.altitudeFt = airport.elevationFt;
        p.verticalSpeedFpm = 0;
        p.headingDeg = rwy.end.headingDeg;
        events.push({
          entry: {
            speaker: 'CFI_COACH',
            text: `Touchdown on Runway ${p.targetRunway}! Rolling out and vacating onto Taxiway ${p.assignedTaxiway}.`,
            severity: 'success',
          },
        });
      }
      break;
    }

    case 'GO_AROUND': {
      // Climb straight ahead to upwind waypoint and re-enter left traffic pattern
      if (flyTowardWaypoint(pattern[0])) {
        p.stage = 'CROSSWIND';
      }
      break;
    }

    case 'LANDING_ROLL': {
      p.speedKts = Math.max(14, p.speedKts - 11 * dtSec);
      p.headingDeg = rwy.end.headingDeg;
      const stepM = ktsToMetersPerSec(p.speedKts) * dtSec;
      p.x += rwyDir.x * stepM;
      p.y += rwyDir.y * stepM;

      const along = (p.x - rwy.startXY.x) * rwyDir.x + (p.y - rwy.startXY.y) * rwyDir.y;
      if (p.speedKts <= 18 || along > rwy.runway.lengthMeters * 0.6) {
        // Exit to nearest hold-short node on south side (toward ramp)
        const gateNode = findGateNode(graph, p.homeGateName);
        let bestExitId: string | null = null;
        let bestScore = Infinity;
        for (const n of graph.nodes.values()) {
          if (n.type !== 'hold_short') continue;
          const nAlong = (n.x - rwy.startXY.x) * rwyDir.x + (n.y - rwy.startXY.y) * rwyDir.y;
          if (nAlong < along - 80) continue;
          const sc = distXY(p, n) + (gateNode ? distXY(n, gateNode) * 0.25 : 0);
          if (sc < bestScore) {
            bestScore = sc;
            bestExitId = n.id;
          }
        }
        if (bestExitId) {
          p.routeNodeIds = [bestExitId];
          p.routeIndex = 0;
        }
        p.stage = 'CLEAR_OF_RUNWAY';
        p.speedKts = 0;
        // Snap smoothly near exit hold-short
        if (bestExitId) {
          const ex = graph.nodes.get(bestExitId)!;
          p.x = ex.x;
          p.y = ex.y;
        }
        const msg = `${p.spokenCallsign}, contact Ground on 121.9 for taxi to the ramp.`;
        events.push({
          entry: { speaker: 'ATC_TOWER', text: msg, severity: 'success' },
          speakText: msg,
          voiceRole: 'TOWER',
        });
      }
      break;
    }

    case 'TAXIING_TO_RAMP': {
      const arrived = followTaxiRoute(16);
      if (arrived) {
        p.stage = 'MISSION_COMPLETE';
        p.speedKts = 0;
        p.score = Math.min(100, p.score + 10);
        const msg = `${p.spokenCallsign}, welcome back to ${airport.icao}! Pattern complete — great flying!`;
        events.push({
          entry: { speaker: 'ATC_GROUND', text: msg, severity: 'success' },
          speakText: msg,
          voiceRole: 'GROUND',
        });
      }
      break;
    }

    default:
      p.speedKts = 0;
      break;
  }

  // Record trail
  const last = p.trail[p.trail.length - 1];
  if (!last || distXY(last, p) > 18) {
    p.trail = [...p.trail.slice(-80), { x: p.x, y: p.y }];
  }

  return { pilot: p, events, switchToDestination };
}
