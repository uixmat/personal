/**
 * The receiver's sound: Matt's track through a gentle low-pass that opens as
 * the signal clears. Interface sounds are silent until real files are listed
 * in SFX_FILES (drop them in /public/audio/sfx).
 */

export type Sfx =
  | "hover"
  | "click"
  | "static"
  | "tune"
  | "dissolve"
  | "transmit"
  | "lock"
  | "enter"
  | "scrub"
  | "think"
  | "avatar"
  | "decode";

/** e.g. `click: "/audio/sfx/click.mp3"`. Unlisted sounds stay silent. */
const SFX_FILES: Partial<Record<Sfx, string>> = {
  // Epidemic Sound "Swooshes, Whoosh, Classic, Fast 01": moving between stations.
  tune: "/audio/whoosh.mp3",
  // Epidemic Sound "User Interface, Glitch, Glitch Databend 07": zooming.
  scrub: "/audio/databend.mp3",
  // Epidemic Sound "User Interface, Glitch, Glitch Databend 04": Describe,
  // while the reply is being worked out.
  think: "/audio/databend-think.mp3",
  // Epidemic Sound "User Interface, Glitch, Glitch Abstract Fx": hovering
  // the portrait thumbnail.
  avatar: "/audio/glitch-avatar.mp3",
  // Epidemic Sound "Data Processing, Loading 14": text being received, cut
  // to the length of the decode.
  decode: "/audio/decode.mp3",
};

/** Loudest the zoom texture gets at full scroll speed. */
const SCRUB_LEVEL = 0.55;

const MUSIC_SRC = "/audio/fragments.mp3";
const MUSIC_LEVEL = 0.55;
const MUTE_KEY = "uixmat:muted";

export interface PlayOptions {
  /** −1 (left) … 1 (right). */
  pan?: number;
  /** Semitones, for pitched voices. */
  pitch?: number;
  /** Cut the sound after this many seconds, with a short fade. */
  seconds?: number;
  volume?: number;
}

export class Receiver {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private analyser: AnalyserNode | null = null;
  private music: HTMLAudioElement | null = null;
  private readonly buffers = new Map<Sfx, AudioBuffer>();
  private readonly wave = new Uint8Array(1024);
  private lastHover = 0;
  private scrubVoice: {
    forward: GainNode;
    reverse: GainNode;
    sources: AudioBufferSourceNode[];
  } | null = null;
  private readonly holds = new Map<
    Sfx,
    { gain: GainNode; src: AudioBufferSourceNode }
  >();
  muted = true;

  static storedMuted() {
    try {
      return localStorage.getItem(MUTE_KEY) === "1";
    } catch {
      return false;
    }
  }

  get started() {
    return this.ctx !== null;
  }

  /** Must run inside a user gesture. */
  start(withSound: boolean) {
    if (!this.ctx) {
      this.boot();
    }
    this.setMuted(!withSound);
  }

  setMuted(muted: boolean) {
    if (!(this.ctx && this.master && this.music)) {
      return;
    }
    this.muted = muted;
    try {
      localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
    } catch {
      // Private mode: preference just won't persist.
    }
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(muted ? 0 : 1, now, muted ? 0.15 : 0.6);
    if (muted) {
      setTimeout(() => this.muted && this.music?.pause(), 900);
    } else {
      this.ctx.resume();
      this.music.play().catch(() => undefined);
    }
  }

  /** Muffled (≈300 Hz) to clear (≈18 kHz): the wall the signal comes through. */
  setClarity(clarity: number, seconds = 2) {
    if (!(this.ctx && this.filter)) {
      return;
    }
    const hz = 900 * (18_000 / 900) ** Math.min(1, Math.max(0, clarity));
    this.filter.frequency.setTargetAtTime(
      hz,
      this.ctx.currentTime,
      seconds / 3
    );
  }

  /** Lower the music under a scene; 1 = full. */
  duck(level: number, seconds = 1.2) {
    if (!(this.ctx && this.musicGain)) {
      return;
    }
    this.musicGain.gain.setTargetAtTime(
      MUSIC_LEVEL * level,
      this.ctx.currentTime,
      seconds / 3
    );
  }

  /**
   * The zoom texture: the databend loops silently underneath and fades in
   * with scroll speed, played forward when zooming in and reversed when
   * zooming out. `velocity` is −1 (out, fast) … 1 (in, fast); call it every
   * frame while a zoom is possible, and with 0 when it isn't.
   */
  scrub(velocity: number) {
    const ctx = this.ctx;
    if (!(ctx && this.master)) {
      return;
    }
    if (!this.scrubVoice) {
      const buffer = this.buffers.get("scrub");
      if (!buffer || velocity === 0) {
        return;
      }
      this.scrubVoice = this.makeScrub(ctx, this.master, buffer);
    }
    const v = Math.max(-1, Math.min(1, velocity));
    const now = ctx.currentTime;
    const { forward, reverse, sources } = this.scrubVoice;
    // Quick to swell, slower to fade, so it trails the gesture.
    for (const [gain, amount] of [
      [forward, Math.max(0, v)],
      [reverse, Math.max(0, -v)],
    ] as const) {
      const target = amount ** 0.8 * SCRUB_LEVEL;
      gain.gain.setTargetAtTime(
        target,
        now,
        target > gain.gain.value ? 0.04 : 0.22
      );
    }
    // Faster scrolling bends it slightly sharper.
    for (const src of sources) {
      src.playbackRate.setTargetAtTime(0.9 + Math.abs(v) * 0.25, now, 0.1);
    }
  }

