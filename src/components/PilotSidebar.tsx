import React from 'react';
import {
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
  Plane,
  Trophy,
} from 'lucide-react';

interface PilotSidebarProps {
  pilot: PilotAircraft;
  level: PilotLevel;
  onSelectLevel: (level: PilotLevel) => void;
}

const STAGE_ORDER: PilotStage[] = [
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

export const PilotSidebar: React.FC<PilotSidebarProps> = ({
  pilot,
  level,
  onSelectLevel,
}) => {
  const stageIdx = STAGE_ORDER.indexOf(pilot.stage === 'GO_AROUND' ? 'UPWIND' : pilot.stage);

  const checklist = [
    {
      label: '1. Call Ground & Taxi to Runway',
      done: stageIdx >= STAGE_ORDER.indexOf('HOLDING_SHORT'),
      active: stageIdx <= STAGE_ORDER.indexOf('TAXIING_TO_RUNWAY'),
    },
    {
      label: '2. Call Tower & Take Off',
      done: stageIdx >= STAGE_ORDER.indexOf('UPWIND'),
      active:
        pilot.stage === 'HOLDING_SHORT' ||
        pilot.stage === 'AWAITING_TAKEOFF_READBACK' ||
        pilot.stage === 'TAKEOFF_ROLL',
    },
    {
      label: '3. Fly Pattern & Report Downwind',
      done: pilot.clearedToLand || stageIdx >= STAGE_ORDER.indexOf('LANDING_ROLL'),
      active:
        pilot.stage === 'UPWIND' ||
        pilot.stage === 'CROSSWIND' ||
        pilot.stage === 'DOWNWIND' ||
        pilot.stage === 'BASE' ||
        pilot.stage === 'GO_AROUND',
    },
    {
      label: '4. Land & Vacate Runway',
      done: stageIdx >= STAGE_ORDER.indexOf('CLEAR_OF_RUNWAY'),
      active: pilot.stage === 'FINAL' || pilot.stage === 'LANDING_ROLL',
    },
    {
      label: '5. Taxi Back to Ramp',
      done: pilot.stage === 'MISSION_COMPLETE',
      active: pilot.stage === 'CLEAR_OF_RUNWAY' || pilot.stage === 'TAXIING_TO_RAMP',
    },
  ];

  return (
    <aside className="w-64 xl:w-72 shrink-0 bg-[#090f18] border-r border-slate-800/90 flex flex-col overflow-y-auto p-2.5 space-y-3">
      {/* 3-Level Selector */}
      <div>
        <div className="text-[10px] font-mono-atc font-bold tracking-wider text-slate-400 uppercase mb-1.5">
          Select Flight Level
        </div>
        <div className="space-y-1.5">
          {([1, 2, 3] as PilotLevel[]).map((lvl) => {
            const cfg = PILOT_LEVELS[lvl];
            const active = level === lvl;
            return (
              <button
                key={lvl}
                onClick={() => onSelectLevel(lvl)}
                className={`w-full text-left p-2 rounded-lg border transition ${
                  active
                    ? 'bg-cyan-950/55 border-cyan-400/80 shadow-[0_0_12px_rgba(34,211,238,0.16)]'
                    : 'bg-slate-900/75 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-100">{cfg.name}</span>
                  <span
                    className={`text-[9px] font-mono-atc px-1.5 py-0.5 rounded font-bold ${
                      lvl === 1
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : lvl === 2
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    {cfg.badge}
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">{cfg.subtitle}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Cockpit Instruments */}
      <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Plane className="w-3.5 h-3.5 text-yellow-400" />
            <span className="font-mono-atc text-xs font-bold text-yellow-300">
              {pilot.callsign} ({pilot.aircraftType})
            </span>
          </div>
          <span className="text-[9px] font-mono-atc px-1.5 py-0.5 rounded bg-yellow-400/15 text-yellow-200 border border-yellow-400/30">
            {pilot.stage.replace(/_/g, ' ')}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5 font-mono-atc text-center">
          <div className="rounded bg-slate-900 border border-slate-800 py-1.5">
            <Gauge className="w-3 h-3 text-cyan-400 mx-auto mb-0.5" />
            <div className="text-xs font-bold text-slate-100">{Math.round(pilot.speedKts)}</div>
            <div className="text-[8px] text-slate-400">IAS KT</div>
          </div>
          <div className="rounded bg-slate-900 border border-slate-800 py-1.5">
            <Mountain className="w-3 h-3 text-emerald-400 mx-auto mb-0.5" />
            <div className="text-xs font-bold text-slate-100">{Math.round(pilot.altitudeFt)}</div>
            <div className="text-[8px] text-slate-400">ALT FT</div>
          </div>
          <div className="rounded bg-slate-900 border border-slate-800 py-1.5">
            <Compass className="w-3 h-3 text-amber-400 mx-auto mb-0.5" />
            <div className="text-xs font-bold text-slate-100">
              {String(Math.round(pilot.headingDeg)).padStart(3, '0')}°
            </div>
            <div className="text-[8px] text-slate-400">HDG</div>
          </div>
        </div>
      </div>

      {/* Pattern Flight Checklist */}
      <div className="rounded-lg bg-slate-900/60 border border-slate-800 p-2.5">
        <div className="text-[10px] font-mono-atc font-bold tracking-wider text-slate-400 uppercase mb-2">
          Pattern Mission Steps
        </div>
        <div className="space-y-2">
          {checklist.map((item) => (
            <div
              key={item.label}
              className={`flex items-start gap-2 text-xs ${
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
            <span>Pattern Complete! Try the next level!</span>
          </div>
        )}
      </div>
    </aside>
  );
};
