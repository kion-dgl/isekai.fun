/**
 * Continuous Eurobeat Radio BGM player (Desktop + Mobile iOS/Android hardened):
 * - Plays bundled Suno OST tracks continuously across retries, menus, and stages
 *   so lyrics & choruses always kick in instead of resetting on quick wipeouts!
 * - Reuses a SINGLE HTMLAudioElement so iOS Safari never blocks track-to-track
 *   transitions in `onended` outside a user gesture.
 * - Avoids iOS AVPlayer `playbackRate` silence/stutter bugs (never drops < 0.5
 *   and keeps steady 1.0x on iOS).
 * - Automatically resumes on touch/pointer/visibility recovery if mobile OS
 *   temporarily interrupts audio.
 */

const DB_NAME = 'truckkun_music_db_v1';
const STORE_NAME = 'tracks';
const TRACK_KEY = 'custom_bgm';

interface StoredTrack {
  name: string;
  blob: Blob;
}

interface PlaylistTrack {
  url: string;
  title: string;
}

const BUNDLED_PLAYLIST: PlaylistTrack[] = [
  { url: '/audio/stage1.mp3', title: 'Truck-Kun Express' },
  { url: '/audio/stage2.mp3', title: 'No Guardrails Tonight' },
  { url: '/audio/stage3.mp3', title: 'Shadowban Drifting' },
  { url: '/audio/stage4.mp3', title: 'Gas Gas Isekai' },
  { url: '/audio/track5.mp3', title: 'Gutter Hook Heaven' },
  { url: '/audio/track6.mp3', title: 'Community Note Drift' },
  { url: '/audio/track7.mp3', title: 'Shibuya Scramble Run' },
  { url: '/audio/track8.mp3', title: 'Ratio Overdrive' },
  { url: '/audio/track9.mp3', title: 'Kei Truck To Another World' },
  { url: '/audio/track10.mp3', title: 'Timeline Abyss' },
  { url: '/audio/track11.mp3', title: 'Night Of The Kei Truck' },
  { url: '/audio/track12.mp3', title: 'Night Of The Kei Truck (Turbo)' },
  { url: '/audio/track13.mp3', title: 'Main Character Delivery' },
  { url: '/audio/track14.mp3', title: 'Main Character Delivery (Hyper)' },
  { url: '/audio/track15.mp3', title: 'Final Stage Goddess' },
  { url: '/audio/track16.mp3', title: 'Final Stage Goddess (Overdrive)' },
  { url: '/audio/track17.mp3', title: 'Cyber Drift Overdrive' },
  { url: '/audio/track18.mp3', title: 'Cyber Drift Overdrive (Neon)' },
  { url: '/audio/track19.mp3', title: 'Blue Check Breakdown' },
  { url: '/audio/track20.mp3', title: 'Blue Check Breakdown (Ratio)' },
];

function detectIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function configureMobileAudioSession(): void {
  try {
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession && nav.audioSession.type !== 'playback') {
      nav.audioSession.type = 'playback';
    }
  } catch {
    // Not supported on this browser
  }
}

export class MusicPlayer {
  private audioEl: HTMLAudioElement | null = null;
  private customUrl: string | null = null;
  private customName: string | null = null;
  // Populate bundled playlist synchronously so instant mobile taps never race network HEAD checks!
  private playlist: PlaylistTrack[] = [...BUNDLED_PLAYLIST];
  private playlistIndex = Math.floor(Math.random() * BUNDLED_PLAYLIST.length);
  private activeUrl: string | null = null;
  private wantPlaying = false;
  private lastAppliedRate = 1.0;
  private rateUpdateCooldown = 0;
  private consecutiveErrors = 0;
  private onTrackChangeCb: (() => void) | null = null;
  private readonly isIOS = detectIOS();

  public enabled = true;
  public volume = 0.56;

