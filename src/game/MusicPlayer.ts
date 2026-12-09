/**
 * Eurobeat BGM player supporting:
 * 1. User-uploaded audio files (MP3/WAV/OGG/M4A from Suno, etc.) persisted in IndexedDB
 * 2. Optional static fallback at /audio/eurobeat.mp3
 * 3. Arcade speed-up during drifts & comical tape-stop slowdown on cliff wipeouts!
 */

const DB_NAME = 'truckkun_music_db_v1';
const STORE_NAME = 'tracks';
const TRACK_KEY = 'custom_bgm';

interface StoredTrack {
  name: string;
  blob: Blob;
}

export class MusicPlayer {
  private audioEl: HTMLAudioElement | null = null;
  private objectUrl: string | null = null;
  private isPlaying = false;

  public enabled = true;
  public volume = 0.55;
  public trackName: string | null = null;

  public async init(onTrackReady?: (name: string | null) => void): Promise<void> {
    // 1. Try restoring previously uploaded track from IndexedDB
    try {
      const saved = await this.loadFromDb();
      if (saved) {
        this.bindBlob(saved.blob, saved.name);
        onTrackReady?.(this.trackName);
        return;
      }
    } catch {
      // Ignore IndexedDB unavailability (e.g., private browsing)
    }

    // 2. Otherwise check if a bundled /audio/eurobeat.mp3 exists in public/
    try {
      const res = await fetch('/audio/eurobeat.mp3', { method: 'HEAD' });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && (ct.startsWith('audio/') || ct.includes('octet-stream'))) {
        this.bindUrl('/audio/eurobeat.mp3', 'eurobeat.mp3 (bundled)');
        onTrackReady?.(this.trackName);
        return;
      }
    } catch {
      // No bundled track yet — totally fine!
    }

    onTrackReady?.(null);
  }

  public async uploadFile(file: File): Promise<string> {
    this.bindBlob(file, file.name);
    try {
      await this.saveToDb({ name: file.name, blob: file });
    } catch {
      // Non-fatal if storage quota is blocked
    }
    return file.name;
  }

  public async clearCustomTrack(): Promise<void> {
    this.stop();
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    this.audioEl = null;
    this.trackName = null;
    try {
      await this.deleteFromDb();
    } catch {
      // ignore
    }
  }

  private bindBlob(blob: Blob, name: string): void {
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
    }
    this.objectUrl = URL.createObjectURL(blob);
    this.bindUrl(this.objectUrl, name);
  }

  private bindUrl(url: string, name: string): void {
    this.stop();
    const el = new Audio(url);
    el.loop = true;
    el.preload = 'auto';
    el.volume = this.volume;
    // Allow pitch-shift tape-stop effect when falling off a cliff!
    (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = false;
    this.audioEl = el;
    this.trackName = name;
  }

  public startRunMusic(): void {
    if (!this.audioEl || !this.enabled) return;
    this.audioEl.currentTime = 0;
    this.audioEl.playbackRate = 1.0;
    this.audioEl.volume = this.volume;
    this.isPlaying = true;
    void this.audioEl.play().catch(() => {
      // Browser autoplay policy fallback handled on next user gesture
    });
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
    if (!this.audioEl) return;
    if (!enabled) {
      this.audioEl.pause();
      this.isPlaying = false;
    } else if (currentlyInRun) {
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
      // Comical vinyl/tape-stop pitch drop when Truck-kun flies off a cliff!
      targetRate = 0.3;
    } else if (isGutterHook) {
      targetRate = stageBaseRate + 0.05;
    } else if (isDrifting) {
      targetRate = stageBaseRate + 0.025;
    }

    const rateLerp = isFalling ? dt * 3.8 : dt * 4.5;
    const nextRate = this.audioEl.playbackRate + (targetRate - this.audioEl.playbackRate) * Math.min(1, rateLerp);
    this.audioEl.playbackRate = Math.max(0.25, Math.min(1.25, nextRate));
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
