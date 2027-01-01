import React, { useMemo, useRef, useState } from 'react';
import { PremadeRadioBox } from '../types/pilot';
import {
  isSpeechRecognitionSupported,
  SpeechRecognitionHandle,
  startPushToTalk,
} from '../engine/voiceAudio';
import { Mic, MicOff, Send, Sparkles } from 'lucide-react';

interface PilotConsoleProps {
  boxes: PremadeRadioBox[];
  onTransmit: (text: string) => void;
}

export const PilotConsole: React.FC<PilotConsoleProps> = ({ boxes, onTransmit }) => {
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const pttRef = useRef<SpeechRecognitionHandle | null>(null);

  const speechSupported = useMemo(() => isSpeechRecognitionSupported(), []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    onTransmit(text.trim());
    setText('');
  };

  const toggleMic = () => {
    setMicError(null);
    if (listening) {
      pttRef.current?.stop();
      setListening(false);
      return;
    }
    const handle = startPushToTalk(
      (interim) => setText(interim),
      (finalText) => {
        setText('');
        onTransmit(finalText);
      },
      (err) => {
        setMicError(err);
        setListening(false);
      },
      () => setListening(false)
    );
    if (handle) {
      pttRef.current = handle;
      setListening(true);
    }
  };

  return (
    <footer className="shrink-0 bg-[#090f18] border-t border-slate-800/90 px-3 py-2.5 space-y-2.5 z-20">
      {/* Little Pre-Made Radio Boxes */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        {boxes.map((box) => (
          <button
            key={box.id}
            onClick={() => onTransmit(box.phrase)}
            className={`text-left p-2 rounded-lg border transition group ${
              box.recommended
                ? 'bg-emerald-950/55 hover:bg-emerald-900/60 border-emerald-400/80 shadow-[0_0_12px_rgba(16,185,129,0.22)]'
                : 'bg-slate-900/90 hover:bg-slate-800/90 border-slate-700/80 hover:border-cyan-400/60'
            }`}
          >
            <div className="flex items-center justify-between gap-1 mb-0.5">
              <span
                className={`text-[10px] font-mono-atc font-bold uppercase ${
                  box.recommended ? 'text-emerald-300' : 'text-cyan-300'
                }`}
              >
                {box.label}
              </span>
              {box.recommended && (
                <span className="flex items-center gap-0.5 text-[9px] font-mono-atc font-bold px-1.5 py-0.2 rounded bg-emerald-500/25 text-emerald-200">
                  <Sparkles className="w-2.5 h-2.5" /> NEXT
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-300 line-clamp-2 leading-snug">
              “{box.phrase}”
            </div>
          </button>
        ))}
      </div>

      {/* Push-to-Talk Mic + Free Text Input */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <button
          type="button"
          onClick={toggleMic}
          disabled={!speechSupported}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg border text-xs font-mono-atc font-bold transition shrink-0 ${
            listening
              ? 'bg-rose-500/30 border-rose-400 text-rose-100 animate-pulse shadow-[0_0_14px_rgba(244,63,94,0.35)]'
              : 'bg-cyan-500/15 hover:bg-cyan-500/25 border-cyan-500/50 text-cyan-200 disabled:opacity-40'
          }`}
          title={
            speechSupported
              ? 'Click to speak your pilot radio call into your microphone'
              : 'Microphone speech recognition is not supported in this browser'
          }
        >
          {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          {listening ? 'SPEAK NOW...' : 'PUSH TO TALK (MIC)'}
        </button>

        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder='Speak with the mic, click a pre-made box above, or type your pilot call (e.g. "Ready to taxi runway 27")...'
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
