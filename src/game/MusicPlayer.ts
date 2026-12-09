/**
 * Multi-Stage Eurobeat BGM player supporting:
 * 1. Bundled per-stage Suno Eurobeat soundtrack (/audio/stage1.mp3 .. stage4.mp3 + /audio/clear.mp3)
 * 2. Optional custom user-uploaded override persisted in IndexedDB
 * 3. Arcade speed-up during drifts & comical tape-stop slowdown on cliff wipeouts!
 */

const DB_NAME = 'truckkun_music_db_v1';
const STORE_NAME = 'tracks';
const TRACK_KEY = 'custom_bgm';

interface StoredTrack {
  name: string;
  blob: Blob;
}

const STAGE_TRACK_META: Record<number, { url: string; label: string }> = {
  1: { url: '/audio/stage1.mp3', label: 'Truck-Kun Express' },
  2: { url: '/audio/stage2.mp3', label: 'No Guardrails Tonight' },
  3: { url: '/audio/stage3.mp3', label: 'Shadowban Drifting' },
  4: { url: '/audio/stage4.mp3', label: 'Gas Gas Isekai (Final Overdrive)' },
};

export class MusicPlayer {
  private audioEl: HTMLAudioElement | null = null;
  private customUrl: string | null = null;
  private customName: string | null = null;
  private availableStageUrls = new Map<number, string>();
  private clearTrackUrl: string | null = null;
  private activeUrl: string | null = null;
  private isPlaying = false;

  public enabled = true;
  public volume = 0.56;
  public trackName: string | null = null;

  public async init(onTrackReady?: (name: string | null) => void): Promise<void> {
    // 1. Discover bundled per-stage Suno tracks in /audio/
    await Promise.all(
      [1, 2, 3, 4].map(async (stage) => {
        const meta = STAGE_TRACK_META[stage];
        if (await this.checkAudioExists(meta.url)) {
          this.availableStageUrls.set(stage, meta.url);
        }
      })
    );
    if (await this.checkAudioExists('/audio/clear.mp3')) {
      this.clearTrackUrl = '/audio/clear.mp3';
    }

    // 2. Restore optional custom uploaded track from IndexedDB
    try {
      const saved = await this.loadFromDb();
      if (saved) {
        this.setCustomBlob(saved.blob, saved.name);
        onTrackReady?.(this.trackName);
        return;
      }
    } catch {
      // Ignore IndexedDB errors
    }

    if (this.availableStageUrls.size > 0) {
      this.trackName = `Built-in Suno OST (${this.availableStageUrls.size} tracks)`;
    } else {
      this.trackName = null;
    }
    onTrackReady?.(this.trackName);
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
    return file.name;
  }

  public async clearCustomTrack(): Promise<void> {
    this.stop();
    if (this.customUrl) {
      URL.revokeObjectURL(this.customUrl);
      this.customUrl = null;
    }
    this.customName = null;
    this.activeUrl = null;
    this.audioEl = null;
    this.trackName =
      this.availableStageUrls.size > 0
        ? `Built-in Suno OST (${this.availableStageUrls.size} tracks)`
        : null;
    try {
      await this.deleteFromDb();
    } catch {
      // ignore
    }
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
    this.trackName = name;
  }

  private resolveUrlForStage(stageNumber: number): string | null {
    if (this.customUrl) return this.customUrl;
    if (this.availableStageUrls.has(stageNumber)) {
      return this.availableStageUrls.get(stageNumber)!;
    }
    // Fallback to highest available stage track (e.g. stage3.mp3 for Stage 4 if stage4.mp3 not yet added)
    for (let s = stageNumber - 1; s >= 1; s--) {
      if (this.availableStageUrls.has(s)) {
        return this.availableStageUrls.get(s)!;
      }
    }
    return this.availableStageUrls.values().next().value ?? null;
  }

  private playUrl(url: string, restartIfSame: boolean, baseRate = 1.0): void {
    if (!this.enabled) return;

    if (this.audioEl && this.activeUrl === url) {
      if (restartIfSame) {
        this.audioEl.currentTime = 0;
      }
      this.audioEl.playbackRate = baseRate;
      this.audioEl.volume = this.volume;
      this.isPlaying = true;
      void this.audioEl.play().catch(() => {});
      return;
    }

    if (this.audioEl) {
      this.audioEl.pause();
    }

    const el = new Audio(url);
    el.loop = true;
    el.preload = 'auto';
    el.volume = this.volume;
    el.playbackRate = baseRate;
    (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = false;

    this.audioEl = el;
    this.activeUrl = url;
    this.isPlaying = true;
    void el.play().catch(() => {});
  }

  public startRunMusic(stageNumber = 1, baseRate = 1.0): void {
    const url = this.resolveUrlForStage(stageNumber);
    if (!url) return;
    this.playUrl(url, true, baseRate);
  }

  public onStageChange(stageNumber: number, baseRate = 1.0): void {
    // If the user uploaded a single custom track, keep it pumping continuously without restarting!
    if (this.customUrl) return;
    const url = this.resolveUrlForStage(stageNumber);
    if (!url) return;
    // Switch seamlessly into the next stage's Suno Eurobeat anthem!
    this.playUrl(url, false, baseRate);
  }

  public playClearTheme(): void {
    if (!this.enabled) return;
    if (this.clearTrackUrl) {
      this.playUrl(this.clearTrackUrl, true, 1.0);
    } else {
      this.stop();
    }
  }

  public stop(): void {
    this.isPlaying = false;
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.playbackRate = 1.0;
    }
  }

  public setEnabled(enabled: boolean, currentlyInRun: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.audioEl?.pause();
      this.isPlaying = false;
    } else if (currentlyInRun && this.audioEl) {
      this.isPlaying = true;
      void this.audioEl.play().catch(() => {});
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

    let targetRate = stageBaseRate;
    if (isFalling) {
      targetRate = 0.3;
    } else if (isGutterHook) {
      targetRate = stageBaseRate + 0.05;
    } else if (isDrifting) {
      targetRate = stageBaseRate + 0.025;
    }

    const rateLerp = isFalling ? dt * 3.8 : dt * 4.5;
    const nextRate =
      this.audioEl.playbackRate + (targetRate - this.audioEl.playbackRate) * Math.min(1, rateLerp);
    this.audioEl.playbackRate = Math.max(0.25, Math.min(1.25, nextRate));
  }

  public getDisplayStatus(): string {
    if (this.customName) return `♪ ${this.customName}`;
    if (this.availableStageUrls.size > 0) {
      return `♪ Suno OST (${this.availableStageUrls.size} stages loaded)`;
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
