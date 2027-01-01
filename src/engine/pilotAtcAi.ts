import { AirportData, RoutingGraph } from '../types/atc';
import {
  HintStep,
  LevelConfig,
  PilotAircraft,
  PremadeRadioBox,
  WordBankChallenge,
  WordTile,
} from '../types/pilot';
import { runwayToSpoken, taxiwayToPhonetic } from './phraseology';
import { PilotSimEvent, plotPilotTaxiToRamp, plotPilotTaxiToRunway } from './pilotPattern';

/**
 * Deterministic shuffle based on stage + level so tiles don't jump around on every render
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
 * Builds the shuffled drag-and-drop word tiles for the current flight stage & difficulty level.
 */
export function getWordBankForStage(
  pilot: PilotAircraft,
  airport: AirportData,
  levelConfig: LevelConfig
): WordBankChallenge {
  const city = airport.name.split(' ')[0];
  const rwy = pilot.targetRunway;
  const oppRwy =
    airport.runways[0]?.end1.designator === rwy
      ? airport.runways[0].end2.designator
      : airport.runways[0]?.end1.designator ?? '09';
  const twyName = taxiwayToPhonetic(pilot.assignedTaxiway);
  const altTwy = twyName === 'Bravo' ? 'Charlie' : 'Bravo';

  let tiles: WordTile[] = [];
  let hintSteps: HintStep[] = [];

  if (pilot.stage === 'AT_RAMP' || pilot.stage === 'AWAITING_TAXI_READBACK' || pilot.stage === 'TAXIING_TO_RUNWAY') {
    hintSteps =
      pilot.stage === 'AWAITING_TAXI_READBACK'
        ? [
            { label: 'Runway', guide: 'Repeat the assigned runway' },
            { label: 'Route', guide: 'Read back your assigned taxiway' },
            { label: 'Hold Short', guide: 'Mandatory hold-short readback' },
            { label: 'Who you are', guide: 'End with your callsign' },
          ]
        : [
            { label: 'Who to', guide: 'Ground Control' },
            { label: 'Who you are', guide: 'Your aircraft callsign' },
            { label: 'Where you are', guide: 'Your ramp/gate + ATIS letter' },
            { label: 'What you want', guide: 'Ready to taxi + pattern + active runway' },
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
      { id: 'act_pat', text: 'for left closed traffic', kind: 'ACTION' },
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
  } else if (pilot.stage === 'HOLDING_SHORT' || pilot.stage === 'AWAITING_TAKEOFF_READBACK' || pilot.stage === 'TAKEOFF_ROLL') {
    hintSteps =
      pilot.stage === 'AWAITING_TAKEOFF_READBACK'
        ? [
            { label: 'Runway', guide: 'Repeat the departure runway' },
            { label: 'Clearance', guide: 'Read back cleared for takeoff' },
            { label: 'What you’re doing', guide: 'Pattern direction (left closed traffic)' },
            { label: 'Who you are', guide: 'End with your callsign' },
          ]
        : [
            { label: 'Who to', guide: 'Control Tower' },
            { label: 'Who you are', guide: 'Your aircraft callsign' },
            { label: 'Where you are', guide: 'Holding short of the active runway' },
            { label: 'What you want', guide: 'Ready for takeoff + pattern direction' },
          ];

    tiles = [
      { id: 'f_twr', text: `${city} Tower`, kind: 'FACILITY' },
      { id: 'cs', text: pilot.spokenCallsign, kind: 'CALLSIGN' },
      { id: 'loc_hs', text: 'holding short', kind: 'LOCATION' },
      { id: 'rwy', text: `runway ${rwy}`, kind: 'RUNWAY' },
      { id: 'act_rdy', text: 'ready for takeoff', kind: 'ACTION' },
      { id: 'act_clr_to', text: 'cleared for takeoff', kind: 'ACTION' },
      { id: 'act_pat', text: 'left closed traffic', kind: 'ACTION' },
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
            { label: 'Who to', guide: 'Control Tower' },
            { label: 'Who you are', guide: 'Your aircraft callsign' },
            { label: 'Where you are', guide: 'Your position in the pattern + runway' },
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
      { label: 'Who to', guide: 'Ground Control' },
      { label: 'Who you are', guide: 'Your aircraft callsign' },
      { label: 'Where you are', guide: 'Clear of the active runway' },
      { label: 'What you want', guide: 'Request taxi back to your ramp/gate' },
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
    tiles: deterministicShuffle(tiles, `${airport.icao}_${pilot.stage}_${levelConfig.level}`),
  };
}

/**
 * Generates contextual pre-made pilot radio call boxes so the user can either speak via Mic
 * or click a pre-made box for Ground, Tower, Pattern, and Readbacks.
 */
export function getPremadeRadioBoxes(
  pilot: PilotAircraft,
  airport: AirportData,
  levelConfig: LevelConfig
): PremadeRadioBox[] {
  const city = airport.name.split(' ')[0];
  const rwy = pilot.targetRunway;
  const twyName = taxiwayToPhonetic(pilot.assignedTaxiway);
  const hl = levelConfig.highlightRecommendedBox;

  const boxes: PremadeRadioBox[] = [
    {
      id: 'req_taxi',
      label: 'Request Taxi (Ground)',
      category: 'GROUND',
      phrase: `${city} Ground, ${pilot.spokenCallsign} at ${pilot.homeGateName} with ${airport.atisCode}, ready to taxi for left closed traffic runway ${rwy}.`,
      recommended: hl && pilot.stage === 'AT_RAMP',
    },
    {
      id: 'rb_taxi',
      label: `Readback Taxi & Hold Short`,
      category: 'READBACK',
      phrase: `Runway ${rwy}, taxi via ${twyName}, hold short of runway ${rwy}, ${pilot.spokenCallsign}.`,
      recommended: hl && pilot.stage === 'AWAITING_TAXI_READBACK',
    },
    {
      id: 'req_takeoff',
      label: `Ready for Takeoff (Tower)`,
      category: 'TOWER',
      phrase: `${city} Tower, ${pilot.spokenCallsign} holding short runway ${rwy}, ready for takeoff, left closed traffic.`,
      recommended: hl && pilot.stage === 'HOLDING_SHORT',
    },
    {
      id: 'rb_takeoff',
      label: `Readback Cleared Takeoff`,
      category: 'READBACK',
      phrase: `Runway ${rwy}, cleared for takeoff, left closed traffic, ${pilot.spokenCallsign}.`,
      recommended: hl && pilot.stage === 'AWAITING_TAKEOFF_READBACK',
    },
    {
      id: 'rep_downwind',
      label: `Report Midfield Downwind`,
      category: 'PATTERN',
      phrase: `${city} Tower, ${pilot.spokenCallsign}, midfield left downwind runway ${rwy}, full stop.`,
      recommended: hl && (pilot.stage === 'DOWNWIND' || pilot.stage === 'BASE' || (pilot.stage === 'FINAL' && !pilot.clearedToLand)),
    },
    {
      id: 'rb_land',
      label: `Readback Cleared to Land`,
      category: 'READBACK',
      phrase: `Runway ${rwy}, cleared to land, ${pilot.spokenCallsign}.`,
      recommended: hl && pilot.stage === 'FINAL' && pilot.clearedToLand,
    },
    {
      id: 'rb_goaround',
      label: `Acknowledge Go-Around`,
      category: 'PATTERN',
      phrase: `Going around, runway heading, left closed traffic, ${pilot.spokenCallsign}.`,
      recommended: hl && pilot.stage === 'GO_AROUND',
    },
    {
      id: 'req_ramp',
      label: `Clear of Runway — Taxi to Ramp`,
      category: 'GROUND',
      phrase: `${city} Ground, ${pilot.spokenCallsign} clear of runway ${rwy}, request taxi to ${pilot.homeGateName}.`,
      recommended: hl && pilot.stage === 'CLEAR_OF_RUNWAY',
    },
  ];

  // Prioritize the most relevant 5–6 boxes cleanly for current stage so UI stays uncluttered
  if (pilot.stage === 'AT_RAMP' || pilot.stage === 'AWAITING_TAXI_READBACK' || pilot.stage === 'TAXIING_TO_RUNWAY') {
    return [boxes[0], boxes[1], boxes[2], boxes[7]];
  }
  if (pilot.stage === 'HOLDING_SHORT' || pilot.stage === 'AWAITING_TAKEOFF_READBACK' || pilot.stage === 'TAKEOFF_ROLL') {
    return [boxes[2], boxes[3], boxes[1], boxes[4]];
  }
  if (pilot.stage === 'UPWIND' || pilot.stage === 'CROSSWIND' || pilot.stage === 'DOWNWIND' || pilot.stage === 'BASE' || pilot.stage === 'FINAL' || pilot.stage === 'GO_AROUND') {
    return [boxes[4], boxes[5], boxes[6], boxes[7]];
  }
  return [boxes[7], boxes[0], boxes[4], boxes[5]];
}

/**
 * Processes a pilot's spoken (Mic) or clicked (Pre-made Box) radio transmission
 * and returns the updated Pilot state + AI ATC voice response + CFI coaching.
 */
export function handlePilotTransmission(
  rawText: string,
  prev: PilotAircraft,
  airport: AirportData,
  graph: RoutingGraph,
  levelConfig: LevelConfig
): { pilot: PilotAircraft; events: PilotSimEvent[] } {
  const p: PilotAircraft = { ...prev };
  const events: PilotSimEvent[] = [];
  const lower = rawText.toLowerCase();
  const city = airport.name.split(' ')[0];
  const rwySpoken = runwayToSpoken(p.targetRunway);
  const twySpoken = taxiwayToPhonetic(p.assignedTaxiway);

  // Log pilot's transmission
  events.push({
    entry: {
      speaker: 'PILOT',
      text: rawText,
      severity: 'info',
    },
  });

  // Catch distractor word-tile mistakes for harder, realistic FAA coaching!
  const oppRwy =
    airport.runways[0]?.end1.designator === p.targetRunway
      ? airport.runways[0].end2.designator
      : airport.runways[0]?.end1.designator ?? '';
  if (oppRwy && new RegExp(`\\brunway\\s*${oppRwy}\\b`, 'i').test(lower)) {
    p.score = Math.max(0, p.score - 5);
    const msg = `${p.spokenCallsign}, negative, active runway is ${rwySpoken}. Say again.`;
    events.push({
      entry: { speaker: 'ATC_TOWER', text: msg, severity: 'warning' },
      speakText: msg,
      voiceRole: 'TOWER',
    });
    events.push({
      entry: {
        speaker: 'CFI_COACH',
        text: `Watch out! You picked Runway ${oppRwy}, but the active runway is Runway ${p.targetRunway}.`,
        severity: 'warning',
      },
    });
    return { pilot: p, events };
  }
  if (/position\s+and\s+hold/i.test(lower)) {
    p.score = Math.max(0, p.score - 3);
    events.push({
      entry: {
        speaker: 'CFI_COACH',
        text: 'Deprecated phraseology! "Position and hold" was replaced by "Line up and wait" (JO 7110.65 3-9-4).',
        severity: 'warning',
      },
    });
  }

  const mentionsHoldShort = /hold\s*short/i.test(lower);
  const mentionsTaxi = /taxi|ground|ramp|gate/i.test(lower);
  const mentionsTakeoff = /take\s*off|ready|depart|holding\s*short/i.test(lower);
  const mentionsDownwind = /downwind|base|final|full\s*stop|land|touch\s*and\s*go|pattern/i.test(lower);
  const mentionsGoAround = /go\s*around|going\s*around/i.test(lower);
  const mentionsClearOfRunway = /clear\s+of\s+(?:the\s+)?runway|vacated|taxi\s+to\s+(?:ramp|gate|g\d+|ga\d+)/i.test(lower);

  switch (p.stage) {
    case 'AT_RAMP': {
      if (mentionsTaxi) {
        p.radioCallsGood++;
        const msg = `${p.spokenCallsign}, ${city} Ground, runway ${rwySpoken}, taxi via ${twySpoken}, hold short of runway ${rwySpoken}.`;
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
              text: `Read back the hold-short instruction ("hold short of runway ${p.targetRunway}") before taxiing!`,
              severity: 'info',
            },
          });
        } else {
          // Level 1 auto-starts taxi right away!
          p.clearedToTaxi = true;
          p.routeNodeIds = plotPilotTaxiToRunway(p, airport, graph);
          p.routeIndex = 0;
          p.stage = 'TAXIING_TO_RUNWAY';
        }
      } else {
        const msg = `${p.spokenCallsign}, ${city} Ground, say intentions? Request taxi to runway ${rwySpoken} when ready.`;
        events.push({
          entry: { speaker: 'ATC_GROUND', text: msg, severity: 'warning' },
          speakText: msg,
          voiceRole: 'GROUND',
        });
      }
      break;
    }

    case 'AWAITING_TAXI_READBACK': {
      if (mentionsHoldShort) {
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
      } else {
        p.readbacksMissed++;
        p.score = Math.max(0, p.score - 5);
        const msg = `${p.spokenCallsign}, verify you will hold short of runway ${rwySpoken}.`;
        events.push({
          entry: { speaker: 'ATC_GROUND', text: msg, severity: 'warning' },
          speakText: msg,
          voiceRole: 'GROUND',
        });
        events.push({
          entry: {
            speaker: 'CFI_COACH',
            text: `FAA JO 7110.65 requires pilots to read back all runway hold-short clearances! Include "hold short of runway ${p.targetRunway}".`,
            severity: 'warning',
          },
        });
      }
      break;
    }

    case 'HOLDING_SHORT': {
      if (mentionsTakeoff) {
        p.radioCallsGood++;
        const trafficNote =
          levelConfig.level >= 2 ? ' Caution wake turbulence, traffic on 4-mile final.' : '';
        const msg = `${p.spokenCallsign}, ${city} Tower, wind ${String(levelConfig.windDir).padStart(3, '0')} at ${levelConfig.windSpeedKts}, runway ${rwySpoken}, cleared for takeoff, make left closed traffic.${trafficNote}`;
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
      } else {
        const msg = `${p.spokenCallsign}, ${city} Tower, advise when ready for departure runway ${rwySpoken}.`;
        events.push({
          entry: { speaker: 'ATC_TOWER', text: msg, severity: 'warning' },
          speakText: msg,
          voiceRole: 'TOWER',
        });
      }
      break;
    }

    case 'AWAITING_TAKEOFF_READBACK': {
      if (/cleared|take\s*off|wilco|roger/i.test(lower)) {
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
      } else {
        p.readbacksMissed++;
        const msg = `${p.spokenCallsign}, confirm cleared for takeoff runway ${rwySpoken}.`;
        events.push({
          entry: { speaker: 'ATC_TOWER', text: msg, severity: 'warning' },
          speakText: msg,
          voiceRole: 'TOWER',
        });
      }
      break;
    }

    case 'UPWIND':
    case 'CROSSWIND':
    case 'DOWNWIND':
    case 'BASE':
    case 'FINAL': {
      if (mentionsDownwind && !p.clearedToLand) {
        p.radioCallsGood++;
        p.reportedDownwind = true;
        p.clearedToLand = true;
        const seqNote =
          levelConfig.level >= 2 ? ' Number 1, wind ' : ' Wind ';
        const msg = `${p.spokenCallsign}, ${city} Tower.${seqNote}${String(levelConfig.windDir).padStart(3, '0')} at ${levelConfig.windSpeedKts}, runway ${rwySpoken}, cleared to land.`;
        events.push({
          entry: { speaker: 'ATC_TOWER', text: msg, severity: 'success' },
          speakText: msg,
          voiceRole: 'TOWER',
        });
      } else if (p.clearedToLand && /cleared|land|roger|wilco/i.test(lower)) {
        p.radioCallsGood++;
        events.push({
          entry: {
            speaker: 'CFI_COACH',
            text: `Great landing clearance readback! Keep it stabilized on final for Runway ${p.targetRunway}.`,
            severity: 'success',
          },
        });
      } else {
        const msg = `${p.spokenCallsign}, ${city} Tower, roger, continue left traffic runway ${rwySpoken}.`;
        events.push({
          entry: { speaker: 'ATC_TOWER', text: msg, severity: 'info' },
          speakText: msg,
          voiceRole: 'TOWER',
        });
      }
      break;
    }

    case 'GO_AROUND': {
      if (mentionsGoAround || /roger|wilco/i.test(lower)) {
        p.radioCallsGood++;
        const msg = `${p.spokenCallsign}, roger, climb to pattern altitude and report midfield left downwind runway ${rwySpoken}.`;
        events.push({
          entry: { speaker: 'ATC_TOWER', text: msg, severity: 'success' },
          speakText: msg,
          voiceRole: 'TOWER',
        });
      }
      break;
    }

    case 'CLEAR_OF_RUNWAY': {
      if (mentionsClearOfRunway || mentionsTaxi) {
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
      } else {
        const msg = `${p.spokenCallsign}, ${city} Ground, say taxi request?`;
        events.push({
          entry: { speaker: 'ATC_GROUND', text: msg, severity: 'warning' },
          speakText: msg,
          voiceRole: 'GROUND',
        });
      }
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
