import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Aircraft,
  AirportData,
  LayerVisibility,
  RadioLogEntry,
  SafetyMetrics,
} from './types/atc';
import {
  CrossCountryPlan,
  FlightMissionType,
  PILOT_LEVELS,
  PilotAircraft,
  PilotCommsEntry,
  PilotLevel,
} from './types/pilot';
import { bearingXY, geoToXY, metersToNm, xyToGeo } from './utils/geo';
import {
  loadAirportData,
  parseCustomGeoJson,
  PRESET_AIRPORTS,
} from './data/faaAirports';
import { buildRoutingGraph } from './engine/routingGraph';
import {
  applyAtcCommand,
  createInitialMetrics,
  SimEvent,
  spawnArrival,
  spawnDeparture,
  stepSimulation,
} from './engine/simulation';
import { parseAtcCommand } from './engine/phraseology';
import { radioVoice } from './engine/voiceAudio';
import {
  computeTrafficPattern,
  createInitialPilot,
  PilotSimEvent,
  stepPilotFlight,
} from './engine/pilotPattern';
import {
  getWordBankForStage,
  handlePilotTransmission,
} from './engine/pilotAtcAi';
import {
  AmbientDirectorState,
  PendingAiCommand,
  stepAmbientAiTraffic,
} from './engine/ambientTraffic';
import { TopHud } from './components/TopHud';
import { FlightStripPanel } from './components/FlightStripPanel';
import { RadarCanvas } from './components/RadarCanvas';
import { RadioCommsPanel } from './components/RadioCommsPanel';
import { CommandBar } from './components/CommandBar';
import { PilotSidebar } from './components/PilotSidebar';
import { PilotRadioLog } from './components/PilotRadioLog';
import { PilotConsole } from './components/PilotConsole';

