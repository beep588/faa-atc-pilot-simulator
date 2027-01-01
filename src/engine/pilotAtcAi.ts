import { AirportData, RoutingGraph } from '../types/atc';
import {
  CrossCountryPlan,
  HintStep,
  LevelConfig,
  PilotAircraft,
  WordBankChallenge,
  WordTile,
} from '../types/pilot';
import { runwayToSpoken, taxiwayToPhonetic } from './phraseology';
import { PilotSimEvent, plotPilotTaxiToRamp, plotPilotTaxiToRunway } from './pilotPattern';

/**
 * Deterministic shuffle based on stage + level so tiles stay stable while building a call
 */
function deterministicShuffle<T>(items: T[], seedStr: string): T[] {
  const arr = [...items];
  let seed = 0;
  for (let i = 0; i < seedStr.length; i++) {
    seed = (seed * 31 + seedStr.charCodeAt(i)) >>> 0;
  }
  for (let i = arr.length - 1; i > 0; i--) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Builds shuffled drag-and-drop word tiles + 4-W Hint steps for both Pattern and Cross-Country stages.
 */
export function getWordBankForStage(
  pilot: PilotAircraft,
  airport: AirportData,
  levelConfig: LevelConfig,
  flightPlan?: CrossCountryPlan | null
): WordBankChallenge {
  const city = airport.name.split(' ')[0];
  const rwy = pilot.targetRunway;
  const oppRwy =
    airport.runways[0]?.end1.designator === rwy
      ? airport.runways[0].end2.designator
      : airport.runways[0]?.end1.designator ?? '09';
  const twyName = taxiwayToPhonetic(pilot.assignedTaxiway);
  const altTwy = twyName === 'Bravo' ? 'Charlie' : 'Bravo';
  const isXC = pilot.missionType === 'CROSS_COUNTRY' && Boolean(flightPlan);
  const destIcao = flightPlan?.destAirport.icao ?? 'KLAX';

  let tiles: WordTile[] = [];
  let hintSteps: HintStep[] = [];

  if (
    pilot.stage === 'AT_RAMP' ||
    pilot.stage === 'AWAITING_TAXI_READBACK' ||
    pilot.stage === 'TAXIING_TO_RUNWAY'
  ) {
    hintSteps =
      pilot.stage === 'AWAITING_TAXI_READBACK'
        ? [
            { label: 'Runway', guide: 'Repeat the assigned runway' },
            { label: 'Route', guide: 'Read back your assigned taxiway' },
            { label: 'Hold Short', guide: 'Mandatory hold-short readback' },
            { label: 'Who you are', guide: 'End with your callsign' },
          ]
        : [
            { label: 'Who to', guide: 'Ground Control (not Tower)' },
            { label: 'Who you are', guide: 'Your aircraft callsign' },
            { label: 'Where you are', guide: `Your ramp/gate + ATIS (${airport.atisCode})` },
            {
              label: 'What you want',
              guide: isXC
                ? `Ready to taxi for VFR departure to ${destIcao}`
                : 'Ready to taxi for left closed traffic + active runway',
            },
          ];

    tiles = [
      { id: 'f_gnd', text: `${city} Ground`, kind: 'FACILITY' },
      { id: 'cs', text: pilot.spokenCallsign, kind: 'CALLSIGN' },
      { id: 'loc_gate', text: `at ${pilot.homeGateName}`, kind: 'LOCATION' },
      { id: 'atis', text: `with ${airport.atisCode}`, kind: 'LOCATION' },
      { id: 'act_req_taxi', text: 'ready to taxi', kind: 'ACTION' },
      { id: 'act_via', text: `taxi via ${twyName}`, kind: 'ACTION' },
      { id: 'act_hs', text: `hold short of runway ${rwy}`, kind: 'ACTION' },
      { id: 'rwy', text: `runway ${rwy}`, kind: 'RUNWAY' },
      isXC
        ? { id: 'act_xc', text: `VFR to ${destIcao}`, kind: 'ACTION' }
        : { id: 'act_pat', text: 'for left closed traffic', kind: 'ACTION' },
      // Distractors
      { id: 'd_twr', text: `${city} Tower`, kind: 'FACILITY' },
      { id: 'd_rwy', text: `runway ${oppRwy}`, kind: 'RUNWAY' },
    ];
    if (levelConfig.level >= 2) {
      tiles.push(
        { id: 'd_twy', text: `via ${altTwy}`, kind: 'LOCATION' },
        { id: 'd_land', text: 'cleared to land', kind: 'ACTION' }
      );
    }
    if (levelConfig.level >= 3) {
      tiles.push(
        { id: 'd_to', text: 'cleared for takeoff', kind: 'ACTION' },
        { id: 'd_ga', text: 'going around', kind: 'ACTION' }
      );
    }
  } else if (
    pilot.stage === 'HOLDING_SHORT' ||
    pilot.stage === 'AWAITING_TAKEOFF_READBACK' ||
    pilot.stage === 'TAKEOFF_ROLL'
  ) {
    hintSteps =
      pilot.stage === 'AWAITING_TAKEOFF_READBACK'
        ? [
            { label: 'Runway', guide: 'Repeat the departure runway' },
            { label: 'Clearance', guide: 'Read back cleared for takeoff' },
            { label: 'What you’re doing', guide: isXC ? `VFR departure to ${destIcao}` : 'Left closed traffic' },
            { label: 'Who you are', guide: 'End with your callsign' },
          ]
        : [
            { label: 'Who to', guide: 'Control Tower (not Ground)' },
            { label: 'Who you are', guide: 'Your aircraft callsign' },
            { label: 'Where you are', guide: 'Holding short of the active runway' },
            {
              label: 'What you want',
              guide: isXC ? `Ready for departure to ${destIcao}` : 'Ready for takeoff + left closed traffic',
            },
          ];

    tiles = [
      { id: 'f_twr', text: `${city} Tower`, kind: 'FACILITY' },
      { id: 'cs', text: pilot.spokenCallsign, kind: 'CALLSIGN' },
      { id: 'loc_hs', text: 'holding short', kind: 'LOCATION' },
      { id: 'rwy', text: `runway ${rwy}`, kind: 'RUNWAY' },
      { id: 'act_rdy', text: 'ready for takeoff', kind: 'ACTION' },
      { id: 'act_clr_to', text: 'cleared for takeoff', kind: 'ACTION' },
      isXC
        ? { id: 'act_xc', text: `departure to ${destIcao}`, kind: 'ACTION' }
        : { id: 'act_pat', text: 'left closed traffic', kind: 'ACTION' },
      // Distractors
      { id: 'd_gnd', text: `${city} Ground`, kind: 'FACILITY' },
      { id: 'd_rwy', text: `runway ${oppRwy}`, kind: 'RUNWAY' },
      { id: 'd_dw', text: 'midfield downwind', kind: 'LOCATION' },
    ];
    if (levelConfig.level >= 2) {
      tiles.push(
        { id: 'd_land', text: 'cleared to land', kind: 'ACTION' },
        { id: 'd_ramp', text: `taxi to ${pilot.homeGateName}`, kind: 'ACTION' }
      );
    }
    if (levelConfig.level >= 3) {
      tiles.push(
        { id: 'd_pah', text: 'position and hold', kind: 'ACTION' },
        { id: 'd_clr', text: 'clear of runway', kind: 'LOCATION' }
      );
    }
  } else if (pilot.stage === 'DEPARTURE_HANDOFF' || pilot.stage === 'ENROUTE_CRUISE') {
    const cruiseAlt = flightPlan?.cruiseAltFt ?? 4500;
    hintSteps = [
      { label: 'Who to', guide: 'Departure Control' },
      { label: 'Who you are', guide: 'Your aircraft callsign' },
      { label: 'Where you are', guide: `Climbing out, requesting ${cruiseAlt} ft` },
      { label: 'What you want', guide: `VFR flight following direct ${destIcao}` },
    ];

    tiles = [
      { id: 'f_dep', text: 'Departure', kind: 'FACILITY' },
      { id: 'cs', text: pilot.spokenCallsign, kind: 'CALLSIGN' },
      { id: 'loc_clb', text: `climbing for ${cruiseAlt}`, kind: 'LOCATION' },
      { id: 'act_dir', text: `direct ${destIcao}`, kind: 'ACTION' },
      { id: 'act_ff', text: 'request VFR flight following', kind: 'ACTION' },
      // Distractors
      { id: 'd_gnd', text: `${city} Ground`, kind: 'FACILITY' },
      { id: 'd_land', text: 'cleared to land', kind: 'ACTION' },
      { id: 'd_hs', text: 'holding short', kind: 'LOCATION' },
      { id: 'd_to', text: 'ready for takeoff', kind: 'ACTION' },
    ];
  } else if (pilot.stage === 'DEST_APPROACH_HANDOFF' || pilot.stage === 'DEST_INBOUND') {
    const destCity = (flightPlan?.destAirport.name ?? airport.name).split(' ')[0];
    const destAtis = flightPlan?.destAirport.atisCode ?? airport.atisCode;
    const destRwy = flightPlan?.destAirport.activeRunway ?? rwy;
    hintSteps = [
      { label: 'Who to', guide: `${destCity} Tower` },
      { label: 'Who you are', guide: 'Your aircraft callsign' },
      { label: 'Where you are', guide: `Inbound for ${destIcao} with ${destAtis}` },
      { label: 'What you want', guide: `Full stop landing runway ${destRwy}` },
    ];

    tiles = [
      { id: 'f_dtwr', text: `${destCity} Tower`, kind: 'FACILITY' },
      { id: 'cs', text: pilot.spokenCallsign, kind: 'CALLSIGN' },
      { id: 'loc_inb', text: '3 miles inbound', kind: 'LOCATION' },
      { id: 'atis', text: `with ${destAtis}`, kind: 'LOCATION' },
      { id: 'act_fs', text: 'full stop landing', kind: 'ACTION' },
      { id: 'rwy', text: `runway ${destRwy}`, kind: 'RUNWAY' },
      // Distractors
      { id: 'd_gnd', text: `${destCity} Ground`, kind: 'FACILITY' },
      { id: 'd_dep', text: 'Departure', kind: 'FACILITY' },
      { id: 'd_to', text: 'ready for takeoff', kind: 'ACTION' },
      { id: 'd_hs', text: 'holding short', kind: 'LOCATION' },
    ];
  } else if (
    pilot.stage === 'UPWIND' ||
    pilot.stage === 'CROSSWIND' ||
    pilot.stage === 'DOWNWIND' ||
    pilot.stage === 'BASE' ||
    pilot.stage === 'FINAL' ||
    pilot.stage === 'GO_AROUND'
  ) {
    hintSteps =
      pilot.stage === 'GO_AROUND'
        ? [
            { label: 'What you’re doing', guide: 'Confirm going around' },
            { label: 'Pattern', guide: 'State left closed traffic' },
            { label: 'Who you are', guide: 'End with your callsign' },
          ]
        : pilot.clearedToLand
        ? [
            { label: 'Runway', guide: 'Repeat the landing runway' },
            { label: 'Clearance', guide: 'Read back cleared to land' },
            { label: 'Who you are', guide: 'End with your callsign' },
          ]
        : [
            { label: 'Who to', guide: 'Control Tower (not Ground)' },
            { label: 'Who you are', guide: 'Your aircraft callsign' },
            { label: 'Where you are', guide: 'Your position in the pattern + active runway' },
            { label: 'What you want', guide: 'Your landing intention (full stop)' },
          ];

    tiles = [
      { id: 'f_twr', text: `${city} Tower`, kind: 'FACILITY' },
      { id: 'cs', text: pilot.spokenCallsign, kind: 'CALLSIGN' },
      { id: 'loc_dw', text: 'midfield left downwind', kind: 'LOCATION' },
      { id: 'rwy', text: `runway ${rwy}`, kind: 'RUNWAY' },
      { id: 'act_fs', text: 'full stop', kind: 'ACTION' },
      { id: 'act_land', text: 'cleared to land', kind: 'ACTION' },
      { id: 'act_ga', text: 'going around', kind: 'ACTION' },
      { id: 'act_pat', text: 'left closed traffic', kind: 'ACTION' },
      // Distractors
      { id: 'd_gnd', text: `${city} Ground`, kind: 'FACILITY' },
      { id: 'd_rwy', text: `runway ${oppRwy}`, kind: 'RUNWAY' },
      { id: 'd_to', text: 'ready for takeoff', kind: 'ACTION' },
    ];
    if (levelConfig.level >= 2) {
      tiles.push(
        { id: 'd_taxi', text: `taxi via ${twyName}`, kind: 'ACTION' },
        { id: 'd_hs', text: 'holding short', kind: 'LOCATION' }
      );
    }
    if (levelConfig.level >= 3) {
      tiles.push(
        { id: 'd_base', text: 'right base', kind: 'LOCATION' },
        { id: 'd_ramp', text: `at ${pilot.homeGateName}`, kind: 'LOCATION' }
      );
    }
  } else {
    hintSteps = [
      { label: 'Who to', guide: 'Ground Control (not Tower)' },
      { label: 'Who you are', guide: 'Your aircraft callsign' },
      { label: 'Where you are', guide: `Clear of runway ${rwy}` },
      { label: 'What you want', guide: `Request taxi to ${pilot.homeGateName}` },
    ];
    tiles = [
      { id: 'f_gnd', text: `${city} Ground`, kind: 'FACILITY' },
      { id: 'cs', text: pilot.spokenCallsign, kind: 'CALLSIGN' },
      { id: 'loc_clr', text: `clear of runway ${rwy}`, kind: 'LOCATION' },
      { id: 'act_ramp', text: `request taxi to ${pilot.homeGateName}`, kind: 'ACTION' },
      { id: 'act_via', text: `via ${twyName}`, kind: 'LOCATION' },
      // Distractors
      { id: 'd_twr', text: `${city} Tower`, kind: 'FACILITY' },
      { id: 'd_to', text: 'ready for takeoff', kind: 'ACTION' },
      { id: 'd_dw', text: 'midfield left downwind', kind: 'LOCATION' },
      { id: 'd_rwy', text: `runway ${oppRwy}`, kind: 'RUNWAY' },
    ];
    if (levelConfig.level >= 2) {
      tiles.push({ id: 'd_ga', text: 'going around', kind: 'ACTION' });
    }
  }

  return {
    hintSteps,
    tiles: deterministicShuffle(tiles, `${airport.icao}_${pilot.stage}_${levelConfig.level}_${destIcao}`),
  };
}

/**
 * Strictly validates pilot radio phraseology and processes ATC responses
 * for both Local Traffic Pattern and Cross-Country Airport-to-Airport flights.
 */
export function handlePilotTransmission(
  rawText: string,
  prev: PilotAircraft,
  airport: AirportData,
  graph: RoutingGraph,
  levelConfig: LevelConfig,
  flightPlan?: CrossCountryPlan | null
): { pilot: PilotAircraft; events: PilotSimEvent[] } {
  const p: PilotAircraft = { ...prev };
  const events: PilotSimEvent[] = [];
  const lower = rawText.toLowerCase();
  const city = airport.name.split(' ')[0];
  const rwySpoken = runwayToSpoken(p.targetRunway);
  const twySpoken = taxiwayToPhonetic(p.assignedTaxiway);
  const isXC = p.missionType === 'CROSS_COUNTRY' && Boolean(flightPlan);

  // Log pilot's transmission
  events.push({
    entry: {
      speaker: 'PILOT',
      text: rawText,
      severity: 'info',
    },
  });

  const reject = (
    speaker: 'ATC_GROUND' | 'ATC_TOWER' | 'ATC_DEPARTURE',
    atcMsg: string,
    coachTip: string
  ) => {
    p.score = Math.max(0, p.score - 4);
    events.push({
      entry: { speaker, text: atcMsg, severity: 'warning' },
      speakText: atcMsg,
      voiceRole: speaker === 'ATC_GROUND' ? 'GROUND' : 'TOWER',
    });
    events.push({
      entry: { speaker: 'CFI_COACH', text: coachTip, severity: 'warning' },
    });
    return { pilot: p, events };
  };

  // Core FAA radio element detectors
  const hasCallsign = /172|n172|skyhawk|sierra\s*papa/i.test(lower);
  const callsGround = /\bground\b/i.test(lower);
  const callsTower = /\btower\b/i.test(lower);
  const callsDeparture = /\b(departure|approach|center|socal|tracon)\b/i.test(lower);
  const hasAtis = new RegExp(`\\b${airport.atisCode}\\b|\\binformation\\b`, 'i').test(lower);
  const hasRunwayNum = new RegExp(`\\b(runway|rwy)?\\s*${p.targetRunway.replace(/^0/, '0?')}\\b`, 'i').test(lower);
  const hasAssignedTwy = new RegExp(`\\b(${twySpoken}|${p.assignedTaxiway})\\b`, 'i').test(lower);

  // Wrong runway check
  const oppRwy =
    airport.runways[0]?.end1.designator === p.targetRunway
      ? airport.runways[0].end2.designator
      : airport.runways[0]?.end1.designator ?? '';
  if (oppRwy && new RegExp(`\\brunway\\s*${oppRwy}\\b`, 'i').test(lower)) {
    return reject(
      'ATC_TOWER',
      `${p.spokenCallsign}, negative, active runway is ${rwySpoken}. Say again.`,
      `Wrong runway! You said Runway ${oppRwy}, but the active runway is Runway ${p.targetRunway}.`
    );
  }

  // Deprecated phraseology check
  if (/position\s+and\s+hold/i.test(lower)) {
    return reject(
      'ATC_TOWER',
      `${p.spokenCallsign}, unable — use standard phraseology. Say again.`,
      'Deprecated phraseology: "Position and hold" was replaced by "Line up and wait" (FAA JO 7110.65 3-9-4).'
    );
  }

  // Every real FAA radio call must include your callsign!
  if (!hasCallsign) {
    return reject(
      p.stage === 'AT_RAMP' || p.stage === 'CLEAR_OF_RUNWAY' ? 'ATC_GROUND' : 'ATC_TOWER',
      'Aircraft calling, say callsign and repeat your request.',
      `Always include your callsign (${p.spokenCallsign} or ${p.callsign}) in every radio call!`
    );
  }

  switch (p.stage) {
    case 'AT_RAMP': {
      // Strictly reject Tower calls or wrong-stage phrases at the ramp!
      if (callsTower && !callsGround) {
        return reject(
          'ATC_TOWER',
          `${p.spokenCallsign}, you're on Tower frequency. Contact ${city} Ground on 121.9 for taxi.`,
          `At the ramp, call ${city} Ground (not Tower) to request taxi!`
        );
      }
      if (/cleared\s+to\s+land|cleared\s+for\s+takeoff|going\s+around/i.test(lower)) {
        return reject(
          'ATC_GROUND',
          `${p.spokenCallsign}, negative, you are still parked at ${p.homeGateName}. Request taxi when ready.`,
          'You included an airborne/runway clearance phrase while parked at the ramp. Request taxi from Ground.'
        );
      }
      const requestsTaxi = /\b(ready\s+to\s+taxi|request\s+taxi|taxi\s+for|taxi\s+to|taxi\s+with)\b|\btaxi\b/i.test(lower);
      if (!callsGround || !requestsTaxi) {
        return reject(
          'ATC_GROUND',
          `${p.spokenCallsign}, ${city} Ground, say intentions?`,
          `Call "${city} Ground", give your callsign, location (${p.homeGateName}), and state you are "ready to taxi".`
        );
      }
      if (levelConfig.level >= 2 && !hasAtis) {
        return reject(
          'ATC_GROUND',
          `${p.spokenCallsign}, ${city} Ground, advise you have information ${airport.atisCode}.`,
          `On Level ${levelConfig.level}, include the ATIS code ("with ${airport.atisCode}") when requesting taxi!`
        );
      }

      p.radioCallsGood++;
      const destNote = isXC && flightPlan ? ` VFR to ${flightPlan.destAirport.icao} approved,` : '';
      const msg = `${p.spokenCallsign}, ${city} Ground,${destNote} runway ${rwySpoken}, taxi via ${twySpoken}, hold short of runway ${rwySpoken}.`;
      events.push({
        entry: { speaker: 'ATC_GROUND', text: msg, severity: 'success' },
        speakText: msg,
        voiceRole: 'GROUND',
      });

      if (levelConfig.requireReadbacks) {
        p.stage = 'AWAITING_TAXI_READBACK';
        events.push({
          entry: {
            speaker: 'CFI_COACH',
            text: `Good taxi request! Now read back "taxi via ${twySpoken}, hold short of runway ${p.targetRunway}" with your callsign before moving.`,
            severity: 'info',
          },
        });
      } else {
        p.clearedToTaxi = true;
        p.routeNodeIds = plotPilotTaxiToRunway(p, airport, graph);
        p.routeIndex = 0;
        p.stage = 'TAXIING_TO_RUNWAY';
      }
      break;
    }

    case 'AWAITING_TAXI_READBACK': {
      const mentionsHoldShort = /hold\s*short/i.test(lower);
      if (!mentionsHoldShort || !hasRunwayNum) {
        p.readbacksMissed++;
        return reject(
          'ATC_GROUND',
          `${p.spokenCallsign}, verify you will hold short of runway ${rwySpoken}.`,
          `Mandatory FAA readback: You must explicitly read back "hold short of runway ${p.targetRunway}" before taxiing!`
        );
      }
      if (!hasAssignedTwy) {
        p.readbacksMissed++;
        return reject(
          'ATC_GROUND',
          `${p.spokenCallsign}, confirm taxi via ${twySpoken}, hold short of runway ${rwySpoken}.`,
          `Include your assigned taxiway ("via ${twySpoken}") in your taxi readback.`
        );
      }

      p.radioCallsGood++;
      p.clearedToTaxi = true;
      p.routeNodeIds = plotPilotTaxiToRunway(p, airport, graph);
      p.routeIndex = 0;
      p.stage = 'TAXIING_TO_RUNWAY';
      const msg = `${p.spokenCallsign}, readback correct.`;
      events.push({
        entry: { speaker: 'ATC_GROUND', text: msg, severity: 'success' },
        speakText: msg,
        voiceRole: 'GROUND',
      });
      break;
    }

    case 'HOLDING_SHORT': {
      if (callsGround && !callsTower) {
        return reject(
          'ATC_GROUND',
          `${p.spokenCallsign}, contact ${city} Tower on 118.3 when ready for departure.`,
          `At the runway hold-short line, call ${city} Tower (not Ground) for takeoff!`
        );
      }
      if (/cleared\s+for\s+takeoff/i.test(lower)) {
        return reject(
          'ATC_TOWER',
          `${p.spokenCallsign}, hold short! You are not cleared for takeoff yet — advise when ready for departure.`,
          'Don’t say "cleared for takeoff" before Tower clears you! Say "holding short, ready for takeoff".'
        );
      }
      if (/cleared\s+to\s+land|midfield\s+downwind/i.test(lower)) {
        return reject(
          'ATC_TOWER',
          `${p.spokenCallsign}, say again? Verify you are holding short runway ${rwySpoken} for departure.`,
          'You used a landing/pattern phrase while holding short for departure.'
        );
      }
      const readyDep = /\b(ready\s+for\s+takeoff|ready\s+for\s+departure|ready\s+to\s+depart|holding\s+short)\b/i.test(lower);
      if (!callsTower || !readyDep) {
        return reject(
          'ATC_TOWER',
          `${p.spokenCallsign}, ${city} Tower, advise when holding short and ready for departure runway ${rwySpoken}.`,
          `Call "${city} Tower", give your callsign, and state you are "holding short" / "ready for takeoff".`
        );
      }

      p.radioCallsGood++;
      const trafficNote =
        levelConfig.level >= 2 ? ' Caution wake turbulence.' : '';
      const clearanceType =
        isXC && flightPlan
          ? `fly runway heading, departure to ${flightPlan.destAirport.icao} approved`
          : 'make left closed traffic';
      const msg = `${p.spokenCallsign}, ${city} Tower, wind ${String(levelConfig.windDir).padStart(3, '0')} at ${levelConfig.windSpeedKts}, runway ${rwySpoken}, cleared for takeoff, ${clearanceType}.${trafficNote}`;
      events.push({
        entry: { speaker: 'ATC_TOWER', text: msg, severity: 'success' },
        speakText: msg,
        voiceRole: 'TOWER',
      });

      if (levelConfig.requireReadbacks) {
        p.stage = 'AWAITING_TAKEOFF_READBACK';
      } else {
        p.clearedForTakeoff = true;
        p.stage = 'TAKEOFF_ROLL';
      }
      break;
    }

    case 'AWAITING_TAKEOFF_READBACK': {
      if (!/cleared\s+for\s+take\s*off/i.test(lower) || !hasRunwayNum) {
        p.readbacksMissed++;
        return reject(
          'ATC_TOWER',
          `${p.spokenCallsign}, read back runway ${rwySpoken}, cleared for takeoff.`,
          `Read back "runway ${p.targetRunway}, cleared for takeoff" with your callsign before rolling!`
        );
      }
      p.radioCallsGood++;
      p.clearedForTakeoff = true;
      p.stage = 'TAKEOFF_ROLL';
      events.push({
        entry: {
          speaker: 'CFI_COACH',
          text: 'Takeoff clearance read back! Advancing throttle to full power — rolling down the runway!',
          severity: 'success',
        },
      });
      break;
    }

    case 'DEPARTURE_HANDOFF': {
      if (callsGround) {
        return reject(
          'ATC_DEPARTURE',
          `${p.spokenCallsign}, you are airborne — check in with Departure Control.`,
          'Call "Departure", give your callsign, altitude, and destination!'
        );
      }
      const mentionsClimbOrDest =
        /climbing|direct|flight\s*following|vfr/i.test(lower) ||
        (flightPlan && lower.includes(flightPlan.destAirport.icao.toLowerCase()));
      if (!callsDeparture || !mentionsClimbOrDest) {
        return reject(
          'ATC_DEPARTURE',
          `${p.spokenCallsign}, Departure, say altitude and destination.`,
          `Check in with "Departure", your callsign, climbing altitude, and destination (${flightPlan?.destAirport.icao}).`
        );
      }
      p.radioCallsGood++;
      p.contactedDeparture = true;
      p.stage = 'ENROUTE_CRUISE';
      const cruiseAlt = flightPlan?.cruiseAltFt ?? 4500;
      const destIcao = flightPlan?.destAirport.icao ?? 'destination';
      const msg = `${p.spokenCallsign}, Departure, radar contact. Climb and maintain ${cruiseAlt}, proceed direct ${destIcao}.`;
      events.push({
        entry: { speaker: 'ATC_DEPARTURE', text: msg, severity: 'success' },
        speakText: msg,
        voiceRole: 'TOWER',
      });
      break;
    }

    case 'ENROUTE_CRUISE': {
      const msg = `${p.spokenCallsign}, Departure, roger, continue direct ${flightPlan?.destAirport.icao ?? 'destination'}.`;
      events.push({
        entry: { speaker: 'ATC_DEPARTURE', text: msg, severity: 'info' },
        speakText: msg,
        voiceRole: 'TOWER',
      });
      break;
    }

    case 'DEST_APPROACH_HANDOFF':
    case 'DEST_INBOUND': {
      if (callsGround) {
        return reject(
          'ATC_TOWER',
          `${p.spokenCallsign}, contact ${city} Tower on 118.3 for landing clearance.`,
          `Call ${city} Tower (not Ground) when inbound for landing!`
        );
      }
      const mentionsInbound = /inbound|miles|full\s*stop|land|approach|straight/i.test(lower);
      if (!callsTower || !mentionsInbound) {
        return reject(
          'ATC_TOWER',
          `${p.spokenCallsign}, ${city} Tower, say position and landing intentions.`,
          `Call "${city} Tower", give your callsign, state "inbound", and request "full stop landing".`
        );
      }
      p.radioCallsGood++;
      p.contactedDestTower = true;
      p.clearedToLand = true;
      p.stage = 'DEST_INBOUND';
      const msg = `${p.spokenCallsign}, ${city} Tower, enter straight-in runway ${rwySpoken}, wind ${String(airport.wind.directionDeg).padStart(3, '0')} at ${airport.wind.speedKts}, runway ${rwySpoken}, cleared to land.`;
      events.push({
        entry: { speaker: 'ATC_TOWER', text: msg, severity: 'success' },
        speakText: msg,
        voiceRole: 'TOWER',
      });
      break;
    }

    case 'UPWIND':
    case 'CROSSWIND':
    case 'DOWNWIND':
    case 'BASE':
    case 'FINAL': {
      if (callsGround) {
        return reject(
          'ATC_TOWER',
          `${p.spokenCallsign}, stay on ${city} Tower frequency 118.3 in the pattern!`,
          'While flying the traffic pattern, talk to Tower (not Ground).'
        );
      }
      const mentionsPatternPos = /downwind|base|final|full\s*stop|inbound/i.test(lower);
      if (!p.clearedToLand) {
        if (!callsTower || !mentionsPatternPos) {
          return reject(
            'ATC_TOWER',
            `${p.spokenCallsign}, ${city} Tower, report midfield left downwind and state intentions.`,
            `Call "${city} Tower", give your callsign, position ("midfield left downwind"), and intention ("full stop").`
          );
        }
        p.radioCallsGood++;
        p.reportedDownwind = true;
        p.clearedToLand = true;
        const seqNote = levelConfig.level >= 2 ? ' Number 1, wind ' : ' Wind ';
        const msg = `${p.spokenCallsign}, ${city} Tower.${seqNote}${String(levelConfig.windDir).padStart(3, '0')} at ${levelConfig.windSpeedKts}, runway ${rwySpoken}, cleared to land.`;
        events.push({
          entry: { speaker: 'ATC_TOWER', text: msg, severity: 'success' },
          speakText: msg,
          voiceRole: 'TOWER',
        });
      } else if (/cleared\s+to\s+land/i.test(lower)) {
        p.radioCallsGood++;
        events.push({
          entry: {
            speaker: 'CFI_COACH',
            text: `Clean landing clearance readback! Keep it stabilized on final for Runway ${p.targetRunway}.`,
            severity: 'success',
          },
        });
      } else {
        const msg = `${p.spokenCallsign}, ${city} Tower, roger, continue for runway ${rwySpoken}.`;
        events.push({
          entry: { speaker: 'ATC_TOWER', text: msg, severity: 'info' },
          speakText: msg,
          voiceRole: 'TOWER',
        });
      }
      break;
    }

    case 'GO_AROUND': {
      if (!/go\s*around|going\s*around/i.test(lower)) {
        return reject(
          'ATC_TOWER',
          `${p.spokenCallsign}, confirm going around runway ${rwySpoken}!`,
          'Acknowledge Tower’s instruction by saying "going around" with your callsign.'
        );
      }
      p.radioCallsGood++;
      const msg = `${p.spokenCallsign}, roger, climb to pattern altitude and report midfield left downwind runway ${rwySpoken}.`;
      events.push({
        entry: { speaker: 'ATC_TOWER', text: msg, severity: 'success' },
        speakText: msg,
        voiceRole: 'TOWER',
      });
      break;
    }

    case 'CLEAR_OF_RUNWAY': {
      if (callsTower && !callsGround) {
        return reject(
          'ATC_TOWER',
          `${p.spokenCallsign}, you are clear of the runway — contact ${city} Ground on 121.9 for taxi to parking.`,
          `Once clear of the runway, call ${city} Ground (not Tower) to taxi back to the ramp!`
        );
      }
      const mentionsClearOrTaxi = /clear\s+of\s+(?:the\s+)?runway|vacated|taxi\s+to|request\s+taxi/i.test(lower);
      if (!callsGround || !mentionsClearOrTaxi) {
        return reject(
          'ATC_GROUND',
          `${p.spokenCallsign}, ${city} Ground, verify clear of runway ${rwySpoken} and say parking request.`,
          `Call "${city} Ground", give your callsign, state "clear of runway ${p.targetRunway}", and request taxi to ${p.homeGateName}.`
        );
      }

      p.radioCallsGood++;
      p.routeNodeIds = plotPilotTaxiToRamp(p, graph);
      p.routeIndex = 0;
      p.stage = 'TAXIING_TO_RAMP';
      const msg = `${p.spokenCallsign}, ${city} Ground, taxi to ${p.homeGateName} via ${twySpoken}.`;
      events.push({
        entry: { speaker: 'ATC_GROUND', text: msg, severity: 'success' },
        speakText: msg,
        voiceRole: 'GROUND',
      });
      break;
    }

    default: {
      const msg = `${p.spokenCallsign}, roger.`;
      events.push({
        entry: { speaker: 'ATC_TOWER', text: msg, severity: 'info' },
        speakText: msg,
        voiceRole: 'TOWER',
      });
      break;
    }
  }

  return { pilot: p, events };
}
