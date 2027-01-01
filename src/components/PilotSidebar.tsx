import React, { useState } from 'react';
import {
  CrossCountryPlan,
  FlightMissionType,
  PILOT_LEVELS,
  PilotAircraft,
  PilotLevel,
  PilotStage,
} from '../types/pilot';
import {
  CheckCircle2,
  Circle,
  Compass,
  Gauge,
  Mountain,
  Navigation,
  Plane,
  Route,
  Trophy,
} from 'lucide-react';

interface PilotSidebarProps {
  originIcao: string;
  pilot: PilotAircraft;
  level: PilotLevel;
  missionType: FlightMissionType;
  flightPlan: CrossCountryPlan | null;
  loadingRoute: boolean;
  onSelectLevel: (level: PilotLevel) => void;
  onSelectPatternMission: () => void;
  onPlanCrossCountry: (destIcao: string) => void;
}

const PATTERN_ORDER: PilotStage[] = [
  'AT_RAMP',
  'AWAITING_TAXI_READBACK',
  'TAXIING_TO_RUNWAY',
  'HOLDING_SHORT',
  'AWAITING_TAKEOFF_READBACK',
  'TAKEOFF_ROLL',
  'UPWIND',
  'CROSSWIND',
  'DOWNWIND',
  'BASE',
  'FINAL',
  'LANDING_ROLL',
  'CLEAR_OF_RUNWAY',
  'TAXIING_TO_RAMP',
  'MISSION_COMPLETE',
];

const XC_ORDER: PilotStage[] = [
  'AT_RAMP',
  'AWAITING_TAXI_READBACK',
  'TAXIING_TO_RUNWAY',
  'HOLDING_SHORT',
  'AWAITING_TAKEOFF_READBACK',
  'TAKEOFF_ROLL',
  'UPWIND',
  'DEPARTURE_HANDOFF',
  'ENROUTE_CRUISE',
  'DEST_APPROACH_HANDOFF',
  'DEST_INBOUND',
  'FINAL',
  'LANDING_ROLL',
  'CLEAR_OF_RUNWAY',
  'TAXIING_TO_RAMP',
  'MISSION_COMPLETE',
];

