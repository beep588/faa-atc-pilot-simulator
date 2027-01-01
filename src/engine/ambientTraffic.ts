import { Aircraft, AirportData, RoutingGraph, SafetyMetrics } from '../types/atc';
import { LevelConfig, PilotAircraft } from '../types/pilot';
import { getRunwayEndPosition } from '../data/faaAirports';
import { distXY, metersToNm } from '../utils/geo';
import { parseAtcCommand } from './phraseology';
import {
  applyAtcCommand,
  getRunwayOccupants,
  spawnArrival,
  spawnDeparture,
  stepSimulation,
} from './simulation';
import { PilotSimEvent } from './pilotPattern';

export interface AmbientDirectorState {
  lastActionSec: number;
  lastSpawnSec: number;
}

/**
 * Autonomous AI ATC + AI Traffic Director for Pilot Mode:
 * - Moves all AI aircraft around the airport following real ATC clearances
 * - Emits realistic ATC <-> AI Pilot radio exchanges (ATC uses default voice, each pilot has a distinct voice)
 * - Keeps the runway safe around the player's Cessna 172!
 */
export function stepAmbientAiTraffic(
  aircraftList: Aircraft[],
  metrics: SafetyMetrics,
  director: AmbientDirectorState,
  simTimeSec: number,
  dtSec: number,
  airport: AirportData,
  graph: RoutingGraph,
  pilot: PilotAircraft,
  levelConfig: LevelConfig
): {
  aircraft: Aircraft[];
  metrics: SafetyMetrics;
  director: AmbientDirectorState;
  commsEvents: (PilotSimEvent & {
    isAmbient?: boolean;
    pilotVoiceSeed?: number;
    pilotPitch?: number;
    pilotRate?: number;
  })[];
} {
  const commsEvents: (PilotSimEvent & {
    isAmbient?: boolean;
    pilotVoiceSeed?: number;
    pilotPitch?: number;
    pilotRate?: number;
  })[] = [];

  const nextDirector: AmbientDirectorState = { ...director };

  // 1. Step physics for all AI aircraft
  const simRes = stepSimulation(aircraftList, metrics, simTimeSec, dtSec, airport, graph);
  let activeList = simRes.aircraft;

  // Forward AI pilot calls (e.g., holding short, clear of runway, parked) to the radio log & distinct pilot TTS
  for (const ev of simRes.events) {
    if (ev.entry && ev.entry.speaker === 'PILOT') {
      commsEvents.push({
        entry: {
          speaker: 'AI_PILOT',
          callsign: ev.entry.callsign,
          text: ev.entry.text,
          severity: 'info',
        },
        speakText: ev.speakText,
        isAmbient: true,
        pilotVoiceSeed: ev.voiceSeed,
        pilotPitch: ev.voicePitch,
        pilotRate: ev.voiceRate,
      });
    }
  }

  // Check if player is currently occupying or on short final for the active runway
  const rwyInfo = getRunwayEndPosition(airport, airport.activeRunway);
  const playerOnRunwayOrShortFinal =
    pilot.stage === 'TAKEOFF_ROLL' ||
    pilot.stage === 'LANDING_ROLL' ||
    (pilot.stage === 'FINAL' && metersToNm(distXY(pilot, rwyInfo.startXY)) < 1.1);

  const mainTwy =
    airport.taxiways.find((t) => !t.id.startsWith('LEAD_') && t.centerline.length >= 2)?.name ?? 'B';

  // 2. AI ATC issues clearances to waiting AI aircraft (spaced out every ~9 sim seconds so radio isn't chaotic)
  if (simTimeSec - nextDirector.lastActionSec >= 9) {
    const occupants = getRunwayOccupants(activeList, airport, airport.activeRunway);
    const runwayClear = occupants.length === 0 && !playerOnRunwayOrShortFinal;

    let cmdToIssue: { text: string; speaker: 'ATC_GROUND' | 'ATC_TOWER'; target: Aircraft } | null = null;

    // Priority 1: Clear arriving AI aircraft on approach to land if runway is clear
    const waitingArrival = activeList.find(
      (a) => (a.phase === 'APPROACH' || a.phase === 'SHORT_FINAL') && !a.clearedToLand
    );
    if (waitingArrival && runwayClear) {
      cmdToIssue = {
        text: `${waitingArrival.callsign} runway ${airport.activeRunway} cleared to land`,
        speaker: 'ATC_TOWER',
        target: waitingArrival,
      };
    }

    // Priority 2: Clear AI aircraft holding short for takeoff if runway is clear and no arrival on short final
    if (!cmdToIssue && runwayClear) {
      const arrivalClose = activeList.some(
        (a) =>
          (a.phase === 'APPROACH' || a.phase === 'SHORT_FINAL') &&
          metersToNm(distXY(a, rwyInfo.startXY)) < 1.6
      );
      const waitingDep = activeList.find((a) => a.phase === 'HOLDING_SHORT');
      if (waitingDep && !arrivalClose) {
        cmdToIssue = {
          text: `${waitingDep.callsign} runway ${airport.activeRunway} cleared for takeoff`,
          speaker: 'ATC_TOWER',
          target: waitingDep,
        };
      }
    }

    // Priority 3: Clear landed AI aircraft that vacated runway to taxi to gate
    if (!cmdToIssue) {
      const vacated = activeList.find((a) => a.phase === 'VACATING_RUNWAY' && a.vacatedNotified);
      if (vacated) {
        cmdToIssue = {
          text: `${vacated.callsign} taxi to gate ${vacated.assignedGate} via ${mainTwy}`,
          speaker: 'ATC_GROUND',
          target: vacated,
        };
      }
    }

    // Priority 4: Clear a parked AI departure at gate to taxi to active runway
    if (!cmdToIssue) {
      const readyDep = activeList.find((a) => a.phase === 'READY_TO_TAXI');
      if (readyDep) {
        cmdToIssue = {
          text: `${readyDep.callsign} taxi to runway ${airport.activeRunway} via ${mainTwy}, hold short of runway ${airport.activeRunway}`,
          speaker: 'ATC_GROUND',
          target: readyDep,
        };
      }
    }

    if (cmdToIssue) {
      nextDirector.lastActionSec = simTimeSec;
      const parsed = parseAtcCommand(cmdToIssue.text, activeList, airport, cmdToIssue.target.callsign);
      const applied = applyAtcCommand(parsed, activeList, airport, graph);
      activeList = applied.updatedAircraft;

      // Spoken ATC instruction (uses default ATC voice!)
      const spokenAtc = cmdToIssue.text.replace(
        cmdToIssue.target.callsign,
        cmdToIssue.target.spokenCallsign
      );
      commsEvents.push({
        entry: {
          speaker: cmdToIssue.speaker,
          callsign: cmdToIssue.target.callsign,
          text: spokenAtc,
          severity: 'info',
        },
        speakText: spokenAtc,
        voiceRole: cmdToIssue.speaker === 'ATC_GROUND' ? 'GROUND' : 'TOWER',
        isAmbient: true,
      });

      // Spoken AI Pilot readback (uses that pilot's distinct voice!)
      for (const ev of applied.events) {
        if (ev.entry && ev.entry.speaker === 'PILOT') {
          commsEvents.push({
            entry: {
              speaker: 'AI_PILOT',
              callsign: ev.entry.callsign,
              text: ev.entry.text,
              severity: 'info',
            },
            speakText: ev.speakText,
            isAmbient: true,
            pilotVoiceSeed: ev.voiceSeed,
            pilotPitch: ev.voicePitch,
            pilotRate: ev.voiceRate,
          });
        }
      }
    }
  }

  // 3. Remove parked arrivals after a short stay and spawn fresh AI traffic so the airport stays alive!
  const targetTrafficCount = Math.max(1, levelConfig.aiTrafficCount);
  activeList = activeList.filter(
    (a) => !(a.phase === 'AT_GATE' && simTimeSec - a.spawnTimeSec > 180)
  );

  const movingOrActive = activeList.filter((a) => a.phase !== 'AT_GATE').length;
  if (movingOrActive < targetTrafficCount && simTimeSec - nextDirector.lastSpawnSec >= 24) {
    nextDirector.lastSpawnSec = simTimeSec;
    const spawnArr = Math.random() < 0.45;
    // Exclude player's callsign N172SP from AI pool
    const withPlayerReserved: Aircraft[] = [
      ...activeList,
      { callsign: pilot.callsign } as Aircraft,
    ];
    const spawned = spawnArr
      ? spawnArrival(airport, withPlayerReserved, simTimeSec, undefined, 2.8)
      : spawnDeparture(airport, withPlayerReserved, simTimeSec);

    activeList = [...activeList, spawned.aircraft];
    if (spawned.event.entry) {
      commsEvents.push({
        entry: {
          speaker: 'AI_PILOT',
          callsign: spawned.aircraft.callsign,
          text: spawned.event.entry.text,
          severity: 'info',
        },
        speakText: spawned.event.speakText,
        isAmbient: true,
        pilotVoiceSeed: spawned.aircraft.voiceSeed,
        pilotPitch: spawned.aircraft.voicePitch,
        pilotRate: spawned.aircraft.voiceRate,
      });
    }
  }

  return {
    aircraft: activeList,
    metrics: simRes.metrics,
    director: nextDirector,
    commsEvents,
  };
}
