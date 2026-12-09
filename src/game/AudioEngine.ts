/**
 * Zero-dependency Web Audio synth for arcade kei-truck engine, tire drift screech,
 * Japanese kei horn, and anime isekai portal chimes.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private wilhelmBuffer: AudioBuffer | null = null;
  private wilhelmChecked = false;

  public muted = false;

  constructor() {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.resumeIfNeeded();
      }
    });
  }

  public resumeIfNeeded(): void {
    if (!this.ctx || this.muted) return;
    if (this.ctx.state !== 'running') {
      void this.ctx.resume().catch(() => {});
    }
  }

  public unlock(): void {
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession && nav.audioSession.type !== 'playback') {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // ignore unsupported browsers
    }

    if (this.ctx) {
      if (this.ctx.state !== 'running') {
        void this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    if (this.ctx.state !== 'running') {
      void this.ctx.resume().catch(() => {});
    }

    // Optional drop-in hook: decode public/audio/wilhelm.mp3 into Web Audio (never spawns a 2nd <audio> tag that interrupts iOS BGM!)
    if (!this.wilhelmChecked) {
      this.wilhelmChecked = true;
      void fetch('/audio/wilhelm.mp3')
        .then(async (res) => {
          const ct = res.headers.get('content-type') || '';
          if (!res.ok || (!ct.startsWith('audio/') && !ct.includes('octet-stream'))) return;
          const buf = await res.arrayBuffer();
          if (this.ctx) {
            this.wilhelmBuffer = await this.ctx.decodeAudioData(buf);
          }
        })
        .catch(() => {});
    }

    // Kei-truck buzzy 3-cylinder engine hum
    const engOsc = this.ctx.createOscillator();
    const engFilter = this.ctx.createBiquadFilter();
    const engGain = this.ctx.createGain();
    engOsc.type = 'sawtooth';
    engOsc.frequency.value = 65;
    engFilter.type = 'lowpass';
    engFilter.frequency.value = 260;
    engGain.gain.value = 0.0;

    engOsc.connect(engFilter);
    engFilter.connect(engGain);
    engGain.connect(this.ctx.destination);
    engOsc.start();
    this.engineOsc = engOsc;
    this.engineGain = engGain;

    // Tire screech noise loop + reusable noise buffer for vocal grit
    const bufSize = this.ctx.sampleRate * 1.5;
    const noiseBuf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = noiseBuf;

    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1450;
    filter.Q.value = 7.5;

    const screechGain = this.ctx.createGain();
    screechGain.gain.value = 0;

    noiseSrc.connect(filter);
    filter.connect(screechGain);
    screechGain.connect(this.ctx.destination);
    noiseSrc.start();

    this.screechFilter = filter;
    this.screechGain = screechGain;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted && this.ctx) {
      this.engineGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      this.screechGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
  }

  public updateContinuous(
    active: boolean,
    rpmNorm: number,
    speedMs: number,
    slipAngleRad: number,
    isDrifting: boolean
  ): void {
    if (!this.ctx || !this.engineOsc || !this.engineGain || !this.screechGain || !this.screechFilter) {
      return;
    }

    const now = this.ctx.currentTime;
    if (this.muted || !active) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      this.screechGain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }

    const targetFreq = 58 + rpmNorm * 145 + Math.abs(speedMs) * 0.9;
    this.engineOsc.frequency.setTargetAtTime(targetFreq, now, 0.05);
    this.engineGain.gain.setTargetAtTime(0.032 + rpmNorm * 0.028, now, 0.06);

    const slipIntensity = isDrifting && Math.abs(speedMs) > 10 ? Math.min(1, Math.abs(slipAngleRad) / 0.5) : 0;
    this.screechFilter.frequency.setTargetAtTime(1250 + slipIntensity * 650, now, 0.05);
    this.screechGain.gain.setTargetAtTime(slipIntensity * 0.05, now, 0.05);
  }

  public playIsekaiPortal(combo: number): void {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    const basePitch = 440 * Math.pow(1.06, Math.min(12, combo - 1));

    // Anime sparkle arpeggio + bass punch
    const notes = [basePitch, basePitch * 1.25, basePitch * 1.5, basePitch * 2];
    notes.forEach((freq, idx) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.045;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      osc.connect(gain);
      gain.connect(this.ctx!.destination);
      osc.start(t);
      osc.stop(t + 0.36);
    });

    // Punchy comical boop thud
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(175, now);
    sub.frequency.exponentialRampToValueAtTime(48, now + 0.16);
    subGain.gain.setValueAtTime(0.18, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    sub.connect(subGain);
    subGain.connect(this.ctx.destination);
    sub.start(now);
    sub.stop(now + 0.2);
  }

  /**
   * Comical deadpan thud + wet squelch for the @WagieWeeb cameo (no magical isekai chime!).
   */
  public playDevSplat(): void {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Heavy dull cartoon thud
    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(145, now);
    thud.frequency.exponentialRampToValueAtTime(36, now + 0.22);
    thudGain.gain.setValueAtTime(0.32, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    thud.connect(thudGain);
    thudGain.connect(ctx.destination);
    thud.start(now);
    thud.stop(now + 0.26);

    // Filtered noise squelch
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(920, now);
      bp.frequency.exponentialRampToValueAtTime(220, now + 0.28);
      bp.Q.value = 3.2;

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.28, now + 0.02);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(ctx.destination);
      noise.start(now);
      noise.stop(now + 0.32);
    }
  }

  public playHorn(): void {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    // Dual-tone Japanese kei-truck "BEEP-BEEP!"
    for (const freq of [415, 520]) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 900;

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.08, now + 0.015);
      gain.gain.setValueAtTime(0.08, now + 0.13);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.22);
    }
  }

  public playCliffWipeout(): void {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    // Classic cartoon/anime falling whistle slide!
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 1.15);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.25);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 1.3);
  }

  /**
   * Plays a cheesy cartoon/anime scream when a moot gets launched into the sky.
   * 5% chance of the iconic Wilhelm scream! Returns true if Wilhelm triggered.
   */
  public playMootScream(): boolean {
    const isWilhelm = Math.random() < 0.05;
    if (this.muted) return isWilhelm;
    this.unlock();
    if (!this.ctx) return isWilhelm;

    if (isWilhelm) {
      if (this.wilhelmBuffer && this.ctx) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.wilhelmBuffer;
        const g = this.ctx.createGain();
        g.gain.value = 0.78;
        src.connect(g);
        g.connect(this.ctx.destination);
        src.start();
        return true;
      }
      this.synthWilhelmScream();
      return true;
    }

    const styles = ['classic_aaah', 'falsetto_yeet', 'deep_noooo', 'helium_squeak', 'anime_nani'] as const;
    const pick = styles[Math.floor(Math.random() * styles.length)];
    this.synthCheesyScream(pick);
    return false;
  }

  /**
   * Multi-formant vocal synth helper: glottal sawtooth + vibrato + breathy noise
   * routed through 3 parallel vocal-tract bandpass filters (F1, F2, F3) for unmistakably vocal screams!
   */
  private triggerVocalFormant(opts: {
    duration: number;
    pitchKeyframes: Array<[number, number]>; // [timeOffsetSec, hz]
    formants: [number, number, number];
    vibratoHz: number;
    vibratoDepth: number;
    grit: number;
    volume: number;
  }): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const voiceOsc = ctx.createOscillator();
    voiceOsc.type = 'sawtooth';
    voiceOsc.frequency.setValueAtTime(opts.pitchKeyframes[0][1], now);
    for (let i = 1; i < opts.pitchKeyframes.length; i++) {
      const [tOff, hz] = opts.pitchKeyframes[i];
      voiceOsc.frequency.exponentialRampToValueAtTime(Math.max(55, hz), now + tOff);
    }

    // Vocal vibrato
    const vib = ctx.createOscillator();
    const vibGain = ctx.createGain();
    vib.frequency.value = opts.vibratoHz;
    vibGain.gain.value = opts.vibratoDepth;
    vib.connect(vibGain);
    vibGain.connect(voiceOsc.frequency);

    // Master envelope with Doppler fade-out as moot flies into orbit
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.001, now);
    masterGain.gain.linearRampToValueAtTime(opts.volume, now + 0.035);
    masterGain.gain.setValueAtTime(opts.volume * 0.9, now + opts.duration * 0.45);
    masterGain.gain.exponentialRampToValueAtTime(0.001, now + opts.duration);
    masterGain.connect(ctx.destination);

    // Source bus (glottal pulse + optional raspy breath noise)
    const srcBus = ctx.createGain();
    srcBus.gain.value = 1.0;
    voiceOsc.connect(srcBus);

    let noiseSrc: AudioBufferSourceNode | null = null;
    if (opts.grit > 0 && this.noiseBuffer) {
      noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = this.noiseBuffer;
      const nGain = ctx.createGain();
      nGain.gain.value = opts.grit;
      noiseSrc.connect(nGain);
      nGain.connect(srcBus);
      noiseSrc.start(now);
      noiseSrc.stop(now + opts.duration + 0.05);
    }

    // 3 Vocal-Tract Formant Resonators (F1, F2, F3)
    const qVals = [5.5, 8.0, 10.0];
    const gains = [1.0, 0.72, 0.4];
    opts.formants.forEach((freq, idx) => {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(freq, now);
      // Slight mouth-opening formant shift
      bp.frequency.exponentialRampToValueAtTime(freq * 0.84, now + opts.duration);
      bp.Q.value = qVals[idx];

      const g = ctx.createGain();
      g.gain.value = gains[idx];
      srcBus.connect(bp);
      bp.connect(g);
      g.connect(masterGain);
    });

    voiceOsc.start(now);
    vib.start(now);
    voiceOsc.stop(now + opts.duration + 0.05);
    vib.stop(now + opts.duration + 0.05);
  }

  private synthWilhelmScream(): void {
    // Iconic 2-part raspy "aaAAH-aaahhh!" Wilhelm pitch contour & nasal open-vowel formants
    this.triggerVocalFormant({
      duration: 1.08,
      pitchKeyframes: [
        [0.0, 410],
        [0.11, 615], // sharp panicked initial peak ("aaAAH-")
        [0.24, 520], // quick glottal dip
        [0.34, 575], // second cry peak ("-AAAHH")
        [0.72, 340], // dramatic descending tail
        [1.08, 215],
      ],
      formants: [780, 1380, 2680],
      vibratoHz: 11.5,
      vibratoDepth: 16,
      grit: 0.42,
      volume: 0.34,
    });
  }

  private synthCheesyScream(
    style: 'classic_aaah' | 'falsetto_yeet' | 'deep_noooo' | 'helium_squeak' | 'anime_nani'
  ): void {
    const jitter = 0.92 + Math.random() * 0.16;

    if (style === 'classic_aaah') {
      // Classic cartoon "WAAAAaaahhh!" flying off into the distance
      this.triggerVocalFormant({
        duration: 0.92,
        pitchKeyframes: [
          [0.0, 520 * jitter],
          [0.12, 610 * jitter],
          [0.92, 230 * jitter],
        ],
        formants: [730, 1220, 2500],
        vibratoHz: 9,
        vibratoDepth: 12,
        grit: 0.25,
        volume: 0.26,
      });
    } else if (style === 'falsetto_yeet') {
      // Goofy-style cartoon yodel "YAA-HOO-HOO-HOOEY!"
      this.triggerVocalFormant({
        duration: 1.05,
        pitchKeyframes: [
          [0.0, 460 * jitter],
          [0.14, 830 * jitter],
          [0.28, 560 * jitter],
          [0.42, 760 * jitter],
          [0.58, 490 * jitter],
          [1.05, 280 * jitter],
        ],
        formants: [620, 1520, 2650],
        vibratoHz: 14,
        vibratoDepth: 22,
        grit: 0.18,
        volume: 0.25,
      });
    } else if (style === 'deep_noooo') {
      // Dramatic low anime "NOOOOOOO!"
      this.triggerVocalFormant({
        duration: 0.95,
        pitchKeyframes: [
          [0.0, 255 * jitter],
          [0.15, 285 * jitter],
          [0.95, 145 * jitter],
        ],
        formants: [460, 880, 2350],
        vibratoHz: 7.5,
        vibratoDepth: 8,
        grit: 0.28,
        volume: 0.29,
      });
    } else if (style === 'helium_squeak') {
      // Tiny panicked chibi "EEEeeeK!!"
      this.triggerVocalFormant({
        duration: 0.62,
        pitchKeyframes: [
          [0.0, 740 * jitter],
          [0.16, 1080 * jitter],
          [0.62, 540 * jitter],
        ],
        formants: [540, 2150, 3050],
        vibratoHz: 16,
        vibratoDepth: 28,
        grit: 0.15,
        volume: 0.21,
      });
    } else {
      // Panicked 2-beat anime "NA-NIII?!"
      this.triggerVocalFormant({
        duration: 0.68,
        pitchKeyframes: [
          [0.0, 390 * jitter],
          [0.14, 370 * jitter],
          [0.24, 710 * jitter],
          [0.68, 590 * jitter],
        ],
        formants: [690, 1780, 2750],
        vibratoHz: 12,
        vibratoDepth: 14,
        grit: 0.22,
        volume: 0.25,
      });
    }
  }

  public playFinishFanfare(): void {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((freq, idx) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.08;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.13, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.65);
      osc.connect(gain);
      gain.connect(this.ctx!.destination);
      osc.start(t);
      osc.stop(t + 0.7);
    });
  }
}
