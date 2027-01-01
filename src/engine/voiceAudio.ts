/**
 * VHF Aviation Radio Audio + Web Speech API (Customizable ATC & distinct Pilot TTS voices + PTT Mic)
 */

export interface VoiceSettings {
  atcVoiceURI: string; // '' = System Default
  pilotVoiceMode: 'AUTO_DISTINCT' | 'CUSTOM';
  pilotVoiceURI: string;
  speechRate: number; // 0.85 - 1.35
  aiChatterAudio: boolean;
}

export interface AvailableVoice {
  voiceURI: string;
  name: string;
  lang: string;
  isDefault: boolean;
}

class RadioVoiceEngine {
  private audioCtx: AudioContext | null = null;
  private muted = false;
  private voices: SpeechSynthesisVoice[] = [];
  private listeners = new Set<() => void>();
  private settings: VoiceSettings = {
    atcVoiceURI: '',
    pilotVoiceMode: 'AUTO_DISTINCT',
    pilotVoiceURI: '',
    speechRate: 1.06,
    aiChatterAudio: true,
  };

  constructor() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const loadVoices = () => {
        const all = window.speechSynthesis.getVoices();
        const en = all.filter((v) => v.lang.toLowerCase().startsWith('en'));
        this.voices = en.length > 0 ? en : all;
        this.listeners.forEach((fn) => fn());
      };
      loadVoices();
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
  }

  subscribeVoices(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  getAvailableVoices(): AvailableVoice[] {
    return this.voices.map((v) => ({
      voiceURI: v.voiceURI,
      name: v.name,
      lang: v.lang,
      isDefault: v.default,
    }));
  }

  getSettings(): VoiceSettings {
    return { ...this.settings };
  }

  updateSettings(partial: Partial<VoiceSettings>) {
    this.settings = { ...this.settings, ...partial };
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  private getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        this.audioCtx = new Ctx();
      }
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  /**
   * Plays a crisp VHF aviation radio squelch click + bandpass static burst
   */
  playRadioSquelch(type: 'key_down' | 'key_up' | 'alert' = 'key_down') {
    if (this.muted) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    if (type === 'alert') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.setValueAtTime(660, now + 0.12);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.28);
      return;
    }

    const duration = type === 'key_down' ? 0.085 : 0.065;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.65;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;

    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.value = type === 'key_down' ? 1650 : 1200;
    bandpass.Q.value = 1.8;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.085, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(bandpass);
    bandpass.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
  }

  private resolveAtcVoice(): SpeechSynthesisVoice | null {
    if (this.voices.length === 0) return null;
    if (this.settings.atcVoiceURI) {
      const chosen = this.voices.find((v) => v.voiceURI === this.settings.atcVoiceURI);
      if (chosen) return chosen;
    }
    return this.voices.find((v) => v.default) ?? this.voices[0] ?? null;
  }

  private resolvePilotVoice(voiceSeed: number): SpeechSynthesisVoice | null {
    if (this.voices.length === 0) return null;
    if (this.settings.pilotVoiceMode === 'CUSTOM' && this.settings.pilotVoiceURI) {
      const chosen = this.voices.find((v) => v.voiceURI === this.settings.pilotVoiceURI);
      if (chosen) return chosen;
    }
    // Prefer voices OTHER than the ATC voice so pilots clearly sound different from ATC!
    const atcVoice = this.resolveAtcVoice();
    const otherVoices = atcVoice
      ? this.voices.filter((v) => v.voiceURI !== atcVoice.voiceURI)
      : this.voices;
    const pool = otherVoices.length > 0 ? otherVoices : this.voices;
    return pool[Math.abs(voiceSeed) % pool.length] ?? null;
  }

  /**
   * Speaks an ATC transmission using the user's selected/default ATC voice.
   * Calls `onComplete` right after ATC finishes speaking (with a safe fallback timer).
   */
  speakAtc(text: string, isPriority = true, onComplete?: () => void) {
    const finishOnce = (() => {
      let called = false;
      return () => {
        if (called) return;
        called = true;
        onComplete?.();
      };
    })();

    const estMs = Math.max(900, Math.min(7500, Math.round((text.length * 58) / this.settings.speechRate)));

    if (this.muted || (!isPriority && !this.settings.aiChatterAudio)) {
      if (onComplete) setTimeout(finishOnce, Math.min(2200, estMs * 0.45));
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      if (onComplete) setTimeout(finishOnce, Math.min(2200, estMs * 0.45));
      return;
    }

    // If this is a direct ATC instruction for the player, interrupt background chatter cleanly
    if (isPriority && window.speechSynthesis.pending) {
      window.speechSynthesis.cancel();
    }

    this.playRadioSquelch('key_down');
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-US';
    utter.pitch = 1.0;
    utter.rate = Math.max(0.8, Math.min(1.4, this.settings.speechRate));
    utter.volume = isPriority ? 0.92 : 0.72;

    const voice = this.resolveAtcVoice();
    if (voice) utter.voice = voice;

    // Safety fallback timer in case browser SpeechSynthesis drops onend
    const safetyTimer = setTimeout(finishOnce, estMs + 2500);

    utter.onend = () => {
      clearTimeout(safetyTimer);
      this.playRadioSquelch('key_up');
      setTimeout(finishOnce, 320);
    };
    utter.onerror = () => {
      clearTimeout(safetyTimer);
      finishOnce();
    };
    window.speechSynthesis.speak(utter);
  }

  /**
   * Speaks a pilot transmission with a distinct voice & pitch per aircraft.
   * Calls `onComplete` right after the pilot finishes speaking.
   */
  speakPilotReadback(
    text: string,
    voiceSeed: number,
    pitch = 1.0,
    rate?: number,
    isAmbient = false,
    onComplete?: () => void
  ) {
    const finishOnce = (() => {
      let called = false;
      return () => {
        if (called) return;
        called = true;
        onComplete?.();
      };
    })();

    const effectiveRate = Math.max(0.85, Math.min(1.38, rate ?? this.settings.speechRate));
    const estMs = Math.max(800, Math.min(6000, Math.round((text.length * 55) / effectiveRate)));

    if (this.muted || (isAmbient && !this.settings.aiChatterAudio)) {
      if (onComplete) setTimeout(finishOnce, Math.min(1800, estMs * 0.4));
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      if (onComplete) setTimeout(finishOnce, Math.min(1800, estMs * 0.4));
      return;
    }

    // Avoid queueing huge backlogs of ambient chatter
    if (isAmbient && window.speechSynthesis.speaking && !onComplete) {
      return;
    }

    this.playRadioSquelch('key_down');

    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-US';
    utter.pitch = Math.max(0.72, Math.min(1.38, pitch));
    utter.rate = effectiveRate;
    utter.volume = isAmbient ? 0.72 : 0.88;

    const voice = this.resolvePilotVoice(voiceSeed);
    if (voice) utter.voice = voice;

    const safetyTimer = setTimeout(finishOnce, estMs + 2500);

    utter.onend = () => {
      clearTimeout(safetyTimer);
      this.playRadioSquelch('key_up');
      setTimeout(finishOnce, 250);
    };
    utter.onerror = () => {
      clearTimeout(safetyTimer);
      finishOnce();
    };

    window.speechSynthesis.speak(utter);
  }
}

