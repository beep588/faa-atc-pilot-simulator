import { AirportData, RoutingGraph } from '../types/atc';
import { LevelConfig, PilotAircraft, PremadeRadioBox } from '../types/pilot';
import { runwayToSpoken, taxiwayToPhonetic } from './phraseology';
import { PilotSimEvent, plotPilotTaxiToRamp, plotPilotTaxiToRunway } from './pilotPattern';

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
