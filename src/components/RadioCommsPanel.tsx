import React, { useEffect, useRef } from 'react';
import { RadioLogEntry, SafetyMetrics } from '../types/atc';
import { formatSimTime } from '../utils/geo';
import {
  AlertOctagon,
  BookOpen,
  Radio,
  Volume2,
  VolumeX,
} from 'lucide-react';

interface RadioCommsPanelProps {
  logs: RadioLogEntry[];
  metrics: SafetyMetrics;
  muted: boolean;
  onToggleMute: () => void;
}

export const RadioCommsPanel: React.FC<RadioCommsPanelProps> = ({
  logs,
  metrics,
  muted,
  onToggleMute,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs.length]);

  return (
    <aside className="w-72 xl:w-80 shrink-0 bg-[#090f18] border-l border-slate-800/90 flex flex-col overflow-hidden">
      {/* Header */}
      <div className="p-2.5 border-b border-slate-800/80 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Radio className="w-3.5 h-3.5 text-emerald-400" />
          <span className="text-[11px] font-bold tracking-wider text-slate-300 uppercase">
            VHF 118.300 / Coach
          </span>
        </div>
        <button
          onClick={onToggleMute}
          className={`flex items-center gap-1 px-2 py-1 rounded border text-[10px] font-mono-atc transition ${
            muted
              ? 'bg-slate-900 border-slate-700 text-slate-400'
              : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
          }`}
          title={muted ? 'Unmute Pilot Voice & Radio Static' : 'Mute Audio'}
        >
          {muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
          {muted ? 'MUTED' : 'AUDIO ON'}
        </button>
      </div>

      {/* Live Safety & Efficiency Telemetry Grid */}
      <div className="p-2 border-b border-slate-800/80 grid grid-cols-4 gap-1.5 text-center font-mono-atc bg-slate-950/60">
        <div className="rounded bg-slate-900/90 border border-slate-800 py-1.5 px-1">
          <div className="text-xs font-bold text-emerald-400">{metrics.arrivalsCompleted}</div>
          <div className="text-[8px] text-slate-400">ARR OK</div>
        </div>
        <div className="rounded bg-slate-900/90 border border-slate-800 py-1.5 px-1">
          <div className="text-xs font-bold text-sky-400">{metrics.departuresCompleted}</div>
          <div className="text-[8px] text-slate-400">DEP OK</div>
        </div>
        <div className="rounded bg-slate-900/90 border border-slate-800 py-1.5 px-1">
          <div className={`text-xs font-bold ${metrics.runwayIncursions > 0 ? 'text-rose-400' : 'text-slate-300'}`}>
            {metrics.runwayIncursions}
          </div>
          <div className="text-[8px] text-slate-400">INCURS</div>
        </div>
        <div className="rounded bg-slate-900/90 border border-slate-800 py-1.5 px-1">
          <div className={`text-xs font-bold ${metrics.missedApproaches > 0 ? 'text-amber-400' : 'text-slate-300'}`}>
            {metrics.missedApproaches}
          </div>
          <div className="text-[8px] text-slate-400">GO-ARD</div>
        </div>
      </div>

      {/* Active Safety Alerts Banner */}
      {metrics.activeAlerts.length > 0 && (
        <div className="p-2 bg-rose-950/80 border-b border-rose-500/60 space-y-1">
          {metrics.activeAlerts.map((alert) => (
            <div key={alert.id} className="flex items-start gap-1.5 text-[11px] text-rose-200 font-medium">
              <AlertOctagon className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
              <span>{alert.message}</span>
            </div>
          ))}
        </div>
      )}

      {/* Radio & JO 7110.65 Coaching Transcript */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {logs.map((entry) => {
          const isAtc = entry.speaker === 'ATC';
          const isCoach = entry.speaker === 'COACH';
          const isSys = entry.speaker === 'SYSTEM';

          let containerCls = 'bg-slate-900/80 border-slate-800 text-slate-200';
          if (isAtc) containerCls = 'bg-cyan-950/40 border-cyan-500/35 text-cyan-100';
          else if (isCoach && entry.severity === 'error')
            containerCls = 'bg-rose-950/50 border-rose-500/50 text-rose-100';
          else if (isCoach)
            containerCls = 'bg-amber-950/40 border-amber-500/40 text-amber-100';
          else if (isSys)
            containerCls = 'bg-slate-900/40 border-slate-800/70 text-slate-400';

          return (
            <div key={entry.id} className={`rounded-lg border p-2 text-xs leading-relaxed ${containerCls}`}>
              <div className="flex items-center justify-between gap-1 mb-0.5 font-mono-atc text-[10px]">
                <span className="font-bold flex items-center gap-1">
                  {isCoach && <BookOpen className="w-3 h-3 text-amber-400" />}
                  {isAtc
                    ? 'ATC (YOU)'
                    : isCoach
                    ? 'FAA 7110.65 COACH'
                    : entry.callsign ?? 'SYSTEM'}
                </span>
                <span className="text-slate-500">{formatSimTime(entry.simTimeSec)}</span>
              </div>
              <div>{entry.text}</div>
              {entry.ruleRef && (
                <div className="mt-1 inline-block px-1.5 py-0.5 rounded bg-slate-950/70 border border-amber-500/30 text-[9px] font-mono-atc text-amber-300">
                  REF: {entry.ruleRef}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
};
