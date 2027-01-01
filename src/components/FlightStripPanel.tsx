import React from 'react';
import { Aircraft } from '../types/atc';
import { AlertTriangle, PlaneLanding, PlaneTakeoff, Plus } from 'lucide-react';

interface FlightStripPanelProps {
  aircraft: Aircraft[];
  selectedCallsign: string | null;
  onSelectAircraft: (callsign: string) => void;
  onSpawnArrival: () => void;
  onSpawnDeparture: () => void;
}

const PHASE_BADGE: Record<string, { label: string; cls: string }> = {
  APPROACH: { label: 'APPROACH', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  SHORT_FINAL: { label: 'SHORT FINAL', cls: 'bg-amber-500/25 text-amber-200 border-amber-400/50 animate-pulse' },
  LANDING_ROLL: { label: 'LANDING', cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40' },
  VACATING_RUNWAY: { label: 'VACATING', cls: 'bg-cyan-500/20 text-cyan-200 border-cyan-500/40' },
  TAXI_IN: { label: 'TAXI IN', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  AT_GATE: { label: 'AT GATE', cls: 'bg-slate-700/60 text-slate-300 border-slate-600' },
  READY_TO_TAXI: { label: 'READY TAXI', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
  TAXI_OUT: { label: 'TAXI OUT', cls: 'bg-sky-500/20 text-sky-200 border-sky-500/40' },
  HOLDING_SHORT: { label: 'HOLD SHORT', cls: 'bg-amber-500/25 text-amber-200 border-amber-400/50' },
  LINE_UP_WAIT: { label: 'LUAW', cls: 'bg-orange-500/25 text-orange-200 border-orange-400/50' },
  TAKEOFF_ROLL: { label: 'TAKEOFF', cls: 'bg-cyan-500/25 text-cyan-200 border-cyan-400/50' },
  AIRBORNE: { label: 'AIRBORNE', cls: 'bg-indigo-500/25 text-indigo-200 border-indigo-400/50' },
  GO_AROUND: { label: 'GO AROUND', cls: 'bg-rose-500/25 text-rose-200 border-rose-500/50' },
};

export const FlightStripPanel: React.FC<FlightStripPanelProps> = ({
  aircraft,
  selectedCallsign,
  onSelectAircraft,
  onSpawnArrival,
  onSpawnDeparture,
}) => {
  const arrivals = aircraft.filter((a) => a.role === 'ARRIVAL');
  const departures = aircraft.filter((a) => a.role === 'DEPARTURE');

  const renderStrip = (ac: Aircraft) => {
    const selected = ac.callsign === selectedCallsign;
    const badge = PHASE_BADGE[ac.phase] ?? {
      label: ac.phase,
      cls: 'bg-slate-800 text-slate-300 border-slate-700',
    };
    return (
      <button
        key={ac.id}
        onClick={() => onSelectAircraft(ac.callsign)}
        className={`w-full text-left p-2.5 rounded-lg border transition ${
          ac.hasConflict
            ? 'bg-rose-950/60 border-rose-500/80'
            : selected
            ? 'bg-cyan-950/50 border-cyan-400/80 shadow-[0_0_12px_rgba(34,211,238,0.18)]'
            : 'bg-slate-900/80 border-slate-800 hover:border-slate-700'
        }`}
      >
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1.5">
            {ac.role === 'ARRIVAL' ? (
              <PlaneLanding className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <PlaneTakeoff className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            )}
            <span className="font-mono-atc text-xs font-bold text-slate-100">
              {ac.callsign}
            </span>
            <span className="text-[10px] font-mono-atc text-slate-400">
              {ac.aircraftType}
            </span>
          </div>
          <span className={`text-[9px] font-mono-atc font-semibold px-1.5 py-0.5 rounded border ${badge.cls}`}>
            {badge.label}
          </span>
        </div>

        <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono-atc text-slate-400">
          <span>
            RWY {ac.targetRunway} • GATE {ac.assignedGate}
          </span>
          <span>
            {Math.round(ac.speedKts)}KT / {Math.round(ac.altitudeFt)}FT
          </span>
        </div>

        <div className="mt-1 text-[10px] text-slate-300 truncate">{ac.statusNote}</div>

        {ac.hasConflict && ac.conflictReason && (
          <div className="mt-1 flex items-center gap-1 text-[10px] font-semibold text-rose-300">
            <AlertTriangle className="w-3 h-3 shrink-0" />
            <span className="truncate">{ac.conflictReason}</span>
          </div>
        )}
      </button>
    );
  };

  return (
    <aside className="w-64 xl:w-72 shrink-0 bg-[#090f18] border-r border-slate-800/90 flex flex-col overflow-hidden">
      <div className="p-2.5 border-b border-slate-800/80 flex items-center justify-between">
        <span className="text-[11px] font-bold tracking-wider text-slate-300 uppercase">
          Flight Strips ({aircraft.length})
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={onSpawnArrival}
            className="flex items-center gap-0.5 px-2 py-1 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-[10px] font-mono-atc font-semibold transition"
            title="Spawn New Arrival on Final"
          >
            <Plus className="w-3 h-3" /> ARR
          </button>
          <button
            onClick={onSpawnDeparture}
            className="flex items-center gap-0.5 px-2 py-1 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-sky-300 text-[10px] font-mono-atc font-semibold transition"
            title="Spawn New Departure at Gate"
          >
            <Plus className="w-3 h-3" /> DEP
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-3">
        <div>
          <div className="px-1 mb-1.5 text-[10px] font-mono-atc font-semibold text-emerald-400/90 uppercase tracking-wider">
            Arrivals ({arrivals.length})
          </div>
          <div className="space-y-1.5">
            {arrivals.length > 0 ? (
              arrivals.map(renderStrip)
            ) : (
              <div className="text-[11px] text-slate-500 px-2 py-2 border border-dashed border-slate-800 rounded-lg text-center">
                No active arrivals
              </div>
            )}
          </div>
        </div>

        <div>
          <div className="px-1 mb-1.5 text-[10px] font-mono-atc font-semibold text-sky-400/90 uppercase tracking-wider">
            Departures ({departures.length})
          </div>
          <div className="space-y-1.5">
            {departures.length > 0 ? (
              departures.map(renderStrip)
            ) : (
              <div className="text-[11px] text-slate-500 px-2 py-2 border border-dashed border-slate-800 rounded-lg text-center">
                No active departures
              </div>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
};
