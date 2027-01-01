import React, { useMemo, useRef, useState } from 'react';
import { Aircraft, AirportData } from '../types/atc';
import { getAllAirportTaxiwayNames } from '../engine/routingGraph';
import {
  isSpeechRecognitionSupported,
  SpeechRecognitionHandle,
  startPushToTalk,
} from '../engine/voiceAudio';
import { Mic, MicOff, Send } from 'lucide-react';

interface CommandBarProps {
  airport: AirportData;
  selectedAircraft: Aircraft | null;
  onIssueCommand: (rawText: string) => void;
}

export const CommandBar: React.FC<CommandBarProps> = ({
  airport,
  selectedAircraft,
  onIssueCommand,
}) => {
  const [commandText, setCommandText] = useState('');
  const [selectedVia, setSelectedVia] = useState<string[]>([]);
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const pttHandleRef = useRef<SpeechRecognitionHandle | null>(null);

  const taxiwayChips = useMemo(
    () => getAllAirportTaxiwayNames(airport).slice(0, 12),
    [airport]
  );

  const speechSupported = useMemo(() => isSpeechRecognitionSupported(), []);

  const toggleVia = (twy: string) => {
    setSelectedVia((prev) =>
      prev.includes(twy) ? prev.filter((t) => t !== twy) : [...prev, twy]
    );
  };

  const fireQuickAction = (template: string) => {
    if (!selectedAircraft) return;
    onIssueCommand(template);
    setSelectedVia([]);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!commandText.trim()) return;
    onIssueCommand(commandText.trim());
    setCommandText('');
    setSelectedVia([]);
  };

  const togglePushToTalk = () => {
    setMicError(null);
    if (listening) {
      pttHandleRef.current?.stop();
      setListening(false);
      return;
    }
    const handle = startPushToTalk(
      (interim) => setCommandText(interim),
      (finalText) => {
        setCommandText(finalText);
        onIssueCommand(finalText);
        setCommandText('');
      },
      (err) => {
        setMicError(err);
        setListening(false);
      },
      () => setListening(false)
    );
    if (handle) {
      pttHandleRef.current = handle;
      setListening(true);
    }
  };

  const cs = selectedAircraft?.callsign ?? 'SELECT ACFT';
  const rwy = selectedAircraft?.targetRunway ?? airport.activeRunway;
  const gate = selectedAircraft?.assignedGate ?? airport.gates[0]?.name ?? 'G24';
  const viaClause = selectedVia.length > 0 ? ` via ${selectedVia.join(' ')}` : '';

  const isArrivalAirborne =
    selectedAircraft?.phase === 'APPROACH' || selectedAircraft?.phase === 'SHORT_FINAL';
  const isAtHoldShort =
    selectedAircraft?.phase === 'HOLDING_SHORT' || selectedAircraft?.phase === 'LINE_UP_WAIT';

  return (
    <footer className="shrink-0 bg-[#090f18] border-t border-slate-800/90 px-3 py-2.5 space-y-2 z-20">
      {/* Row 1: Quick-Click Command Builder */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div
          className={`px-2.5 py-1 rounded-md font-mono-atc text-xs font-bold border ${
            selectedAircraft
              ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
              : 'bg-slate-900 border-slate-800 text-slate-500'
          }`}
        >
          {cs}
        </div>

        {/* Quick Actions */}
        <button
          disabled={!selectedAircraft}
          onClick={() =>
            fireQuickAction(
              `${cs} taxi to runway ${rwy}${viaClause || ' via B'}, hold short of runway ${rwy}`
            )
          }
          className="px-2.5 py-1 rounded-md text-xs font-medium bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 border border-sky-500/40 text-sky-200 transition"
        >
          Taxi to RWY {rwy}
        </button>

        <button
          disabled={!selectedAircraft}
          onClick={() =>
            fireQuickAction(`${cs} taxi to gate ${gate}${viaClause || ' via B'}`)
          }
          className="px-2.5 py-1 rounded-md text-xs font-medium bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-40 border border-emerald-500/40 text-emerald-200 transition"
        >
          Taxi to Gate {gate}
        </button>

        <button
          disabled={!selectedAircraft}
          onClick={() => fireQuickAction(`${cs} hold short of runway ${rwy}`)}
          className="px-2.5 py-1 rounded-md text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-40 border border-amber-500/40 text-amber-200 transition"
        >
          Hold Short
        </button>

        <button
          disabled={!selectedAircraft}
          onClick={() => fireQuickAction(`${cs} cross runway ${rwy}`)}
          className="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-200 transition"
        >
          Cross RWY {rwy}
        </button>

        <button
          disabled={!selectedAircraft}
          onClick={() => fireQuickAction(`${cs} runway ${rwy} line up and wait`)}
          className={`px-2.5 py-1 rounded-md text-xs font-medium disabled:opacity-40 border transition ${
            isAtHoldShort
              ? 'bg-orange-500/25 hover:bg-orange-500/35 border-orange-400 text-orange-100'
              : 'bg-orange-500/10 hover:bg-orange-500/20 border-orange-500/35 text-orange-200'
          }`}
        >
          Line Up & Wait
        </button>

        <button
          disabled={!selectedAircraft}
          onClick={() => fireQuickAction(`${cs} runway ${rwy} cleared for takeoff`)}
          className={`px-2.5 py-1 rounded-md text-xs font-semibold disabled:opacity-40 border transition ${
            isAtHoldShort
              ? 'bg-cyan-500/30 hover:bg-cyan-500/40 border-cyan-300 text-cyan-50 shadow-[0_0_10px_rgba(34,211,238,0.25)]'
              : 'bg-cyan-500/15 hover:bg-cyan-500/25 border-cyan-500/40 text-cyan-200'
          }`}
        >
          Cleared Takeoff
        </button>

        <button
          disabled={!selectedAircraft}
          onClick={() => fireQuickAction(`${cs} runway ${rwy} cleared to land`)}
          className={`px-2.5 py-1 rounded-md text-xs font-semibold disabled:opacity-40 border transition ${
            isArrivalAirborne
              ? 'bg-emerald-500/30 hover:bg-emerald-500/40 border-emerald-300 text-emerald-50 shadow-[0_0_10px_rgba(16,185,129,0.25)]'
              : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-200'
          }`}
        >
          Cleared to Land
        </button>

        <button
          disabled={!selectedAircraft}
          onClick={() => fireQuickAction(`${cs} go around`)}
          className="px-2.5 py-1 rounded-md text-xs font-medium bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-40 border border-rose-500/40 text-rose-200 transition"
        >
          Go Around
        </button>

        {/* Taxiway Via Chips */}
        <div className="flex items-center gap-1 ml-auto">
          <span className="text-[10px] font-mono-atc text-slate-400 mr-0.5">VIA:</span>
          {taxiwayChips.map((twy) => {
            const active = selectedVia.includes(twy);
            return (
              <button
                key={twy}
                type="button"
                onClick={() => toggleVia(twy)}
                className={`px-1.5 py-0.5 rounded font-mono-atc text-[10px] font-bold border transition ${
                  active
                    ? 'bg-yellow-400/25 border-yellow-400 text-yellow-200'
                    : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-yellow-300'
                }`}
              >
                {twy}
              </button>
            );
          })}
        </div>
      </div>

      {/* Row 2: FAA Phraseology Text Input + Push-To-Talk Mic */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <button
          type="button"
          onClick={togglePushToTalk}
          disabled={!speechSupported}
          className={`flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-mono-atc font-semibold transition shrink-0 ${
            listening
              ? 'bg-rose-500/25 border-rose-400 text-rose-200 animate-pulse'
              : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-300 disabled:opacity-40'
          }`}
          title={
            speechSupported
              ? 'Push-to-Talk Voice Recognition (Web Speech API)'
              : 'SpeechRecognition unavailable in this browser'
          }
        >
          {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5 text-cyan-400" />}
          {listening ? 'LISTENING...' : 'PTT MIC'}
        </button>

        <input
          type="text"
          value={commandText}
          onChange={(e) => setCommandText(e.target.value)}
          placeholder={
            selectedAircraft
              ? `e.g. "${selectedAircraft.callsign} taxi to runway ${rwy} via Bravo, hold short of runway ${rwy}"`
              : `Enter FAA ATC phraseology (e.g., "SWA89 taxi to runway ${airport.activeRunway} via Bravo, hold short of runway ${airport.activeRunway}")`
          }
          className="flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700/90 text-xs font-mono-atc text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
        />

        <button
          type="submit"
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold tracking-wide transition shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
          TRANSMIT
        </button>
      </form>

      {micError && (
        <div className="text-[11px] font-mono-atc text-rose-400">{micError}</div>
      )}
    </footer>
  );
};