  /**
   * A looping bed that fades in while `on` and fades out (then stops) when
   * switched off; for states that last an unknown time, like waiting on AI.
   */
  hold(name: Sfx, on: boolean, volume = 0.5) {
    const ctx = this.ctx;
    if (!(ctx && this.master)) {
      return;
    }
    const now = ctx.currentTime;
    const current = this.holds.get(name);
    if (!on) {
      if (current) {
        this.holds.delete(name);
        current.gain.gain.cancelScheduledValues(now);
        current.gain.gain.setTargetAtTime(0, now, 0.25);
        current.src.stop(now + 1.6);
      }
      return;
    }
    const buffer = this.buffers.get(name);
    if (current || !buffer) {
      return;
    }
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(volume, now, 0.35);
    gain.connect(this.master);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(gain);
    src.start(now, Math.random() * buffer.duration);
    this.holds.set(name, { gain, src });
  }

  private makeScrub(ctx: AudioContext, out: AudioNode, buffer: AudioBuffer) {
    const reversed = ctx.createBuffer(
      buffer.numberOfChannels,
      buffer.length,
      buffer.sampleRate
    );
    for (let c = 0; c < buffer.numberOfChannels; c += 1) {
      reversed
        .getChannelData(c)
        .set(buffer.getChannelData(c).slice().reverse());
    }
    const voice = (b: AudioBuffer) => {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(out);
      const src = ctx.createBufferSource();
      src.buffer = b;
      src.loop = true;
      src.connect(gain);
      src.start(0, Math.random() * b.duration);
      return { gain, src };
    };
    const f = voice(buffer);
    const r = voice(reversed);
    return { forward: f.gain, reverse: r.gain, sources: [f.src, r.src] };
  }

  /** RMS of the output, 0–1-ish. */
  level = () => {
    if (!this.analyser || this.muted) {
      return 0;
    }
    this.analyser.getByteTimeDomainData(this.wave);
    let sum = 0;
    for (const v of this.wave) {
      const d = (v - 128) / 128;
      sum += d * d;
    }
    return Math.min(1, Math.sqrt(sum / this.wave.length) * 4);
  };

  /** Live waveform bytes for the footer oscilloscope, or null when silent. */
  waveform() {
    if (!this.analyser || this.muted) {
      return null;
    }
    this.analyser.getByteTimeDomainData(this.wave);
    return this.wave;
  }

  play(name: Sfx, options: PlayOptions = {}) {
    const ctx = this.ctx;
    if (!(ctx && this.master) || this.muted) {
      return;
    }
    const file = this.buffers.get(name);
    if (!file && name !== "lock") {
      return;
    }
    if (name === "hover") {
      const t = performance.now();
      if (t - this.lastHover < 60) {
        return;
      }
      this.lastHover = t;
    }
    const out = ctx.createStereoPanner();
    out.pan.value = Math.max(-1, Math.min(1, options.pan ?? 0));
    const vol = ctx.createGain();
    vol.gain.value = options.volume ?? 1;
    vol.connect(out).connect(this.master);

    if (!file) {
      pluck(ctx, vol, options.pitch ?? 0);
      return;
    }
    const src = ctx.createBufferSource();
    src.buffer = file;
    src.playbackRate.value = 2 ** ((options.pitch ?? 0) / 12);
    src.connect(vol);
    src.start();
    if (options.seconds) {
      const end = ctx.currentTime + options.seconds;
      vol.gain.setValueAtTime(
        vol.gain.value,
        Math.max(ctx.currentTime, end - 0.3)
      );
      vol.gain.linearRampToValueAtTime(0, end);
      src.stop(end + 0.05);
    }
  }

  pause() {
    this.ctx?.suspend();
  }

  resume() {
    if (!this.muted) {
      this.ctx?.resume();
    }
  }

  private boot() {
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.master.connect(this.analyser).connect(ctx.destination);

    this.music = new Audio(MUSIC_SRC);
    this.music.loop = true;
    this.music.preload = "auto";
    const source = ctx.createMediaElementSource(this.music);
    this.filter = ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.frequency.value = 2400;
    this.filter.Q.value = 0.9;
    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = MUSIC_LEVEL;
    source.connect(this.filter).connect(this.musicGain).connect(this.master);

    for (const [name, src] of Object.entries(SFX_FILES) as [Sfx, string][]) {
      fetch(src)
        .then((r) => r.arrayBuffer())
        .then((data) => ctx.decodeAudioData(data))
        .then((buffer) => this.buffers.set(name, buffer))
        .catch(() => undefined);
    }
  }
}

const PENTATONIC = [0, 3, 5, 7, 10];

/** The Grid's lock note: a soft pentatonic pluck, pitched left to right. */
function pluck(ctx: AudioContext, out: AudioNode, pitch: number) {
  const step = PENTATONIC[((pitch % 5) + 5) % 5] + Math.floor(pitch / 5) * 12;
  const freq = 440 * 2 ** (step / 12);
  const t = ctx.currentTime;
  for (const [mult, gain, dur, type] of [
    [1, 0.02, 0.6, "sine"],
    [2.005, 0.006, 0.25, "triangle"],
  ] as const) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq * mult;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }
}
