import React, { useEffect, useRef } from 'react';
import { PilotCommsEntry } from '../types/pilot';
import { formatSimTime } from '../utils/geo';
import { BookOpen, Radio, Volume2, VolumeX } from 'lucide-react';

interface PilotRadioLogProps {
  logs: PilotCommsEntry[];
  muted: boolean;
  onToggleMute: () => void;
  pilotScore: number;
  radioCallsGood: number;
}

export const PilotRadioLog: React.FC<PilotRadioLogProps> = ({
  logs,
  muted,
  onToggleMute,
  pilotScore,
  radioCallsGood,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs.length]);

  return (
    <aside className="w-72 xl:w-80 shrink-0 bg-[#090f18] border-l border-slate-800/90 flex flex-col overflow-hidden">
      <div className="p-2.5 border-b border-slate-800/80 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Radio className="w-3.5 h-3.5 text-emerald-400" />
          <span className="text-[11px] font-bold tracking-wider text-slate-300 uppercase">
            ATC Voice Radio
          </span>
        </div>
        <button
          onClick={onToggleMute}
          className={`flex items-center gap-1 px-2 py-1 rounded border text-[10px] font-mono-atc transition ${
            muted
              ? 'bg-slate-900 border-slate-700 text-slate-400'
              : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
          }`}
        >
          {muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
          {muted ? 'TTS OFF' : 'ATC VOICE ON'}
        </button>
      </div>

      {/* Pilot Score Header */}
      <div className="p-2 border-b border-slate-800/80 grid grid-cols-2 gap-1.5 text-center font-mono-atc bg-slate-950/60">
        <div className="rounded bg-slate-900/90 border border-slate-800 py-1.5">
          <div className="text-xs font-bold text-emerald-400">{pilotScore}</div>
          <div className="text-[8px] text-slate-400">PILOT SCORE</div>
        </div>
        <div className="rounded bg-slate-900/90 border border-slate-800 py-1.5">
          <div className="text-xs font-bold text-cyan-400">{radioCallsGood}</div>
          <div className="text-[8px] text-slate-400">GOOD CALLS</div>
        </div>
      </div>

      {/* Radio Transcript */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {logs.map((entry) => {
          const isPilot = entry.speaker === 'PILOT';
          const isCoach = entry.speaker === 'CFI_COACH';
          const isGround = entry.speaker === 'ATC_GROUND';

          let cls = 'bg-emerald-950/40 border-emerald-500/40 text-emerald-100';
          if (isPilot) cls = 'bg-cyan-950/45 border-cyan-500/40 text-cyan-100';
          else if (isCoach) cls = 'bg-amber-950/35 border-amber-500/35 text-amber-100';
          else if (isGround) cls = 'bg-sky-950/40 border-sky-500/40 text-sky-100';

          return (
            <div key={entry.id} className={`rounded-lg border p-2 text-xs leading-relaxed ${cls}`}>
              <div className="flex items-center justify-between gap-1 mb-0.5 font-mono-atc text-[10px]">
                <span className="font-bold flex items-center gap-1">
                  {isCoach && <BookOpen className="w-3 h-3 text-amber-400" />}
                  {isPilot
                    ? 'YOU (N172SP)'
                    : isCoach
                    ? 'CFI INSTRUCTOR'
                    : isGround
                    ? 'ATC GROUND 121.9'
                    : 'ATC TOWER 118.3'}
                </span>
                <span className="text-slate-500">{formatSimTime(entry.simTimeSec)}</span>
              </div>
              <div>{entry.text}</div>
            </div>
          );
        })}
      </div>
    </aside>
  );
};