  public async init(onTrackChange?: () => void): Promise<void> {
    this.onTrackChangeCb = onTrackChange ?? null;
    this.onTrackChangeCb?.();

    // Restore optional custom uploaded track from IndexedDB
    try {
      const saved = await this.loadFromDb();
      if (saved) {
        this.setCustomBlob(saved.blob, saved.name);
        this.onTrackChangeCb?.();
      }
    } catch {
      // Ignore IndexedDB errors
    }

    // Recover automatically if mobile browser backgrounds & returns to foreground
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.resumeIfNeeded();
      }
    });
  }

  public async uploadFile(file: File): Promise<string> {
    this.setCustomBlob(file, file.name);
    try {
      await this.saveToDb({ name: file.name, blob: file });
    } catch {
      // Non-fatal
    }
    if (this.wantPlaying && this.enabled) {
      this.ensurePlaying();
    }
    this.onTrackChangeCb?.();
    return file.name;
  }

  public async clearCustomTrack(): Promise<void> {
    if (this.customUrl) {
      URL.revokeObjectURL(this.customUrl);
      this.customUrl = null;
    }
    this.customName = null;
    this.activeUrl = null;
    if (this.wantPlaying && this.enabled && this.playlist.length > 0) {
      this.ensurePlaying();
    } else if (this.audioEl) {
      this.audioEl.pause();
    }
    try {
      await this.deleteFromDb();
    } catch {
      // ignore
    }
    this.onTrackChangeCb?.();
  }

  public hasCustomTrack(): boolean {
    return this.customUrl !== null;
  }

  private setCustomBlob(blob: Blob, name: string): void {
    if (this.customUrl) {
      URL.revokeObjectURL(this.customUrl);
    }
    this.customUrl = URL.createObjectURL(blob);
    this.customName = name;
  }

  private getCurrentUrl(): string | null {
    if (this.customUrl) return this.customUrl;
    if (this.playlist.length === 0) return null;
    return this.playlist[this.playlistIndex % this.playlist.length].url;
  }

  /**
   * Lazily creates ONE persistent HTMLAudioElement and reuses it across all
   * tracks so mobile Safari keeps the audio unlock intact across `onended`.
   */
  private getOrCreateElement(): HTMLAudioElement {
    if (this.audioEl) return this.audioEl;

    configureMobileAudioSession();
    const el = new Audio();
    el.preload = 'auto';
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    el.volume = this.volume;
    el.playbackRate = 1.0;
    if (!this.isIOS) {
      (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = false;
    }

    el.addEventListener('playing', () => {
      this.consecutiveErrors = 0;
    });

    el.addEventListener('ended', () => {
      if (!this.enabled || !this.wantPlaying) return;
      if (this.customUrl !== null || this.playlist.length <= 1) {
        el.currentTime = 0;
        void el.play().catch(() => {});
        return;
      }
      this.playlistIndex = (this.playlistIndex + 1) % this.playlist.length;
      const nextUrl = this.getCurrentUrl();
      if (nextUrl) {
        this.loadIntoElement(el, nextUrl, 1.0);
        void el.play().catch(() => {});
        this.onTrackChangeCb?.();
      }
    });

    el.addEventListener('error', () => {
      if (!this.enabled || !this.wantPlaying || this.customUrl !== null || this.playlist.length <= 1) {
        return;
      }
      this.consecutiveErrors += 1;
      if (this.consecutiveErrors > this.playlist.length) return;
      this.playlistIndex = (this.playlistIndex + 1) % this.playlist.length;
      const nextUrl = this.getCurrentUrl();
      if (nextUrl) {
        this.loadIntoElement(el, nextUrl, 1.0);
        void el.play().catch(() => {});
        this.onTrackChangeCb?.();
      }
    });

    this.audioEl = el;
    return el;
  }

  private loadIntoElement(el: HTMLAudioElement, url: string, baseRate: number): void {
    el.loop = this.customUrl !== null || this.playlist.length <= 1;
    el.src = url;
    el.load();
    el.volume = this.volume;
    const safeRate = this.isIOS ? 1.0 : Math.max(0.55, Math.min(1.2, baseRate));
    el.playbackRate = safeRate;
    this.lastAppliedRate = safeRate;
    this.activeUrl = url;
  }

  /**
   * Starts the Eurobeat radio if not already playing, or seamlessly keeps
   * the current song rolling (restoring normal 1.0x speed after a wipeout)!
   */
  public ensurePlaying(baseRate = 1.0): void {
    if (!this.enabled) return;
    const url = this.getCurrentUrl();
    if (!url) return;

    configureMobileAudioSession();
    this.wantPlaying = true;
    const el = this.getOrCreateElement();

    if (this.activeUrl !== url) {
      this.loadIntoElement(el, url, baseRate);
      void el.play().catch(() => {});
      this.onTrackChangeCb?.();
      return;
    }

    const safeRate = this.isIOS ? 1.0 : Math.max(0.55, Math.min(1.2, baseRate));
    if (Math.abs(safeRate - this.lastAppliedRate) >= 0.01) {
      el.playbackRate = safeRate;
      this.lastAppliedRate = safeRate;
    }
    el.volume = this.volume;

    if (el.paused) {
      void el.play().catch(() => {});
    }
  }

  /**
   * Safe gesture-driven recovery: if iOS/Android paused or blocked playback
   * earlier, immediately resume on the next touch or keypress!
   */
  public resumeIfNeeded(): void {
    if (!this.enabled || !this.wantPlaying) return;
    if (!this.audioEl || !this.activeUrl) {
      this.ensurePlaying(1.0);
      return;
    }
    if (this.audioEl.paused) {
      configureMobileAudioSession();
      void this.audioEl.play().catch(() => {});
    }
  }

  /**
   * Skip to the next Eurobeat track in the playlist on demand.
   */
  public nextTrack(): void {
    if (this.customUrl || this.playlist.length <= 1) return;
    this.playlistIndex = (this.playlistIndex + 1) % this.playlist.length;
    const nextUrl = this.getCurrentUrl();
    if (!nextUrl) return;
    const el = this.getOrCreateElement();
    this.loadIntoElement(el, nextUrl, 1.0);
    if (this.enabled) {
      this.wantPlaying = true;
      void el.play().catch(() => {});
    }
    this.onTrackChangeCb?.();
  }

  /**
   * Smoothly restore normal tempo when returning to menus / report screen
   * while keeping the song playing uninterrupted!
   */
  public settleToNormal(): void {
    if (!this.audioEl || !this.enabled) return;
    if (!this.isIOS) {
      this.audioEl.playbackRate = 1.0;
      this.lastAppliedRate = 1.0;
    }
    this.audioEl.volume = this.volume * 0.85;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.wantPlaying = false;
      this.audioEl?.pause();
    } else {
      this.ensurePlaying(1.0);
    }
  }

  public updateDynamic(
    dt: number,
    isDrifting: boolean,
    isGutterHook: boolean,
    isFalling: boolean,
    stageBaseRate = 1.0
  ): void {
    if (!this.audioEl || !this.wantPlaying || !this.enabled) return;

    // On iOS Safari, mutating playbackRate per frame or below 0.5 causes AVPlayer to mute/drop audio!
    if (this.isIOS) return;

    this.audioEl.volume = this.volume;
    let targetRate = stageBaseRate;
    if (isFalling) {
      // Stay >= 0.55 so mobile Chrome/WebKit never silences low playback rates
      targetRate = 0.55;
    } else if (isGutterHook) {
      targetRate = stageBaseRate + 0.05;
    } else if (isDrifting) {
      targetRate = stageBaseRate + 0.025;
    }

    this.rateUpdateCooldown -= dt;
    if (this.rateUpdateCooldown > 0) return;
    this.rateUpdateCooldown = 0.08; // ~12Hz max rate update to keep media pipelines happy

    const rateLerp = isFalling ? 0.35 : 0.25;
    const nextRate = Math.max(
      0.55,
      Math.min(1.2, this.lastAppliedRate + (targetRate - this.lastAppliedRate) * rateLerp)
    );
    if (Math.abs(nextRate - this.lastAppliedRate) >= 0.015) {
      this.audioEl.playbackRate = nextRate;
      this.lastAppliedRate = nextRate;
    }
  }

  public getCurrentTrackTitle(): string {
    if (this.customName) return this.customName;
    if (this.playlist.length === 0) return 'No track loaded';
    return this.playlist[this.playlistIndex % this.playlist.length].title;
  }

  public getDisplayStatus(): string {
    if (this.customName) return `♪ ${this.customName}`;
    if (this.playlist.length > 0) {
      const idx = (this.playlistIndex % this.playlist.length) + 1;
      return `♪ ${idx}/${this.playlist.length}: ${this.getCurrentTrackTitle()}`;
    }
    return 'No track loaded';
  }

  private openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  private async saveToDb(track: StoredTrack): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(track, TRACK_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  private async loadFromDb(): Promise<StoredTrack | null> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(TRACK_KEY);
      req.onsuccess = () => resolve((req.result as StoredTrack | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  private async deleteFromDb(): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(TRACK_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}
