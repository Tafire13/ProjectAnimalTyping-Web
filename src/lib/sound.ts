type ToneOptions = {
  to?: number;
  duration?: number;
  type?: OscillatorType;
  volume?: number;
  delay?: number;
};

type AudioContextConstructor = typeof AudioContext;

class SoundEngine {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private muted = false;
  private lastHoverAt = 0;
  private lastKeyAt = 0;

  constructor() {
    if (typeof window !== "undefined") {
      this.muted = window.localStorage.getItem("animal-typing-muted") === "1";
    }
  }

  get isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (typeof window === "undefined") return;

    if (!this.context) {
      const AudioContextClass: AudioContextConstructor | undefined =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: AudioContextConstructor })
          .webkitAudioContext;

      if (!AudioContextClass) return;

      this.context = new AudioContextClass();
      this.master = this.context.createGain();
      this.master.gain.value = this.muted ? 0 : 0.55;
      this.master.connect(this.context.destination);
    }

    if (this.context.state === "suspended") {
      void this.context.resume();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (typeof window !== "undefined") {
      window.localStorage.setItem("animal-typing-muted", muted ? "1" : "0");
    }
    if (this.master && this.context) {
      this.master.gain.setTargetAtTime(
        muted ? 0 : 0.55,
        this.context.currentTime,
        0.02,
      );
    }
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) this.click();
    return this.muted;
  }

  private tone(freq: number, options: ToneOptions = {}): void {
    if (this.muted) return;
    const context = this.context;
    const master = this.master;
    if (!context || !master) return;

    const {
      to,
      duration = 0.12,
      type = "sine",
      volume = 0.05,
      delay = 0,
    } = options;

    const start = context.currentTime + delay;
    const end = start + duration;
    const oscillator = context.createOscillator();
    const gain = context.createGain();

    oscillator.type = type;
    oscillator.frequency.setValueAtTime(Math.max(30, freq), start);
    if (to) {
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(30, to), end);
    }

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);

    oscillator.connect(gain);
    gain.connect(master);
    oscillator.start(start);
    oscillator.stop(end + 0.03);
  }

  click(): void {
    this.tone(480, {
      to: 640,
      duration: 0.055,
      type: "triangle",
      volume: 0.045,
    });
  }

  hover(): void {
    const now = performance.now();
    if (now - this.lastHoverAt < 90) return;
    this.lastHoverAt = now;
    this.tone(820, { duration: 0.025, volume: 0.012 });
  }

  key(): void {
    const now = performance.now();
    if (now - this.lastKeyAt < 38) return;
    this.lastKeyAt = now;
    this.tone(760 + Math.random() * 260, {
      duration: 0.018,
      type: "sine",
      volume: 0.008,
    });
  }

  join(): void {
    this.tone(520, { duration: 0.09, type: "triangle", volume: 0.04 });
    this.tone(780, {
      duration: 0.12,
      type: "triangle",
      volume: 0.04,
      delay: 0.08,
    });
  }

  leave(): void {
    this.tone(420, { to: 300, duration: 0.16, type: "triangle", volume: 0.035 });
  }

  notify(): void {
    this.tone(880, { duration: 0.07, type: "sine", volume: 0.03 });
    this.tone(1100, {
      duration: 0.09,
      type: "sine",
      volume: 0.03,
      delay: 0.07,
    });
  }

  error(): void {
    this.tone(220, { to: 150, duration: 0.18, type: "square", volume: 0.04 });
  }

  starting(): void {
    this.tone(392, { duration: 0.1, type: "triangle", volume: 0.05 });
    this.tone(523, { duration: 0.1, type: "triangle", volume: 0.05, delay: 0.09 });
    this.tone(659, { duration: 0.14, type: "triangle", volume: 0.05, delay: 0.18 });
  }

  countdown(value: number): void {
    const final = value <= 1;
    this.tone(final ? 880 : 620, {
      duration: final ? 0.16 : 0.08,
      type: "square",
      volume: final ? 0.055 : 0.04,
    });
  }

  playing(): void {
    const notes = [523, 659, 784, 1047];
    notes.forEach((note, index) => {
      this.tone(note, {
        duration: 0.16,
        type: "triangle",
        volume: 0.055,
        delay: index * 0.08,
      });
    });
  }

  correct(): void {
    const notes = [660, 880, 1320];
    notes.forEach((note, index) => {
      this.tone(note, {
        duration: 0.12,
        type: "triangle",
        volume: 0.05,
        delay: index * 0.045,
      });
    });
  }

  wrong(): void {
    this.tone(180, { to: 110, duration: 0.2, type: "sawtooth", volume: 0.045 });
  }

  spawn(): void {
    this.tone(280 + Math.random() * 120, {
      to: 480,
      duration: 0.07,
      type: "sine",
      volume: 0.018,
    });
  }

  gameover(): void {
    const notes = [784, 659, 523, 392];
    notes.forEach((note, index) => {
      this.tone(note, {
        duration: 0.24,
        type: "triangle",
        volume: 0.055,
        delay: index * 0.16,
      });
    });
  }
}

export const sound = new SoundEngine();
