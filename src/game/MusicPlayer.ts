/**
 * Continuous Eurobeat Radio BGM player:
 * - Plays bundled Suno OST tracks continuously across retries, menus, and stages
 *   so lyrics & choruses always kick in instead of resetting on quick wipeouts!
 * - Auto-advances to the next track when a song finishes and loops the playlist.
 * - Supports custom user-uploaded MP3/WAV override (persisted in IndexedDB).
 * - Still applies dynamic drift hype + cliff wipeout tape-stop (and recovers smoothly on retry!).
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
];

export class MusicPlayer {
  private audioEl: HTMLAudioElement | null = null;
  private customUrl: string | null = null;
  private customName: string | null = null;
  private playlist: PlaylistTrack[] = [];
  private playlistIndex = 0;
  private activeUrl: string | null = null;
  private isPlaying = false;
  private onTrackChangeCb: (() => void) | null = null;

  public enabled = true;
  public volume = 0.56;

  public async init(onTrackChange?: () => void): Promise<void> {
    this.onTrackChangeCb = onTrackChange ?? null;

    // 1. Discover bundled Suno tracks in /audio/
    const found: PlaylistTrack[] = [];
    for (const track of BUNDLED_PLAYLIST) {
      if (await this.checkAudioExists(track.url)) {
        found.push(track);
      }
    }
    this.playlist = found;

    // 2. Restore optional custom uploaded track from IndexedDB
    try {
      const saved = await this.loadFromDb();
      if (saved) {
        this.setCustomBlob(saved.blob, saved.name);
      }
    } catch {
      // Ignore IndexedDB errors
    }

    this.onTrackChangeCb?.();
  }

  private async checkAudioExists(url: string): Promise<boolean> {
    try {
      const res = await fetch(url, { method: 'HEAD' });
      const ct = res.headers.get('content-type') || '';
      return res.ok && (ct.startsWith('audio/') || ct.includes('octet-stream'));
    } catch {
      return false;
    }
  }

  public async uploadFile(file: File): Promise<string> {
    this.setCustomBlob(file, file.name);
    try {
      await this.saveToDb({ name: file.name, blob: file });
    } catch {
      // Non-fatal
    }
    if (this.isPlaying && this.enabled) {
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
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl = null;
    }
    if (this.isPlaying && this.enabled && this.playlist.length > 0) {
      this.ensurePlaying();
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

  private bindAudioElement(url: string): HTMLAudioElement {
    if (this.audioEl) {
      this.audioEl.onended = null;
      this.audioEl.pause();
    }

    const el = new Audio(url);
    el.preload = 'auto';
    el.volume = this.volume;
    el.playbackRate = 1.0;
    // Loop only if custom single file or 1-track playlist; otherwise advance smoothly to next track!
    el.loop = this.customUrl !== null || this.playlist.length <= 1;
    (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = false;

    el.onended = () => {
      if (!this.enabled || this.customUrl !== null || this.playlist.length <= 1) return;
      this.playlistIndex = (this.playlistIndex + 1) % this.playlist.length;
      const nextUrl = this.getCurrentUrl();
      if (nextUrl) {
        const nextEl = this.bindAudioElement(nextUrl);
        this.isPlaying = true;
        void nextEl.play().catch(() => {});
        this.onTrackChangeCb?.();
      }
    };

    this.audioEl = el;
    this.activeUrl = url;
    return el;
  }

  /**
   * Starts the Eurobeat radio if not already playing, or seamlessly keeps
   * the current song rolling (restoring normal 1.0x speed after a wipeout)!
   */
  public ensurePlaying(baseRate = 1.0): void {
    if (!this.enabled) return;
    const url = this.getCurrentUrl();
    if (!url) return;

    if (!this.audioEl || this.activeUrl !== url) {
      const el = this.bindAudioElement(url);
      el.playbackRate = baseRate;
      this.isPlaying = true;
      void el.play().catch(() => {});
      this.onTrackChangeCb?.();
      return;
    }

    this.audioEl.playbackRate = baseRate;
    this.audioEl.volume = this.volume;
    if (this.audioEl.paused) {
      this.isPlaying = true;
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
    const el = this.bindAudioElement(nextUrl);
    if (this.enabled) {
      this.isPlaying = true;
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
    this.audioEl.playbackRate = 1.0;
    this.audioEl.volume = this.volume * 0.85;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.audioEl?.pause();
      this.isPlaying = false;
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
    if (!this.audioEl || !this.isPlaying || !this.enabled) return;

    this.audioEl.volume = this.volume;
    let targetRate = stageBaseRate;
    if (isFalling) {
      targetRate = 0.35;
    } else if (isGutterHook) {
      targetRate = stageBaseRate + 0.05;
    } else if (isDrifting) {
      targetRate = stageBaseRate + 0.025;
    }

    const rateLerp = isFalling ? dt * 3.8 : dt * 5.0;
    const nextRate =
      this.audioEl.playbackRate + (targetRate - this.audioEl.playbackRate) * Math.min(1, rateLerp);
    this.audioEl.playbackRate = Math.max(0.3, Math.min(1.22, nextRate));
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
