/**
 * VHF Aviation Radio Audio + Web Speech API (TTS readbacks & PTT SpeechRecognition)
 */

class RadioVoiceEngine {
  private audioCtx: AudioContext | null = null;
  private muted = false;
  private voices: SpeechSynthesisVoice[] = [];

  constructor() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const loadVoices = () => {
        this.voices = window.speechSynthesis
          .getVoices()
          .filter((v) => v.lang.toLowerCase().startsWith('en'));
      };
      loadVoices();
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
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
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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

    // VHF aviation bandpass filter (300Hz - 3000Hz)
    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.value = type === 'key_down' ? 1650 : 1200;
    bandpass.Q.value = 1.8;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(bandpass);
    bandpass.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
  }

  /**
   * Speaks a pilot readback using Web Speech Synthesis with distinct voice/pitch per aircraft
   */
  speakPilotReadback(text: string, voiceSeed: number, pitch = 1.0, rate = 1.08) {
    if (this.muted) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    this.playRadioSquelch('key_down');

    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-US';
    utter.pitch = Math.max(0.7, Math.min(1.4, pitch));
    utter.rate = Math.max(0.9, Math.min(1.3, rate));
    utter.volume = 0.85;

    if (this.voices.length > 0) {
      utter.voice = this.voices[Math.abs(voiceSeed) % this.voices.length];
    }

    utter.onend = () => {
      this.playRadioSquelch('key_up');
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