export const PilotSidebar: React.FC<PilotSidebarProps> = ({
  originIcao,
  pilot,
  level,
  missionType,
  flightPlan,
  loadingRoute,
  onSelectLevel,
  onSelectPatternMission,
  onPlanCrossCountry,
}) => {
  const [destInput, setDestInput] = useState('');

  const quickDests =
    originIcao === 'KSAN'
      ? ['KMYF', 'KCRQ', 'KLAX']
      : originIcao === 'KLAX'
      ? ['KSMO', 'KSAN', 'KVNY']
      : originIcao === 'KJFK'
      ? ['KLGA', 'KEWR', 'KBOS']
      : ['KSAN', 'KLAX', 'KDEN'];

  const handlePlanSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (destInput.trim().length >= 3) {
      onPlanCrossCountry(destInput.trim().toUpperCase());
      setDestInput('');
    }
  };

  const isXC = missionType === 'CROSS_COUNTRY' && Boolean(flightPlan);
  const order = isXC ? XC_ORDER : PATTERN_ORDER;
  const stageIdx = order.indexOf(pilot.stage === 'GO_AROUND' ? 'UPWIND' : pilot.stage);

  const checklist = isXC && flightPlan
    ? [
        {
          label: `1. ${flightPlan.originIcao} Ground — Taxi`,
          done: stageIdx >= order.indexOf('HOLDING_SHORT'),
          active: stageIdx <= order.indexOf('TAXIING_TO_RUNWAY'),
        },
        {
          label: `2. ${flightPlan.originIcao} Tower — Takeoff`,
          done: stageIdx >= order.indexOf('UPWIND'),
          active:
            pilot.stage === 'HOLDING_SHORT' ||
            pilot.stage === 'AWAITING_TAKEOFF_READBACK' ||
            pilot.stage === 'TAKEOFF_ROLL',
        },
        {
          label: `3. Departure — Cruise ${flightPlan.cruiseAltFt}ft`,
          done: stageIdx >= order.indexOf('DEST_APPROACH_HANDOFF'),
          active:
            pilot.stage === 'UPWIND' ||
            pilot.stage === 'DEPARTURE_HANDOFF' ||
            pilot.stage === 'ENROUTE_CRUISE',
        },
        {
          label: `4. ${flightPlan.destAirport.icao} Tower — Land`,
          done: stageIdx >= order.indexOf('CLEAR_OF_RUNWAY'),
          active:
            pilot.stage === 'DEST_APPROACH_HANDOFF' ||
            pilot.stage === 'DEST_INBOUND' ||
            pilot.stage === 'FINAL' ||
            pilot.stage === 'LANDING_ROLL',
        },
        {
          label: `5. ${flightPlan.destAirport.icao} Ground — Park`,
          done: pilot.stage === 'MISSION_COMPLETE',
          active: pilot.stage === 'CLEAR_OF_RUNWAY' || pilot.stage === 'TAXIING_TO_RAMP',
        },
      ]
    : [
        {
          label: '1. Call Ground & Taxi to Runway',
          done: stageIdx >= order.indexOf('HOLDING_SHORT'),
          active: stageIdx <= order.indexOf('TAXIING_TO_RUNWAY'),
        },
        {
          label: '2. Call Tower & Take Off',
          done: stageIdx >= order.indexOf('UPWIND'),
          active:
            pilot.stage === 'HOLDING_SHORT' ||
            pilot.stage === 'AWAITING_TAKEOFF_READBACK' ||
            pilot.stage === 'TAKEOFF_ROLL',
        },
        {
          label: '3. Fly Pattern & Report Downwind',
          done: pilot.clearedToLand || stageIdx >= order.indexOf('LANDING_ROLL'),
          active:
            pilot.stage === 'UPWIND' ||
            pilot.stage === 'CROSSWIND' ||
            pilot.stage === 'DOWNWIND' ||
            pilot.stage === 'BASE' ||
            pilot.stage === 'GO_AROUND',
        },
        {
          label: '4. Land & Vacate Runway',
          done: stageIdx >= order.indexOf('CLEAR_OF_RUNWAY'),
          active: pilot.stage === 'FINAL' || pilot.stage === 'LANDING_ROLL',
        },
        {
          label: '5. Taxi Back to Ramp',
          done: pilot.stage === 'MISSION_COMPLETE',
          active: pilot.stage === 'CLEAR_OF_RUNWAY' || pilot.stage === 'TAXIING_TO_RAMP',
        },
      ];

  return (
    <aside className="w-64 xl:w-72 shrink-0 bg-[#090f18] border-r border-slate-800/90 flex flex-col overflow-y-auto p-2.5 space-y-2.5">
      {/* Flight Route Planner (Pattern vs Cross-Country A -> B) */}
      <div className="rounded-lg bg-slate-950/90 border border-slate-800 p-2 space-y-2">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1 text-[10px] font-mono-atc font-bold tracking-wider text-fuchsia-300 uppercase">
            <Route className="w-3 h-3" /> Flight Plan
          </span>
          <div className="flex bg-slate-900 rounded p-0.5 border border-slate-800">
            <button
              onClick={onSelectPatternMission}
              className={`px-1.5 py-0.5 rounded text-[9px] font-mono-atc font-bold transition ${
                missionType === 'PATTERN'
                  ? 'bg-cyan-500/25 text-cyan-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              PATTERN
            </button>
            <button
              onClick={() => onPlanCrossCountry(quickDests[0])}
              className={`px-1.5 py-0.5 rounded text-[9px] font-mono-atc font-bold transition ${
                missionType === 'CROSS_COUNTRY'
                  ? 'bg-fuchsia-500/25 text-fuchsia-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              A → B ROUTE
            </button>
          </div>
        </div>

        {/* Plan Route to Any Destination Airport */}
        <form onSubmit={handlePlanSubmit} className="flex items-center gap-1">
          <span className="text-[10px] font-mono-atc text-slate-400 shrink-0">
            {flightPlan?.originIcao ?? originIcao} →
          </span>
          <input
            type="text"
            value={destInput}
            onChange={(e) => setDestInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
            placeholder="Dest (KLAX)"
            maxLength={4}
            disabled={loadingRoute}
            className="flex-1 min-w-0 px-2 py-1 rounded bg-slate-900 border border-slate-700 text-[11px] font-mono-atc text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-fuchsia-400"
          />
          <button
            type="submit"
            disabled={loadingRoute || destInput.trim().length < 3}
            className="px-2 py-1 rounded bg-fuchsia-500/20 hover:bg-fuchsia-500/35 disabled:opacity-40 border border-fuchsia-400/50 text-[10px] font-mono-atc font-bold text-fuchsia-200 transition shrink-0"
          >
            {loadingRoute ? '...' : 'PLAN'}
          </button>
        </form>

        {/* Quick Nearby Destination Chips */}
        <div className="flex items-center gap-1 flex-wrap">
          <span className="text-[9px] font-mono-atc text-slate-500">QUICK:</span>
          {quickDests.map((code) => (
            <button
              key={code}
              type="button"
              disabled={loadingRoute}
              onClick={() => onPlanCrossCountry(code)}
              className={`px-1.5 py-0.5 rounded text-[9px] font-mono-atc font-semibold border transition ${
                flightPlan?.destAirport.icao === code
                  ? 'bg-fuchsia-500/25 border-fuchsia-400/60 text-fuchsia-200'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-fuchsia-300'
              }`}
            >
              {code}
            </button>
          ))}
        </div>

        {/* Active Cross-Country Route Telemetry */}
        {isXC && flightPlan && (
          <div className="rounded bg-fuchsia-950/35 border border-fuchsia-500/35 px-2 py-1.5 font-mono-atc text-[10px] space-y-0.5">
            <div className="flex items-center justify-between text-fuchsia-200 font-bold">
              <span className="flex items-center gap-1">
                <Navigation className="w-3 h-3" />
                {flightPlan.originIcao} → {flightPlan.destAirport.icao}
              </span>
              <span>{flightPlan.distanceNm.toFixed(1)} NM</span>
            </div>
            <div className="flex items-center justify-between text-slate-400 text-[9px]">
              <span>CRS {String(Math.round(flightPlan.courseDeg)).padStart(3, '0')}°</span>
              <span>CRZ {flightPlan.cruiseAltFt} FT</span>
              <span>RWY {flightPlan.destAirport.activeRunway}</span>
            </div>
          </div>
        )}
      </div>

      {/* 3-Level Selector */}
      <div>
        <div className="text-[10px] font-mono-atc font-bold tracking-wider text-slate-400 uppercase mb-1">
          Difficulty Level
        </div>
        <div className="grid grid-cols-3 gap-1">
          {([1, 2, 3] as PilotLevel[]).map((lvl) => {
            const cfg = PILOT_LEVELS[lvl];
            const active = level === lvl;
            return (
              <button
                key={lvl}
                onClick={() => onSelectLevel(lvl)}
                className={`p-1.5 rounded-lg border text-center transition ${
                  active
                    ? 'bg-cyan-950/60 border-cyan-400/80 shadow-[0_0_10px_rgba(34,211,238,0.16)]'
                    : 'bg-slate-900/75 border-slate-800 hover:border-slate-700'
                }`}
                title={cfg.description}
              >
                <div
                  className={`text-[10px] font-mono-atc font-bold ${
                    lvl === 1 ? 'text-emerald-300' : lvl === 2 ? 'text-amber-300' : 'text-rose-300'
                  }`}
                >
                  LVL {lvl}
                </div>
                <div className="text-[9px] text-slate-400 truncate">
                  {lvl === 1 ? 'Solo' : lvl === 2 ? 'Busy' : 'Pro'}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Cockpit Instruments */}
      <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-2 space-y-1.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Plane className="w-3.5 h-3.5 text-yellow-400" />
            <span className="font-mono-atc text-xs font-bold text-yellow-300">
              {pilot.callsign}
            </span>
          </div>
          <span className="text-[9px] font-mono-atc px-1.5 py-0.5 rounded bg-yellow-400/15 text-yellow-200 border border-yellow-400/30 truncate max-w-[130px]">
            {pilot.stage.replace(/_/g, ' ')}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5 font-mono-atc text-center">
          <div className="rounded bg-slate-900 border border-slate-800 py-1">
            <Gauge className="w-3 h-3 text-cyan-400 mx-auto mb-0.5" />
            <div className="text-xs font-bold text-slate-100">{Math.round(pilot.speedKts)}</div>
            <div className="text-[8px] text-slate-400">IAS KT</div>
          </div>
          <div className="rounded bg-slate-900 border border-slate-800 py-1">
            <Mountain className="w-3 h-3 text-emerald-400 mx-auto mb-0.5" />
            <div className="text-xs font-bold text-slate-100">{Math.round(pilot.altitudeFt)}</div>
            <div className="text-[8px] text-slate-400">ALT FT</div>
          </div>
          <div className="rounded bg-slate-900 border border-slate-800 py-1">
            <Compass className="w-3 h-3 text-amber-400 mx-auto mb-0.5" />
            <div className="text-xs font-bold text-slate-100">
              {String(Math.round(pilot.headingDeg)).padStart(3, '0')}°
            </div>
            <div className="text-[8px] text-slate-400">HDG</div>
          </div>
        </div>
      </div>

      {/* Mission Checklist */}
      <div className="rounded-lg bg-slate-900/60 border border-slate-800 p-2.5 flex-1">
        <div className="text-[10px] font-mono-atc font-bold tracking-wider text-slate-400 uppercase mb-2">
          {isXC ? 'Cross-Country ATC Legs' : 'Pattern Mission Steps'}
        </div>
        <div className="space-y-1.5">
          {checklist.map((item) => (
            <div
              key={item.label}
              className={`flex items-start gap-2 text-[11px] ${
                item.done
                  ? 'text-emerald-300'
                  : item.active
                  ? 'text-cyan-200 font-semibold'
                  : 'text-slate-500'
              }`}
            >
              {item.done ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <Circle
                  className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                    item.active ? 'text-cyan-400' : 'text-slate-600'
                  }`}
                />
              )}
              <span>{item.label}</span>
            </div>
          ))}
        </div>

        {pilot.stage === 'MISSION_COMPLETE' && (
          <div className="mt-3 p-2 rounded-lg bg-emerald-500/15 border border-emerald-500/40 flex items-center gap-2 text-xs text-emerald-200 font-semibold">
            <Trophy className="w-4 h-4 text-yellow-400 shrink-0" />
            <span>
              {isXC && flightPlan
                ? `Arrived at ${flightPlan.destAirport.icao}! Flight complete!`
                : 'Pattern Complete! Try a Cross-Country route!'}
            </span>
          </div>
        )}
      </div>
    </aside>
  );
};