export const radioVoice = new RadioVoiceEngine();

export interface SpeechRecognitionHandle {
  stop: () => void;
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

/**
 * Starts Web Speech API Push-to-Talk microphone recognition
 */
export function startPushToTalk(
  onInterim: (transcript: string) => void,
  onFinal: (transcript: string) => void,
  onError: (msg: string) => void,
  onEnd: () => void
): SpeechRecognitionHandle | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, new () => {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void;
    onerror: (ev: { error: string }) => void;
    onend: () => void;
    start: () => void;
    stop: () => void;
  }>;

  const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!SR) {
    onError('SpeechRecognition is not supported in this browser.');
    return null;
  }

  const recognition = new SR();
  recognition.lang = 'en-US';
  recognition.continuous = false;
  recognition.interimResults = true;

  let finalText = '';
  recognition.onresult = (event) => {
    let interim = '';
    for (let i = 0; i < event.results.length; i++) {
      const res = event.results[i];
      if (res.isFinal) {
        finalText += res[0].transcript + ' ';
      } else {
        interim += res[0].transcript;
      }
    }
    if (interim) onInterim(interim.trim());
    if (finalText.trim()) onFinal(finalText.trim());
  };

  recognition.onerror = (ev) => {
    onError(`Mic error: ${ev.error}`);
  };

  recognition.onend = () => {
    onEnd();
  };

  recognition.start();
  return {
    stop: () => {
      try {
        recognition.stop();
      } catch {
        // ignore
      }
    },
  };
}
