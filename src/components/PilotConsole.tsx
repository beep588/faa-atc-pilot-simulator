import React, { useEffect, useMemo, useRef, useState } from 'react';
import { WordBankChallenge, WordTile } from '../types/pilot';
import {
  isSpeechRecognitionSupported,
  SpeechRecognitionHandle,
  startPushToTalk,
} from '../engine/voiceAudio';
import {
  GripVertical,
  Lightbulb,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';

interface PilotConsoleProps {
  challenge: WordBankChallenge;
  stageKey: string;
  onTransmit: (text: string) => void;
}

const KIND_STYLE: Record<WordTile['kind'], string> = {
  FACILITY: 'bg-sky-500/15 border-sky-400/45 text-sky-200 hover:border-sky-300',
  CALLSIGN: 'bg-yellow-500/15 border-yellow-400/45 text-yellow-200 hover:border-yellow-300',
  ACTION: 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200 hover:border-emerald-300',
  LOCATION: 'bg-violet-500/15 border-violet-400/45 text-violet-200 hover:border-violet-300',
  RUNWAY: 'bg-amber-500/15 border-amber-400/45 text-amber-200 hover:border-amber-300',
};

export const PilotConsole: React.FC<PilotConsoleProps> = ({
  challenge,
  stageKey,
  onTransmit,
}) => {
  const [selectedTiles, setSelectedTiles] = useState<WordTile[]>([]);
  const [typedText, setTypedText] = useState('');
  const [showHint, setShowHint] = useState(false);
  const [dragOverZone, setDragOverZone] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [draggingFromZone, setDraggingFromZone] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const [listening, setListening] = useState(false);
  const [micTranscript, setMicTranscript] = useState('');
  const [micError, setMicError] = useState<string | null>(null);
  const pttRef = useRef<SpeechRecognitionHandle | null>(null);

  const speechSupported = useMemo(() => isSpeechRecognitionSupported(), []);

  // Reset assembled sentence and collapse hint cleanly when the flight stage changes
  useEffect(() => {
    setSelectedTiles([]);
    setTypedText('');
    setShowHint(false);
  }, [stageKey]);

  const usedIds = useMemo(
    () => new Set(selectedTiles.map((t) => t.id)),
    [selectedTiles]
  );

  const availableTiles = useMemo(
    () => challenge.tiles.filter((t) => !usedIds.has(t.id)),
    [challenge.tiles, usedIds]
  );

  const addTile = (tile: WordTile, insertIndex?: number) => {
    setSelectedTiles((prev) => {
      if (prev.some((t) => t.id === tile.id)) return prev;
      if (insertIndex !== undefined && insertIndex >= 0 && insertIndex <= prev.length) {
        const next = [...prev];
        next.splice(insertIndex, 0, tile);
        return next;
      }
      return [...prev, tile];
    });
  };

  const removeTile = (tileId: string) => {
    setSelectedTiles((prev) => prev.filter((t) => t.id !== tileId));
  };

  const reorderTile = (draggedId: string, targetIndex: number) => {
    setSelectedTiles((prev) => {
      const fromIdx = prev.findIndex((t) => t.id === draggedId);
      if (fromIdx === -1 || fromIdx === targetIndex) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  };

  // Drag handlers
  const handleDragStartBank = (e: React.DragEvent, tile: WordTile) => {
    e.dataTransfer.setData('text/plain', tile.id);
    e.dataTransfer.effectAllowed = 'move';
    setDraggingId(tile.id);
    setDraggingFromZone(false);
  };

  const handleDragStartZone = (e: React.DragEvent, tile: WordTile) => {
    e.dataTransfer.setData('text/plain', tile.id);
    e.dataTransfer.effectAllowed = 'move';
    setDraggingId(tile.id);
    setDraggingFromZone(true);
  };

  const handleDropOnZone = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOverZone(false);
    const id = e.dataTransfer.getData('text/plain') || draggingId;
    if (!id) return;
    if (!draggingFromZone) {
      const tile = challenge.tiles.find((t) => t.id === id);
      if (tile) addTile(tile);
    }
    setDraggingId(null);
    setDraggingFromZone(false);
  };

  const handleDropOnZoneTile = (e: React.DragEvent, targetIdx: number) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverZone(false);
    const id = e.dataTransfer.getData('text/plain') || draggingId;
    if (!id) return;
    if (draggingFromZone) {
      reorderTile(id, targetIdx);
    } else {
      const tile = challenge.tiles.find((t) => t.id === id);
      if (tile) addTile(tile, targetIdx);
    }
    setDraggingId(null);
    setDraggingFromZone(false);
  };

  const handleDropOnBank = (e: React.DragEvent) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain') || draggingId;
    if (id && draggingFromZone) {
      removeTile(id);
    }
    setDraggingId(null);
    setDraggingFromZone(false);
  };

  const handleTransmitSentence = () => {
    const parts = [
      ...selectedTiles.map((t) => t.text),
      ...(typedText.trim() ? [typedText.trim()] : []),
    ];
    const assembled = parts.join(', ').trim();
    if (!assembled) return;
    onTransmit(assembled);
    setSelectedTiles([]);
    setTypedText('');
  };

  const hasContent = selectedTiles.length > 0 || typedText.trim().length > 0;

  const toggleMic = () => {
    setMicError(null);
    if (listening) {
      pttRef.current?.stop();
      setListening(false);
      return;
    }
    const handle = startPushToTalk(
      (interim) => setMicTranscript(interim),
      (finalText) => {
        setMicTranscript('');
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
    <footer className="shrink-0 bg-[#090f18] border-t border-slate-800/90 px-3 py-2 space-y-2 z-20">
      {/* Top Strip Above Radio Input: Toggleable Hint Button + 4-W Radio Guide */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setShowHint((v) => !v)}
          className={`flex items-center gap-1 px-2.5 py-0.5 rounded-md border text-[11px] font-mono-atc font-semibold transition shrink-0 ${
            showHint
              ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
              : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-300 hover:text-amber-200'
          }`}
          title="Show a radio phraseology structure hint (Who to, Who you are, Where you are, What you want)"
        >
          <Lightbulb className={`w-3.5 h-3.5 ${showHint ? 'text-amber-300' : 'text-amber-400/80'}`} />
          {showHint ? 'Hide Hint' : 'Hint'}
        </button>

        {showHint ? (
          <div className="flex flex-wrap items-center gap-1.5 flex-1">
            {challenge.hintSteps.map((step, idx) => (
              <div
                key={step.label}
                className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-950/40 border border-amber-500/30 text-[11px]"
              >
                <span className="font-mono-atc font-bold text-amber-300">
                  {idx + 1}. {step.label}:
                </span>
                <span className="text-slate-200">{step.guide}</span>
              </div>
            ))}
          </div>
        ) : (
          <span className="text-[11px] font-mono-atc text-slate-500">
            Build your pilot radio call below or speak with the mic — click Hint if you need help.
          </span>
        )}
      </div>

      {/* Drop Zone Row: Drag words here + Mic + Transmit */}
      <div className="flex items-stretch gap-2">
        <button
          type="button"
          onClick={toggleMic}
          disabled={!speechSupported}
          className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-mono-atc font-bold transition shrink-0 ${
            listening
              ? 'bg-rose-500/30 border-rose-400 text-rose-100 animate-pulse shadow-[0_0_14px_rgba(244,63,94,0.35)]'
              : 'bg-cyan-500/15 hover:bg-cyan-500/25 border-cyan-500/50 text-cyan-200 disabled:opacity-40'
          }`}
          title={
            speechSupported
              ? 'Push-to-Talk: Speak your radio call into your microphone'
              : 'SpeechRecognition unavailable in this browser'
          }
        >
          {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          {listening ? 'LISTENING...' : 'PTT MIC'}
        </button>

        {/* Drag-and-Drop + Direct Typing Sentence Assembly Zone */}
        <div
          onClick={() => inputRef.current?.focus()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOverZone(true);
          }}
          onDragLeave={() => setDragOverZone(false)}
          onDrop={handleDropOnZone}
          className={`flex-1 min-h-[44px] rounded-lg border-2 border-dashed px-2.5 py-1.5 flex flex-wrap items-center gap-1.5 cursor-text transition ${
            dragOverZone
              ? 'bg-cyan-950/50 border-cyan-400 shadow-[0_0_16px_rgba(34,211,238,0.22)]'
              : 'bg-slate-950/90 border-slate-700/90 focus-within:border-cyan-400/80'
          }`}
        >
          {listening && micTranscript ? (
            <span className="text-xs font-mono-atc text-rose-200 italic">
              🎙️ “{micTranscript}”
            </span>
          ) : (
            <>
              {selectedTiles.map((tile, idx) => (
                <div
                  key={tile.id}
                  draggable
                  onDragStart={(e) => handleDragStartZone(e, tile)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => handleDropOnZoneTile(e, idx)}
                  className={`flex items-center gap-1 px-2 py-1 rounded-md border text-xs font-mono-atc font-semibold cursor-grab active:cursor-grabbing select-none shadow-sm ${KIND_STYLE[tile.kind]}`}
                >
                  <GripVertical className="w-3 h-3 opacity-60" />
                  <span>{tile.text}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeTile(tile.id);
                    }}
                    className="ml-0.5 opacity-70 hover:opacity-100"
                    title="Remove word"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
              <input
                ref={inputRef}
                type="text"
                value={typedText}
                onChange={(e) => setTypedText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleTransmitSentence();
                  } else if (e.key === 'Backspace' && typedText === '' && selectedTiles.length > 0) {
                    setSelectedTiles((prev) => prev.slice(0, -1));
                  }
                }}
                placeholder={
                  selectedTiles.length === 0
                    ? 'Type your radio call here, drag word tiles below, or use PTT MIC...'
                    : 'Type more or press Enter...'
                }
                className="flex-1 min-w-[160px] bg-transparent border-none outline-none text-xs font-mono-atc text-slate-100 placeholder:text-slate-500 py-1"
              />
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setSelectedTiles([]);
            setTypedText('');
          }}
          disabled={!hasContent}
          className="px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-35 border border-slate-700 text-slate-300 transition shrink-0"
          title="Clear words"
        >
          <RotateCcw className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={handleTransmitSentence}
          disabled={!hasContent}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-35 text-slate-950 text-xs font-bold tracking-wide transition shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
          TRANSMIT
        </button>
      </div>

      {/* Shuffled Word Bank (Drag tiles up into the radio box!) */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDropOnBank}
        className="flex flex-wrap items-center gap-1.5 pt-0.5"
      >
        <span className="text-[10px] font-mono-atc font-bold text-slate-400 uppercase mr-1">
          Word Bank:
        </span>
        {availableTiles.map((tile) => (
          <div
            key={tile.id}
            draggable
            onDragStart={(e) => handleDragStartBank(e, tile)}
            onClick={() => addTile(tile)}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md border text-xs font-mono-atc font-medium cursor-grab active:cursor-grabbing select-none transition hover:-translate-y-0.5 ${KIND_STYLE[tile.kind]}`}
            title="Drag into the radio box above (or click to add)"
          >
            <GripVertical className="w-3 h-3 opacity-50" />
            <span>{tile.text}</span>
          </div>
        ))}
      </div>

      {micError && (
        <div className="text-[11px] font-mono-atc text-rose-400">{micError}</div>
      )}
    </footer>
  );
};
