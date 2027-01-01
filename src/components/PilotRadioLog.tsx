import React, { useEffect, useRef, useState } from 'react';
import { PilotCommsEntry } from '../types/pilot';
import {
  AvailableVoice,
  radioVoice,
  VoiceSettings,
} from '../engine/voiceAudio';
import { formatSimTime } from '../utils/geo';
import {
  BookOpen,
  Play,
  Radio,
  Sliders,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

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
  const [showVoices, setShowVoices] = useState(false);
  const [voices, setVoices] = useState<AvailableVoice[]>(() =>
    radioVoice.getAvailableVoices()
  );
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(() =>
    radioVoice.getSettings()
  );

  useEffect(() => {
    const unsub = radioVoice.subscribeVoices(() => {
      setVoices(radioVoice.getAvailableVoices());
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs.length]);

  const updateVoice = (patch: Partial<VoiceSettings>) => {
    radioVoice.updateSettings(patch);
    setVoiceSettings(radioVoice.getSettings());
  };

  return (
    <aside className="relative w-72 xl:w-80 shrink-0 bg-[#090f18] border-l border-slate-800/90 flex flex-col overflow-hidden">
      <div className="p-2.5 border-b border-slate-800/80 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Radio className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="text-[11px] font-bold tracking-wider text-slate-300 uppercase truncate">
            ATC Voice Radio
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => setShowVoices((s) => !s)}
            className={`flex items-center gap-1 px-2 py-1 rounded border text-[10px] font-mono-atc transition ${
              showVoices
                ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-300'
            }`}
            title="Change ATC & Pilot Text-to-Speech Voices"
          >
            <Sliders className="w-3 h-3" />
            VOICES
          </button>
          <button
            onClick={onToggleMute}
            className={`flex items-center gap-1 px-2 py-1 rounded border text-[10px] font-mono-atc transition ${
              muted
                ? 'bg-slate-900 border-slate-700 text-slate-400'
                : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
            }`}
            title={muted ? 'Unmute ATC & Pilot Voices' : 'Mute Voices'}
          >
            {muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
            {muted ? 'OFF' : 'ON'}
          </button>
        </div>
      </div>

      {/* Voice Settings Drawer */}
      {showVoices && (
        <div className="p-2.5 bg-slate-950 border-b border-cyan-500/40 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-mono-atc text-[10px] font-bold text-cyan-300 uppercase">
              Voice Settings ({voices.length} System Voices)
            </span>
            <button
              onClick={() => setShowVoices(false)}
              className="text-slate-400 hover:text-slate-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* ATC Default Voice */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] font-mono-atc text-slate-400">
              <span>ATC VOICE (GROUND & TOWER)</span>
              <button
                onClick={() =>
                  radioVoice.speakAtc('Skyhawk 172 Sierra Papa, runway 2 7, cleared for takeoff.')
                }
                className="flex items-center gap-0.5 text-emerald-300 hover:text-emerald-200"
              >
                <Play className="w-2.5 h-2.5" /> Test
              </button>
            </div>
            <select
              value={voiceSettings.atcVoiceURI}
              onChange={(e) => updateVoice({ atcVoiceURI: e.target.value })}
              className="w-full px-2 py-1 rounded bg-slate-900 border border-slate-700 text-[11px] text-slate-200 focus:outline-none focus:border-cyan-400"
            >
              <option value="">System Default Voice (ATC)</option>
              {voices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </select>
          </div>

          {/* Other Pilots Voice Mode */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] font-mono-atc text-slate-400">
              <span>OTHER PILOTS VOICES</span>
              <button
                onClick={() =>
                  radioVoice.speakPilotReadback(
                    'Runway 2 7, cleared for takeoff, Southwest 89.',
                    Math.floor(Math.random() * 10),
                    1.08
                  )
                }
                className="flex items-center gap-0.5 text-cyan-300 hover:text-cyan-200"
              >
                <Play className="w-2.5 h-2.5" /> Test
              </button>
            </div>
            <select
              value={
                voiceSettings.pilotVoiceMode === 'AUTO_DISTINCT'
                  ? '__AUTO__'
                  : voiceSettings.pilotVoiceURI
              }
              onChange={(e) => {
                if (e.target.value === '__AUTO__') {
                  updateVoice({ pilotVoiceMode: 'AUTO_DISTINCT', pilotVoiceURI: '' });
                } else {
                  updateVoice({ pilotVoiceMode: 'CUSTOM', pilotVoiceURI: e.target.value });
                }
              }}
              className="w-full px-2 py-1 rounded bg-slate-900 border border-slate-700 text-[11px] text-slate-200 focus:outline-none focus:border-cyan-400"
            >
              <option value="__AUTO__">Distinct Voice Per Pilot (Auto)</option>
              {voices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </select>
          </div>

          {/* Speed & AI Chatter Toggle */}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={voiceSettings.aiChatterAudio}
                onChange={(e) => updateVoice({ aiChatterAudio: e.target.checked })}
                className="accent-cyan-400"
              />
              <span>Hear AI Pilot Chatter</span>
            </label>
            <div className="flex items-center gap-1">
              <span className="text-[10px] font-mono-atc text-slate-400">
                {voiceSettings.speechRate.toFixed(2)}x
              </span>
              <input
                type="range"
                min={0.85}
                max={1.35}
                step={0.05}
                value={voiceSettings.speechRate}
                onChange={(e) => updateVoice({ speechRate: Number(e.target.value) })}
                className="w-16 accent-cyan-400 cursor-pointer"
              />
            </div>
          </div>
        </div>
      )}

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
          const isAiPilot = entry.speaker === 'AI_PILOT';
          const isCoach = entry.speaker === 'CFI_COACH';
          const isGround = entry.speaker === 'ATC_GROUND';
          const isDeparture = entry.speaker === 'ATC_DEPARTURE';

          let cls = 'bg-emerald-950/40 border-emerald-500/40 text-emerald-100';
          if (isPilot) cls = 'bg-cyan-950/50 border-cyan-400/50 text-cyan-100';
          else if (isAiPilot) cls = 'bg-slate-900/75 border-slate-700/80 text-slate-300';
          else if (isCoach) cls = 'bg-amber-950/35 border-amber-500/35 text-amber-100';
          else if (isDeparture) cls = 'bg-fuchsia-950/45 border-fuchsia-500/45 text-fuchsia-100';
          else if (isGround) cls = 'bg-sky-950/40 border-sky-500/40 text-sky-100';

          const speakerLabel = isPilot
            ? 'YOU (N172SP)'
            : isAiPilot
            ? `${entry.callsign ?? 'TRAFFIC'} (AI PILOT)`
            : isCoach
            ? 'CFI INSTRUCTOR'
            : isDeparture
            ? 'ATC DEPARTURE 119.6'
            : isGround
            ? entry.callsign
              ? `ATC GROUND → ${entry.callsign}`
              : 'ATC GROUND 121.9'
            : entry.callsign
            ? `ATC TOWER → ${entry.callsign}`
            : 'ATC TOWER 118.3';

          return (
            <div key={entry.id} className={`rounded-lg border p-2 text-xs leading-relaxed ${cls}`}>
              <div className="flex items-center justify-between gap-1 mb-0.5 font-mono-atc text-[10px]">
                <span className="font-bold flex items-center gap-1">
                  {isCoach && <BookOpen className="w-3 h-3 text-amber-400" />}
                  {speakerLabel}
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