export default function App() {
  const [mode, setMode] = useState<'PILOT' | 'ATC'>('PILOT');
  const [airport, setAirport] = useState<AirportData>(PRESET_AIRPORTS.KSAN);
  const [loadingAirport, setLoadingAirport] = useState(true);

  // Pilot Mode state
  const [pilotLevel, setPilotLevel] = useState<PilotLevel>(1);
  const [missionType, setMissionType] = useState<FlightMissionType>('PATTERN');
  const [flightPlan, setFlightPlan] = useState<CrossCountryPlan | null>(null);
  const [loadingRoute, setLoadingRoute] = useState(false);
  const [pilot, setPilot] = useState<PilotAircraft>(() =>
    createInitialPilot(PRESET_AIRPORTS.KSAN, 'PATTERN')
  );
  const [pilotLogs, setPilotLogs] = useState<PilotCommsEntry[]>([]);
  const manualTurnRef = useRef<-1 | 0 | 1>(0);
  const ambientDirectorRef = useRef<AmbientDirectorState>({
    lastActionSec: -6,
    lastSpawnSec: 0,
    busyTalking: false,
  });

  // ATC Mode + Ambient Traffic state
  const [aircraft, setAircraft] = useState<Aircraft[]>([]);
  const [selectedCallsign, setSelectedCallsign] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<SafetyMetrics>(createInitialMetrics);
  const [logs, setLogs] = useState<RadioLogEntry[]>([]);

  // Shared Sim controls
  const [simTimeSec, setSimTimeSec] = useState(0);
  const [paused, setPaused] = useState(false);
  const [simSpeed, setSimSpeed] = useState(1);
  const [muted, setMuted] = useState(false);
  const [layers, setLayers] = useState<LayerVisibility>({
    aprons: true,
    taxiways: true,
    hotspots: true,
    holdShort: true,
    labels: true,
    routingGraph: false,
    radarRings: true,
  });

  const graph = useMemo(() => buildRoutingGraph(airport), [airport]);
  const levelConfig = PILOT_LEVELS[pilotLevel];
  const patternWaypoints = useMemo(
    () => computeTrafficPattern(airport, airport.activeRunway),
    [airport]
  );

  // Keyboard steering for optional manual flight control (Left/Right or A/D)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.activeElement?.tagName === 'INPUT') return;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') manualTurnRef.current = -1;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') manualTurnRef.current = 1;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (['ArrowLeft', 'ArrowRight', 'a', 'A', 'd', 'D'].includes(e.key)) {
        manualTurnRef.current = 0;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const simRef = useRef({
    mode,
    pilot,
    pilotLevel,
    missionType,
    flightPlan,
    levelConfig,
    patternWaypoints,
    aircraft,
    metrics,
    simTimeSec,
    paused,
    simSpeed,
    airport,
    graph,
  });
  simRef.current = {
    mode,
    pilot,
    pilotLevel,
    missionType,
    flightPlan,
    levelConfig,
    patternWaypoints,
    aircraft,
    metrics,
    simTimeSec,
    paused,
    simSpeed,
    airport,
    graph,
  };

  const emitAtcEvents = useCallback((events: SimEvent[], currentSimTime: number) => {
    const newLogs: RadioLogEntry[] = [];
    for (const ev of events) {
      if (ev.entry) {
        newLogs.push({
          id: `LOG_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          simTimeSec: currentSimTime,
          ...ev.entry,
        });
      }
      if (ev.speakText) {
        radioVoice.speakPilotReadback(
          ev.speakText,
          ev.voiceSeed ?? 1,
          ev.voicePitch ?? 1.0,
          ev.voiceRate ?? 1.08
        );
      }
    }
    if (newLogs.length > 0) {
      setLogs((prev) => [...prev.slice(-120), ...newLogs]);
    }
  }, []);

  const emitPilotEvents = useCallback(
    (
      events: (PilotSimEvent & {
        isAmbient?: boolean;
        pilotVoiceSeed?: number;
        pilotPitch?: number;
        pilotRate?: number;
      })[],
      currentSimTime: number
    ) => {
      const newLogs: PilotCommsEntry[] = [];
      for (const ev of events) {
        newLogs.push({
          id: `PLOG_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          simTimeSec: currentSimTime,
          ...ev.entry,
        });
        if (ev.speakText) {
          if (ev.entry.speaker === 'AI_PILOT') {
            // Each AI pilot gets their own distinct voice & pitch!
            radioVoice.speakPilotReadback(
              ev.speakText,
              ev.pilotVoiceSeed ?? 1,
              ev.pilotPitch ?? 1.0,
              ev.pilotRate,
              true,
              ev.onSpeechComplete
            );
          } else {
            // ATC Ground & Tower always use the default/selected ATC voice!
            radioVoice.speakAtc(ev.speakText, !ev.isAmbient, ev.onSpeechComplete);
          }
        } else if (ev.onSpeechComplete) {
          ev.onSpeechComplete();
        }
      }
      if (newLogs.length > 0) {
        setPilotLogs((prev) => [...prev.slice(-100), ...newLogs]);
      }
    },
    []
  );

  const initializeSession = useCallback(
    (
      apt: AirportData,
      lvl: PilotLevel,
      targetMode: 'PILOT' | 'ATC',
      targetMission: FlightMissionType = 'PATTERN',
      plan: CrossCountryPlan | null = null
    ) => {
      const cfg = PILOT_LEVELS[lvl];
      const newPilot = createInitialPilot(apt, targetMission);
      setPilot(newPilot);
      simRef.current.pilot = newPilot;

      // Spawn ambient traffic for Levels 2 & 3 (or full ATC mode traffic)
      const initialList: Aircraft[] = [];
      const atcInitEvents: SimEvent[] = [
        {
          type: 'RADIO',
          entry: {
            speaker: 'SYSTEM',
            text: `Loaded ${apt.icao} (${apt.name}) — Active RWY ${apt.activeRunway}.`,
            severity: 'info',
          },
        },
      ];

      if (targetMode === 'ATC') {
        const dep1 = spawnDeparture(apt, initialList, 0, 'SWA89');
        initialList.push(dep1.aircraft);
        atcInitEvents.push({ ...dep1.event, speakText: undefined });

        const dep2 = spawnDeparture(apt, initialList, 0, 'DAL104');
        initialList.push(dep2.aircraft);
        atcInitEvents.push({ ...dep2.event, speakText: undefined });

        const dep3 = spawnDeparture(apt, initialList, 0, 'N172SP');
        initialList.push(dep3.aircraft);
        atcInitEvents.push({ ...dep3.event, speakText: undefined });

        const arr1 = spawnArrival(apt, initialList, 0, 'UAL412', 2.4);
        initialList.push(arr1.aircraft);
        atcInitEvents.push({ ...arr1.event, speakText: undefined });
      } else {
        // Live AI traffic for Pilot Mode (Levels 1-3) — actually moves & talks to ATC!
        ambientDirectorRef.current = { lastActionSec: -6, lastSpawnSec: 0, busyTalking: false };
        const reserved = [{ callsign: newPilot.callsign } as Aircraft];
        if (cfg.aiTrafficCount >= 1) {
          const d1 = spawnDeparture(apt, [...initialList, ...reserved], 0, 'SWA89');
          initialList.push(d1.aircraft);
        }
        if (cfg.aiTrafficCount >= 2) {
          const a1 = spawnArrival(apt, [...initialList, ...reserved], 0, 'UAL412', 2.8);
          initialList.push(a1.aircraft);
        }
        if (cfg.aiTrafficCount >= 3) {
          const d2 = spawnDeparture(apt, [...initialList, ...reserved], 0, 'DAL104');
          initialList.push(d2.aircraft);
        }
        if (cfg.aiTrafficCount >= 4) {
          const d3 = spawnDeparture(apt, [...initialList, ...reserved], 0, 'ASA318');
          initialList.push(d3.aircraft);
        }
      }

      setAircraft(initialList);
      simRef.current.aircraft = initialList;
      setSelectedCallsign(initialList[0]?.callsign ?? null);
      setMetrics(createInitialMetrics());
      setSimTimeSec(0);
      simRef.current.simTimeSec = 0;

      // Initial Pilot welcome message
      setPilotLogs([
        {
          id: `INIT_${Date.now()}`,
          simTimeSec: 0,
          speaker: 'CFI_COACH',
          text:
            targetMission === 'CROSS_COUNTRY' && plan
              ? `VFR Cross-Country filed: ${plan.originIcao} → ${plan.destAirport.icao} (${plan.distanceNm.toFixed(1)} NM, CRS ${Math.round(plan.courseDeg)}°, CRZ ${plan.cruiseAltFt} ft). Call ${apt.name.split(' ')[0]} Ground with ATIS ${apt.atisCode} for taxi!`
              : `${cfg.name} at ${apt.icao} (${apt.name}). ${cfg.description} Build your radio call below or use PTT MIC to call Ground for taxi!`,
          severity: 'info',
        },
      ]);

      setLogs([]);
      emitAtcEvents(atcInitEvents, 0);
    },
    [emitAtcEvents]
  );

  const handleSelectAirport = useCallback(
    async (icao: string) => {
      setLoadingAirport(true);
      try {
        const loaded = await loadAirportData(icao);
        setAirport(loaded);
        setMissionType('PATTERN');
        setFlightPlan(null);
        initializeSession(loaded, simRef.current.pilotLevel, simRef.current.mode, 'PATTERN', null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : `Could not load airport ${icao}.`;
        emitPilotEvents(
          [{ entry: { speaker: 'CFI_COACH', text: msg, severity: 'error' } }],
          simRef.current.simTimeSec
        );
        emitAtcEvents(
          [{ type: 'RADIO', entry: { speaker: 'SYSTEM', text: msg, severity: 'error' } }],
          simRef.current.simTimeSec
        );
      } finally {
        setLoadingAirport(false);
      }
    },
    [emitAtcEvents, emitPilotEvents, initializeSession]
  );

  useEffect(() => {
    handleSelectAirport('KSAN');
  }, [handleSelectAirport]);

  // Main animation loop
  useEffect(() => {
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsedSec = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      const s = simRef.current;
      if (!s.paused && elapsedSec > 0) {
        const dt = elapsedSec * s.simSpeed;
        const nextTime = s.simTimeSec + dt;
        simRef.current.simTimeSec = nextTime;
        setSimTimeSec(nextTime);

        if (s.mode === 'PILOT') {
          const pRes = stepPilotFlight(
            s.pilot,
            dt,
            s.airport,
            s.graph,
            s.patternWaypoints,
            s.levelConfig,
            manualTurnRef.current,
            s.flightPlan
          );

          let nextPilot = pRes.pilot;

          // Seamless cross-country handoff: switch active surface map to Destination Airport
          // while preserving exact WGS84 position of the player's aircraft!
          if (pRes.switchToDestination && s.flightPlan) {
            const destApt = s.flightPlan.destAirport;
            const currentGeo = xyToGeo({ x: nextPilot.x, y: nextPilot.y }, s.airport.center);
            const destLocalXY = geoToXY(currentGeo, destApt.center);
            const destMainTwy =
              destApt.taxiways.find((t) => !t.id.startsWith('LEAD_') && t.centerline.length >= 2)?.name ?? 'A';
            const destGate = destApt.gates[0]?.name ?? 'G1';

            nextPilot = {
              ...nextPilot,
              x: destLocalXY.x,
              y: destLocalXY.y,
              targetRunway: destApt.activeRunway,
              assignedTaxiway: destMainTwy,
              homeGateName: destGate,
              trail: [{ x: destLocalXY.x, y: destLocalXY.y }],
            };

            simRef.current.airport = destApt;
            setAirport(destApt);
            // Clear origin airport AI traffic when arriving at destination
            simRef.current.aircraft = [];
            setAircraft([]);
          }

          simRef.current.pilot = nextPilot;
          setPilot(nextPilot);
          if (pRes.events.length > 0) {
            emitPilotEvents(pRes.events, nextTime);
          }

          // Step autonomous moving AI traffic & live ATC <-> AI Pilot radio chatter!
          const aiRes = stepAmbientAiTraffic(
            s.aircraft,
            s.metrics,
            ambientDirectorRef.current,
            nextTime,
            dt,
            s.airport,
            s.graph,
            pRes.pilot,
            s.levelConfig
          );
          ambientDirectorRef.current = aiRes.director;
          simRef.current.aircraft = aiRes.aircraft;
          simRef.current.metrics = aiRes.metrics;
          setAircraft(aiRes.aircraft);
          setMetrics(aiRes.metrics);
          if (aiRes.commsEvents.length > 0) {
            emitPilotEvents(aiRes.commsEvents, nextTime);
          }

          // Realistic ATC -> AI Pilot timing: ATC speaks first while plane holds,
          // then AI pilot reads back and begins moving ONLY after ATC finishes saying "cleared"!
          if (aiRes.pendingAiCommand) {
            const cmd: PendingAiCommand = aiRes.pendingAiCommand;
            emitPilotEvents(
              [
                {
                  entry: {
                    speaker: cmd.speaker,
                    callsign: cmd.targetCallsign,
                    text: cmd.spokenAtc,
                    severity: 'info',
                  },
                  speakText: cmd.spokenAtc,
                  voiceRole: cmd.speaker === 'ATC_GROUND' ? 'GROUND' : 'TOWER',
                  isAmbient: true,
                  onSpeechComplete: () => {
                    const cur = simRef.current;
                    if (cur.mode !== 'PILOT') {
                      ambientDirectorRef.current.busyTalking = false;
                      return;
                    }
                    const parsed = parseAtcCommand(
                      cmd.commandText,
                      cur.aircraft,
                      cur.airport,
                      cmd.targetCallsign
                    );
                    const applied = applyAtcCommand(parsed, cur.aircraft, cur.airport, cur.graph);
                    simRef.current.aircraft = applied.updatedAircraft;
                    setAircraft(applied.updatedAircraft);

                    const readbackEv = applied.events.find((e) => e.entry?.speaker === 'PILOT');
                    if (readbackEv?.entry) {
                      emitPilotEvents(
                        [
                          {
                            entry: {
                              speaker: 'AI_PILOT',
                              callsign: readbackEv.entry.callsign,
                              text: readbackEv.entry.text,
                              severity: 'info',
                            },
                            speakText: readbackEv.speakText,
                            isAmbient: true,
                            pilotVoiceSeed: cmd.targetVoiceSeed,
                            pilotPitch: cmd.targetVoicePitch,
                            pilotRate: cmd.targetVoiceRate,
                            onSpeechComplete: () => {
                              ambientDirectorRef.current.busyTalking = false;
                            },
                          },
                        ],
                        cur.simTimeSec
                      );
                    } else {
                      ambientDirectorRef.current.busyTalking = false;
                    }
                  },
                },
              ],
              nextTime
            );
          }
        } else {
          const res = stepSimulation(
            s.aircraft,
            s.metrics,
            nextTime,
            dt,
            s.airport,
            s.graph
          );
          simRef.current.aircraft = res.aircraft;
          simRef.current.metrics = res.metrics;
          setAircraft(res.aircraft);
          setMetrics(res.metrics);
          if (res.events.length > 0) {
            emitAtcEvents(res.events, nextTime);
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [emitAtcEvents, emitPilotEvents]);

  const handlePilotTransmit = useCallback(
    (rawText: string) => {
      const s = simRef.current;
      const prevStage = s.pilot.stage;
      const res = handlePilotTransmission(
        rawText,
        s.pilot,
        s.airport,
        s.graph,
        s.levelConfig,
        s.flightPlan
      );

      // Realistic radio timing: if ATC is speaking a clearance that starts movement
      // (taxiing out, taking off, or taxiing to ramp), hold the plane until ATC finishes talking!
      const startsMovement =
        res.pilot.stage !== prevStage &&
        (res.pilot.stage === 'TAXIING_TO_RUNWAY' ||
          res.pilot.stage === 'TAKEOFF_ROLL' ||
          res.pilot.stage === 'TAXIING_TO_RAMP');

      const spokenAtcIdx = res.events.findIndex(
        (ev) => ev.speakText && (ev.entry.speaker === 'ATC_GROUND' || ev.entry.speaker === 'ATC_TOWER')
      );

      if (startsMovement && spokenAtcIdx !== -1) {
        const targetPilotState = res.pilot;
        const eventsWithRelease = res.events.map((ev, idx) =>
          idx === spokenAtcIdx
            ? {
                ...ev,
                onSpeechComplete: () => {
                  simRef.current.pilot = targetPilotState;
                  setPilot(targetPilotState);
                },
              }
            : ev
        );
        emitPilotEvents(eventsWithRelease, s.simTimeSec);
      } else {
        simRef.current.pilot = res.pilot;
        setPilot(res.pilot);
        if (res.events.length > 0) {
          emitPilotEvents(res.events, s.simTimeSec);
        }
      }
    },
    [emitPilotEvents]
  );

  const handleIssueAtcCommand = useCallback(
    (rawText: string) => {
      const s = simRef.current;
      emitAtcEvents(
        [{ type: 'RADIO', entry: { speaker: 'ATC', text: rawText, severity: 'info' } }],
        s.simTimeSec
      );
      const parsed = parseAtcCommand(rawText, s.aircraft, s.airport, selectedCallsign);
      if (parsed.callsign) setSelectedCallsign(parsed.callsign);

      const result = applyAtcCommand(parsed, s.aircraft, s.airport, s.graph);
      simRef.current.aircraft = result.updatedAircraft;
      setAircraft(result.updatedAircraft);
      if (result.phraseologyWarningsAdded > 0) {
        setMetrics((m) => ({
          ...m,
          phraseologyWarnings: m.phraseologyWarnings + result.phraseologyWarningsAdded,
          score: Math.max(0, m.score - result.phraseologyWarningsAdded * 2),
        }));
      }
      if (result.events.length > 0) {
        emitAtcEvents(result.events, s.simTimeSec);
      }
    },
    [emitAtcEvents, selectedCallsign]
  );

  const handleSelectLevel = (lvl: PilotLevel) => {
    setPilotLevel(lvl);
    initializeSession(airport, lvl, 'PILOT', missionType, flightPlan);
  };

  const handleSelectPatternMission = () => {
    setMissionType('PATTERN');
    setFlightPlan(null);
    initializeSession(airport, pilotLevel, 'PILOT', 'PATTERN', null);
  };

  const handlePlanCrossCountry = async (destIcaoInput: string) => {
    const cleanDest = destIcaoInput.trim().toUpperCase();
    if (cleanDest === airport.icao || cleanDest === airport.iata) {
      emitPilotEvents(
        [
          {
            entry: {
              speaker: 'CFI_COACH',
              text: `Pick a different destination airport than ${airport.icao} for a Cross-Country route!`,
              severity: 'warning',
            },
          },
        ],
        simRef.current.simTimeSec
      );
      return;
    }
    setLoadingRoute(true);
    try {
      const destAirport = await loadAirportData(cleanDest);
      const destXY = geoToXY(destAirport.center, airport.center);
      const distanceNm = Math.max(2, metersToNm(Math.hypot(destXY.x, destXY.y)));
      const courseDeg = bearingXY({ x: 0, y: 0 }, destXY);
      // VFR hemispherical cruising altitude rule (Eastbound odd+500, Westbound even+500)
      const isEastbound = courseDeg >= 0 && courseDeg < 180;
      const cruiseAltFt =
        distanceNm < 18
          ? isEastbound
            ? 3500
            : 2500
          : isEastbound
          ? 5500
          : 4500;

      const plan: CrossCountryPlan = {
        originIcao: airport.icao,
        originName: airport.name,
        originCenter: airport.center,
        destAirport,
        distanceNm,
        courseDeg,
        cruiseAltFt,
      };
      setMissionType('CROSS_COUNTRY');
      setFlightPlan(plan);
      initializeSession(airport, pilotLevel, 'PILOT', 'CROSS_COUNTRY', plan);
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Could not find destination airport ${cleanDest}.`;
      emitPilotEvents(
        [{ entry: { speaker: 'CFI_COACH', text: msg, severity: 'error' } }],
        simRef.current.simTimeSec
      );
    } finally {
      setLoadingRoute(false);
    }
  };

  const handleSetMode = (newMode: 'PILOT' | 'ATC') => {
    setMode(newMode);
    initializeSession(airport, pilotLevel, newMode, missionType, flightPlan);
  };

  const handleUploadGeoJson = async (file: File) => {
    try {
      const text = await file.text();
      const updated = parseCustomGeoJson(text, airport);
      setAirport(updated);
      initializeSession(updated, pilotLevel, mode);
    } catch (err) {
      emitPilotEvents(
        [
          {
            entry: {
              speaker: 'CFI_COACH',
              text: `Failed to parse GeoJSON: ${err instanceof Error ? err.message : 'Invalid file'}`,
              severity: 'error',
            },
          },
        ],
        simTimeSec
      );
    }
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    radioVoice.setMuted(next);
  };

  const wordBankChallenge = useMemo(
    () => getWordBankForStage(pilot, airport, levelConfig, flightPlan),
    [pilot.stage, pilot.clearedToLand, pilot.assignedTaxiway, pilot.homeGateName, pilot.missionType, airport, levelConfig, flightPlan]
  );

  const selectedAircraft = useMemo(
    () => aircraft.find((a) => a.callsign === selectedCallsign) ?? null,
    [aircraft, selectedCallsign]
  );

  return (
    <div className="h-screen w-screen flex flex-col bg-[#060a10] text-slate-100 overflow-hidden">
      <TopHud
        mode={mode}
        onSetMode={handleSetMode}
        airport={{
          ...airport,
          wind:
            mode === 'PILOT'
              ? { directionDeg: levelConfig.windDir, speedKts: levelConfig.windSpeedKts }
              : airport.wind,
        }}
        loadingAirport={loadingAirport}
        simTimeSec={simTimeSec}
        paused={paused}
        simSpeed={simSpeed}
        metrics={mode === 'PILOT' ? { ...metrics, score: pilot.score } : metrics}
        layers={layers}
        onSelectAirport={handleSelectAirport}
        onUploadGeoJson={handleUploadGeoJson}
        onTogglePause={() => setPaused((p) => !p)}
        onSetSimSpeed={(spd) => {
          setPaused(false);
          setSimSpeed(spd);
        }}
        onResetSim={() => initializeSession(airport, pilotLevel, mode, missionType, flightPlan)}
        onToggleLayer={(key) => setLayers((prev) => ({ ...prev, [key]: !prev[key] }))}
      />

      <main className="flex-1 flex min-h-0 overflow-hidden">
        {mode === 'PILOT' ? (
          <PilotSidebar
            originIcao={airport.icao}
            pilot={pilot}
            level={pilotLevel}
            missionType={missionType}
            flightPlan={flightPlan}
            loadingRoute={loadingRoute}
            onSelectLevel={handleSelectLevel}
            onSelectPatternMission={handleSelectPatternMission}
            onPlanCrossCountry={handlePlanCrossCountry}
          />
        ) : (
          <FlightStripPanel
            aircraft={aircraft}
            selectedCallsign={selectedCallsign}
            onSelectAircraft={(cs) => setSelectedCallsign(cs)}
            onSpawnArrival={() => {
              const s = simRef.current;
              const { aircraft: ac, event } = spawnArrival(s.airport, s.aircraft, s.simTimeSec, undefined, 2.6);
              setAircraft((prev) => [...prev, ac]);
              setSelectedCallsign(ac.callsign);
              emitAtcEvents([event], s.simTimeSec);
            }}
            onSpawnDeparture={() => {
              const s = simRef.current;
              const { aircraft: ac, event } = spawnDeparture(s.airport, s.aircraft, s.simTimeSec);
              setAircraft((prev) => [...prev, ac]);
              setSelectedCallsign(ac.callsign);
              emitAtcEvents([event], s.simTimeSec);
            }}
          />
        )}

        <RadarCanvas
          airport={airport}
          graph={graph}
          aircraft={aircraft}
          selectedCallsign={selectedCallsign}
          onSelectAircraft={setSelectedCallsign}
          layers={layers}
          pilot={mode === 'PILOT' ? pilot : null}
          patternWaypoints={mode === 'PILOT' && missionType === 'PATTERN' ? patternWaypoints : undefined}
          showPatternGuide={mode === 'PILOT' && missionType === 'PATTERN' && levelConfig.showPatternGuide}
          flightPlan={mode === 'PILOT' && missionType === 'CROSS_COUNTRY' ? flightPlan : null}
        />

        {mode === 'PILOT' ? (
          <PilotRadioLog
            logs={pilotLogs}
            muted={muted}
            onToggleMute={handleToggleMute}
            pilotScore={pilot.score}
            radioCallsGood={pilot.radioCallsGood}
          />
        ) : (
          <RadioCommsPanel
            logs={logs}
            metrics={metrics}
            muted={muted}
            onToggleMute={handleToggleMute}
          />
        )}
      </main>

      {mode === 'PILOT' ? (
        <PilotConsole
          challenge={wordBankChallenge}
          stageKey={`${airport.icao}_${pilot.stage}_${pilotLevel}`}
          onTransmit={handlePilotTransmit}
        />
      ) : (
        <CommandBar
          airport={airport}
          selectedAircraft={selectedAircraft}
          onIssueCommand={handleIssueAtcCommand}
        />
      )}
    </div>
  );
}
