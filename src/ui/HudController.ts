import {
  consumePendingRun,
  fetchCliffFalls,
  fetchDefaultMootsPool,
  fetchGlobalLeaderboard,
  fetchMe,
  fetchMootsFromApi,
  GlobalLeaderboardEntry,
  logoutX,
  recordCliffFall,
  SessionUser,
  startRunSession,
  stashPendingRun,
  submitGlobalScore,
} from '../api/client';
import { parseHandlesToMoots } from '../data/mockMoots';
import { GameEngine } from '../game/GameEngine';
import { ClipRenderMode, RenderedClipResult } from '../game/HighlightRecorder';
import { RenderedScoreCard, renderScoreCardPng } from '../game/ScoreCardRenderer';
import {
  CliffFallMarker,
  GameMode,
  IsekaiEvent,
  MootProfile,
  RunSummary,
  StageConfig,
  TelemetrySnapshot,
  VehicleSkin,
} from '../types';

const LEADERBOARD_KEY = 'truckkun_stages_lb_v3';
const CYBERTRUCK_UNLOCK_KEY = 'truckkun_cybertruck_unlocked_v1';
const VEHICLE_SKIN_KEY = 'truckkun_vehicle_skin_v1';

interface LocalLeaderboardEntry {
  score: number;
  isekaiCount: number;
  stageLabel: string;
  stageNumber: number;
  cleared: boolean;
  dateIso: string;
}

export class HudController {
  private readonly hudEl = document.getElementById('hud')!;
  private readonly menuEl = document.getElementById('menu-overlay')!;
  private readonly reportEl = document.getElementById('report-overlay')!;
  private readonly touchPadEl = document.getElementById('touch-pad')!;
  private readonly touchReticleEl = document.getElementById('touch-reticle')!;
  private readonly touchReticleLabelEl = document.getElementById('touch-reticle-label')!;
  private readonly wipeoutFlashEl = document.getElementById('wipeout-flash')!;
  private readonly stageBannerEl = document.getElementById('stage-banner')!;
  private readonly stageBannerTitleEl = document.getElementById('stage-banner-title')!;
  private readonly stageBannerSubEl = document.getElementById('stage-banner-sub')!;

  private readonly xLoginBtn = document.getElementById('btn-x-login')!;
  private readonly xMenuHeroBtn = document.getElementById('btn-menu-x-hero')!;
  private readonly xUserChipEl = document.getElementById('x-user-chip')!;
  private readonly xUserAvatarEl = document.getElementById('x-user-avatar') as HTMLImageElement;
  private readonly xUserHandleEl = document.getElementById('x-user-handle')!;
  private readonly xLogoutBtn = document.getElementById('btn-x-logout')!;
  private readonly authNoticeEl = document.getElementById('auth-notice')!;

  private readonly scoreEl = document.getElementById('hud-score')!;
  private readonly isekaiCountEl = document.getElementById('hud-isekai-count')!;
  private readonly comboWrapEl = document.getElementById('hud-combo-wrap')!;
  private readonly comboEl = document.getElementById('hud-combo')!;
  private readonly comboBarEl = document.getElementById('hud-combo-bar')!;
  private readonly stagePillEl = document.getElementById('hud-stage-pill')!;
  private readonly sectorLabelEl = document.getElementById('hud-sector-label')!;
  private readonly timerEl = document.getElementById('hud-timer')!;
  private readonly progressFillEl = document.getElementById('hud-progress-fill')!;
  private readonly progressPctEl = document.getElementById('hud-progress-pct')!;

  private readonly badgeDriftEl = document.getElementById('badge-drift')!;
  private readonly badgeGutterEl = document.getElementById('badge-gutter')!;
  private readonly badgeCliffEl = document.getElementById('badge-cliff')!;

  private readonly speedEl = document.getElementById('hud-speed')!;
  private readonly gearEl = document.getElementById('hud-gear')!;
  private readonly rpmBarEl = document.getElementById('hud-rpm-bar')!;
  private readonly driftAngleEl = document.getElementById('hud-drift-angle')!;

  private readonly toastEl = document.getElementById('isekai-toast')!;
  private readonly toastKickerEl = document.querySelector('#isekai-toast .toast-kicker')!;
  private readonly toastTitleEl = document.getElementById('toast-title')!;
  private readonly toastPointsEl = document.getElementById('toast-points')!;

  private readonly rosterPoolMetaEl = document.getElementById('roster-pool-meta')!;
  private readonly minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
  private readonly minimapCtx = this.minimapCanvas.getContext('2d')!;
  private minimapStaticCanvas: HTMLCanvasElement | null = null;
  private minimapCachedStage = -1;
  private minimapTransform = { scale: 1, offsetX: 0, offsetZ: 0 };
  private lastHudUpdateMs = 0;
  private lastStageLabel = '';
  private lastSectorName = '';
  private lastGear = -1;
  private lastScoreText = '';
  private lastIsekaiCount = -1;

  private readonly menuLbWrap = document.getElementById('menu-leaderboard')!;
  private readonly menuLbTitle = document.getElementById('menu-leaderboard-title')!;
  private readonly menuLbList = document.getElementById('menu-leaderboard-list')!;

  private readonly reportCardEl = document.getElementById('report-card')!;
  private readonly goddessBackdropEl = document.getElementById('goddess-backdrop')!;
  private readonly repStatusStampEl = document.getElementById('rep-status-stamp')!;
  private readonly repEyebrowEl = document.getElementById('rep-eyebrow')!;
  private readonly repTitleEl = document.getElementById('rep-title')!;
  private readonly repSubtitleEl = document.getElementById('rep-subtitle')!;
  private readonly repGradeEl = document.getElementById('rep-grade')!;
  private readonly repScoreEl = document.getElementById('rep-score')!;

  private readonly bdMootsMetaEl = document.getElementById('bd-moots-meta')!;
  private readonly bdMootsPtsEl = document.getElementById('bd-moots-pts')!;
  private readonly bdDriftMetaEl = document.getElementById('bd-drift-meta')!;
  private readonly bdDriftPtsEl = document.getElementById('bd-drift-pts')!;
  private readonly bdSpeedMetaEl = document.getElementById('bd-speed-meta')!;
  private readonly bdSpeedPtsEl = document.getElementById('bd-speed-pts')!;
  private readonly bdTimeMetaEl = document.getElementById('bd-time-meta')!;
  private readonly bdTimePtsEl = document.getElementById('bd-time-pts')!;
  private readonly bdClearMetaEl = document.getElementById('bd-clear-meta')!;
  private readonly bdClearPtsEl = document.getElementById('bd-clear-pts')!;

  private readonly pbBannerEl = document.getElementById('pb-banner')!;
  private readonly cyberUnlockBannerEl = document.getElementById('cyber-unlock-banner')!;
  private readonly equipCyberBtn = document.getElementById('btn-equip-cyber')!;
  private readonly vehicleStripEl = document.getElementById('vehicle-unlock-strip')!;
  private readonly vehTruckBtn = document.getElementById('btn-veh-truck')!;
  private readonly vehCyberBtn = document.getElementById('btn-veh-cyber')!;
  private readonly reportRankBoxEl = document.getElementById('report-rank-box')!;
  private readonly reportRankTitleEl = document.getElementById('report-rank-title')!;
  private readonly reportRankSubEl = document.getElementById('report-rank-sub')!;
  private readonly reportRankListEl = document.getElementById('report-rank-list')!;
  private readonly lbCtaBoxEl = document.getElementById('lb-cta-box')!;
  private readonly lbCtaTextEl = document.getElementById('lb-cta-text')!;
  private readonly claimXBtn = document.getElementById('btn-claim-x')!;
  private readonly guestClaimCardEl = document.getElementById('guest-claim-card')!;
  private readonly guestClaimHeadlineEl = document.getElementById('guest-claim-headline')!;
  private readonly guestScoreCardImgEl = document.getElementById('guest-score-card-img') as HTMLImageElement;
  private readonly guestClaimXBtn = document.getElementById('btn-guest-claim-x')!;
  private readonly guestDlCardLink = document.getElementById('btn-guest-dl-card') as HTMLAnchorElement;
  private readonly tweetDraftBoxEl = document.getElementById('tweet-draft-box')!;
  private readonly twAvatarEl = document.getElementById('tw-avatar') as HTMLImageElement;
  private readonly twAvatarFallbackEl = document.getElementById('tw-avatar-fallback')!;
  private readonly twDisplayNameEl = document.getElementById('tw-display-name')!;
  private readonly twHandleRowEl = document.getElementById('tw-handle-row')!;
  private readonly twQuoteCardEl = document.getElementById('tw-quote-card')!;
  private readonly tweetPreviewTextEl = document.getElementById('tweet-preview-text')!;
  private readonly tweetDraftInput = document.getElementById('tweet-draft-input') as HTMLTextAreaElement;
  private readonly editTweetBtn = document.getElementById('btn-edit-tweet')!;
  private readonly copyCardHintEl = document.getElementById('copy-card-hint')!;
  private readonly scoreCardImgEl = document.getElementById('score-card-img') as HTMLImageElement;
  private readonly shareXBtn = document.getElementById('btn-share-x')!;
  private readonly downloadMediaLink = document.getElementById('btn-download-media') as HTMLAnchorElement;

  private readonly tabCardBtn = document.getElementById('tab-media-card') as HTMLButtonElement;
  private readonly tabClipBtn = document.getElementById('tab-media-clip') as HTMLButtonElement;
  private readonly tabFullBtn = document.getElementById('tab-media-full') as HTMLButtonElement;
  private readonly clipProgressWrap = document.getElementById('clip-progress-wrap')!;
  private readonly clipProgressFill = document.getElementById('clip-progress-fill')!;
  private readonly clipProgressText = document.getElementById('clip-progress-text')!;
  private readonly clipPreviewVideo = document.getElementById('clip-preview') as HTMLVideoElement;

  private activeMediaTab: 'card' | 'highlight' | 'full' = 'card';
  private renderedClips: Partial<Record<ClipRenderMode, RenderedClipResult>> = {};
  private lastScoreCard: RenderedScoreCard | null = null;
  private lastRunIsPB = false;
  private lastPrevBestScore: number | null = null;
  private announcementTweetUrl: string | null = null;
  private isEditingTweet = false;
  private userEditedTweet = false;
  private activeRunTokenPromise: Promise<string | null> | null = null;
  private cybertruckUnlocked = false;
  private selectedVehicle: VehicleSkin = 'truck';

  private readonly musicStatusEl = document.getElementById('music-status')!;

  private toastTimer = 0;
  private stageBannerTimer = 0;
  private lastMode: GameMode = 'downhill';
  private lastSummary: RunSummary | null = null;
  private reportOpen = false;

  private currentUser: SessionUser | null = null;
  private globalEntries: GlobalLeaderboardEntry[] | null = null;
  private globalTotalPlayers = 0;
  private globalMyEntry: GlobalLeaderboardEntry | null = null;
  private lastRunRank: {
    rank: number;
    totalPlayers: number;
    rivalHandle?: string;
    pointsBehind?: number;
  } | null = null;
  private activeRoster: MootProfile[] = parseHandlesToMoots(
    '@kingstanky, @truckerchan, @runa, @maxskates, @stepperkun, @tofu_drifter'
  );

  constructor(private readonly engine: GameEngine) {
    this.restoreVehicleUnlock();
    this.bindButtons();
    this.bindTouchControls();
    this.bindMusicUpload();
    this.handleUrlAuthParams();
    void this.initOnlineState();

    window.addEventListener('keydown', (e) => {
      if (!this.reportOpen) return;
      if (document.activeElement?.tagName === 'TEXTAREA' || document.activeElement?.tagName === 'INPUT') {
        return;
      }
      if (e.code === 'KeyR' || e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        this.launch(this.lastMode);
      }
    });
  }

  private handleUrlAuthParams(): void {
    const url = new URL(window.location.href);
    const authErr = url.searchParams.get('auth_error');
    const handle = url.searchParams.get('handle');
    const loggedIn = url.searchParams.get('logged_in');

    if (authErr) {
      let msg = 'X sign-in failed. Please try again.';
      if (authErr === 'not_allowlisted') {
        msg = `Closed Testing Mode: @${handle || 'your account'} isn't on the tester list yet (currently @WagieWeeb & @TheKingOfStank). You can still play as a guest!`;
      } else if (authErr === 'missing_x_config') {
        msg = 'X OAuth credentials (X_CLIENT_ID / X_CLIENT_SECRET) are not configured on Cloudflare yet.';
      } else if (authErr === 'access_denied') {
        msg = 'X sign-in was cancelled.';
      }
      this.showAuthNotice(msg, 'warn');
    } else if (loggedIn === '1') {
      this.showAuthNotice('Signed in with X! Your scores now post to the Global Leaderboard.', 'ok');
    }

    if (authErr || loggedIn || handle) {
      url.searchParams.delete('auth_error');
      url.searchParams.delete('handle');
      url.searchParams.delete('logged_in');
      window.history.replaceState({}, '', url.pathname + url.search);
    }
  }

  private showAuthNotice(text: string, kind: 'ok' | 'warn'): void {
    this.authNoticeEl.textContent = text;
    this.authNoticeEl.classList.remove('hidden', 'notice-ok', 'notice-warn');
    this.authNoticeEl.classList.add(kind === 'ok' ? 'notice-ok' : 'notice-warn');
  }

  private async initOnlineState(): Promise<void> {
    const [me, lb, defaultPool, cliffFalls] = await Promise.all([
      fetchMe(),
      fetchGlobalLeaderboard(),
      fetchDefaultMootsPool(),
      fetchCliffFalls(),
    ]);

    if (cliffFalls?.stages) {
      const mapped: Record<number, CliffFallMarker[]> = { 1: [], 2: [], 3: [], 4: [] };
      for (const s of [1, 2, 3, 4]) {
        const list = cliffFalls.stages[String(s)] ?? [];
        mapped[s] = list.map((item) => ({ ...item, stageNumber: s }));
      }
      this.engine.setCliffFallsPool(mapped);
    }

    if (lb) {
      this.globalEntries = lb.entries;
      this.globalTotalPlayers = lb.totalPlayers;
      this.globalMyEntry = lb.myEntry;
    }

    // Load growing Community Moot Pool (seeded with @WagieWeeb's real moots + PFPs!) as the default!
    if (defaultPool && defaultPool.moots.length > 0) {
      this.activeRoster = defaultPool.moots;
      this.rosterPoolMetaEl.textContent = `${defaultPool.totalPoolCount} real X moots on the road`;
    } else {
      this.rosterPoolMetaEl.textContent = 'Ready to drift • Gold ★ cliffs = x2.5';
    }

    if (me) {
      this.currentUser = me.user;
      this.announcementTweetUrl = me.configStatus.announcementTweetUrl ?? null;
      if (me.cybertruckUnlocked) {
        this.unlockCybertruck();
      }
      this.renderAuthBar(me.configStatus.testingOnly);

      if (this.currentUser) {
        const pending = consumePendingRun();
        if (pending) {
          const submitted = await submitGlobalScore(pending);
          if (submitted?.ok) {
            this.globalEntries = submitted.entries;
            this.globalTotalPlayers = submitted.totalPlayers;
            this.globalMyEntry = submitted.myEntry;
            if (submitted.cybertruckUnlocked) {
              this.unlockCybertruck();
            }
            this.showAuthNotice(
              `🏆 Locked in @${this.currentUser.handle} at #${submitted.rank} of ${submitted.totalPlayers} on the Global Leaderboard (${pending.score.toLocaleString()} PTS)!`,
              'ok'
            );
          }
        }

        if (me.configStatus.twitterApiReady) {
          this.rosterPoolMetaEl.textContent = `Loading @${this.currentUser.handle}'s real X moots…`;
          await this.loadPersonalMoots(this.currentUser.handle);
        }
      }
    }

    this.renderLeaderboard();
  }

  private restoreVehicleUnlock(): void {
    try {
      this.cybertruckUnlocked = localStorage.getItem(CYBERTRUCK_UNLOCK_KEY) === '1';
      const savedSkin = localStorage.getItem(VEHICLE_SKIN_KEY);
      if (this.cybertruckUnlocked && savedSkin === 'cybertruck') {
        this.selectedVehicle = 'cybertruck';
        this.engine.setVehicleSkin('cybertruck');
      }
    } catch {
      // ignore storage errors
    }
    this.renderVehicleStrip();
  }

  private unlockCybertruck(): void {
    this.cybertruckUnlocked = true;
    try {
      localStorage.setItem(CYBERTRUCK_UNLOCK_KEY, '1');
    } catch {
      // ignore
    }
    this.renderVehicleStrip();
  }

  private selectVehicle(skin: VehicleSkin): void {
    if (skin === 'cybertruck' && !this.cybertruckUnlocked) return;
    this.selectedVehicle = skin;
    this.engine.setVehicleSkin(skin);
    try {
      localStorage.setItem(VEHICLE_SKIN_KEY, skin);
    } catch {
      // ignore
    }
    this.renderVehicleStrip();
  }

  private renderVehicleStrip(): void {
    this.vehicleStripEl.classList.toggle('hidden', !this.cybertruckUnlocked);
    this.vehTruckBtn.classList.toggle('active', this.selectedVehicle === 'truck');
    this.vehCyberBtn.classList.toggle('active', this.selectedVehicle === 'cybertruck');
  }

  private async loadPersonalMoots(handle: string): Promise<void> {
    const res = await fetchMootsFromApi(handle);
    if (res.data && res.data.moots.length > 0) {
      this.activeRoster = res.data.moots;
      this.engine.updateRosterLive(res.data.moots);
      const poolNote = res.data.totalPoolCount ? ` • ${res.data.totalPoolCount} in global pool` : '';
      this.rosterPoolMetaEl.textContent = `Driving through @${res.data.targetHandle}'s moots (${res.data.moots.length}${poolNote})`;
    }
  }

  private renderAuthBar(testingOnly = false): void {
    if (this.currentUser) {
      this.xLoginBtn.classList.add('hidden');
      this.xMenuHeroBtn.classList.add('hidden');
      this.xUserChipEl.classList.remove('hidden');
      this.xUserHandleEl.textContent = `@${this.currentUser.handle}`;
      if (this.currentUser.avatarUrl) {
        this.xUserAvatarEl.src = `/api/avatar?url=${encodeURIComponent(this.currentUser.avatarUrl)}`;
        this.xUserAvatarEl.classList.remove('hidden');
      } else {
        this.xUserAvatarEl.classList.add('hidden');
      }
    } else {
      // Show the prominent hero login CTA on the start card (keep topbar uncluttered!)
      this.xLoginBtn.classList.add('hidden');
      this.xMenuHeroBtn.classList.remove('hidden');
      if (testingOnly) {
        const strong = this.xMenuHeroBtn.querySelector('strong');
        if (strong) strong.textContent = '𝕏 TESTER LOGIN';
      }
      this.xUserChipEl.classList.add('hidden');
    }
  }

  private triggerClaimXLogin(): void {
    if (this.lastSummary) {
      stashPendingRun(this.lastSummary);
    }
    window.location.href = '/api/auth/x/login';
  }

  private bindButtons(): void {
    const startXLogin = () => {
      window.location.href = '/api/auth/x/login';
    };
    this.xLoginBtn.addEventListener('click', startXLogin);
    this.xMenuHeroBtn.addEventListener('click', startXLogin);

    this.xLogoutBtn.addEventListener('click', async () => {
      await logoutX();
      this.currentUser = null;
      this.renderAuthBar();
      this.showAuthNotice('Signed out of X.', 'ok');
    });

    this.claimXBtn.addEventListener('click', () => this.triggerClaimXLogin());
    this.guestClaimXBtn.addEventListener('click', () => this.triggerClaimXLogin());

    this.vehTruckBtn.addEventListener('click', () => this.selectVehicle('truck'));
    this.vehCyberBtn.addEventListener('click', () => this.selectVehicle('cybertruck'));
    this.equipCyberBtn.addEventListener('click', () => {
      this.selectVehicle('cybertruck');
      this.equipCyberBtn.textContent = 'EQUIPPED ✓';
    });

    document.getElementById('btn-start-arcade')!.addEventListener('click', () => {
      this.launch('downhill');
    });
    document.getElementById('btn-play-again')!.addEventListener('click', () => {
      this.launch('downhill');
    });
    document.getElementById('btn-menu')!.addEventListener('click', () => {
      this.reportOpen = false;
      this.engine.stopToMenu();
      this.hudEl.classList.add('hidden');
      this.reportEl.classList.add('hidden');
      this.wipeoutFlashEl.classList.add('hidden');
      this.menuEl.classList.remove('hidden');
      void this.refreshLeaderboard();
    });
    document.getElementById('btn-reset')!.addEventListener('click', () => {
      this.engine.resetTruck();
    });

    const bgmBtn = document.getElementById('btn-bgm')!;
    bgmBtn.addEventListener('click', () => {
      const next = !this.engine.music.enabled;
      this.engine.music.setEnabled(next);
      bgmBtn.textContent = next ? 'BGM: ON' : 'BGM: OFF';
    });

    document.getElementById('btn-next-bgm')!.addEventListener('click', () => {
      this.engine.music.nextTrack();
    });

    document.getElementById('btn-menu-next-bgm')!.addEventListener('click', () => {
      this.engine.music.nextTrack();
    });

    const muteBtn = document.getElementById('btn-mute')!;
    muteBtn.addEventListener('click', () => {
      const next = !this.engine.audio.muted;
      this.engine.audio.setMuted(next);
      muteBtn.textContent = next ? 'SFX: OFF' : 'SFX: ON';
    });

    this.shareXBtn.addEventListener('click', () => {
      void this.handleShareToX();
    });

    this.editTweetBtn.addEventListener('click', () => {
      this.isEditingTweet = !this.isEditingTweet;
      this.tweetDraftInput.classList.toggle('hidden', !this.isEditingTweet);
      this.tweetPreviewTextEl.classList.toggle('hidden', this.isEditingTweet);
      this.editTweetBtn.textContent = this.isEditingTweet ? 'Done' : 'Edit text';
      if (this.isEditingTweet) {
        this.tweetDraftInput.focus();
      } else {
        this.renderTweetPreviewText(this.tweetDraftInput.value);
      }
    });

    this.tweetDraftInput.addEventListener('input', () => {
      this.userEditedTweet = true;
      this.renderTweetPreviewText(this.tweetDraftInput.value);
    });

    this.tabCardBtn.addEventListener('click', () => this.selectMediaTab('card'));
    this.tabClipBtn.addEventListener('click', () => this.selectMediaTab('highlight'));
    this.tabFullBtn.addEventListener('click', () => this.selectMediaTab('full'));
  }

  private setTweetText(text: string): void {
    if (this.userEditedTweet) return;
    this.tweetDraftInput.value = text;
    this.renderTweetPreviewText(text);
  }

  private renderTweetAuthor(): void {
    if (this.currentUser) {
      this.twDisplayNameEl.textContent = this.currentUser.displayName || `@${this.currentUser.handle}`;
      this.twHandleRowEl.textContent = `@${this.currentUser.handle} · now`;
      if (this.currentUser.avatarUrl) {
        this.twAvatarEl.src = `/api/avatar?url=${encodeURIComponent(this.currentUser.avatarUrl)}`;
        this.twAvatarEl.classList.remove('hidden');
        this.twAvatarFallbackEl.classList.add('hidden');
      } else {
        this.twAvatarEl.classList.add('hidden');
        this.twAvatarFallbackEl.classList.remove('hidden');
      }
    } else {
      this.twDisplayNameEl.textContent = 'Truck-kun Driver';
      this.twHandleRowEl.textContent = '@you · now';
      this.twAvatarEl.classList.add('hidden');
      this.twAvatarFallbackEl.classList.remove('hidden');
    }
  }

  private renderTweetPreviewText(text: string): void {
    // If the post includes our root announcement tweet URL, show it visually as an embedded Quote Tweet card (just like X!)
    let visualText = text;
    const hasQuote = Boolean(this.announcementTweetUrl && text.includes(this.announcementTweetUrl));
    this.twQuoteCardEl.classList.toggle('hidden', !hasQuote);
    if (hasQuote && this.announcementTweetUrl) {
      visualText = text.replace(this.announcementTweetUrl, '').trim();
    }

    this.tweetPreviewTextEl.innerHTML = '';
    const tokenRe = /(@[A-Za-z0-9_]+|https?:\/\/\S+|\bisekai\.meme\b)/g;
    let lastIdx = 0;
    let match: RegExpExecArray | null;
    while ((match = tokenRe.exec(visualText)) !== null) {
      if (match.index > lastIdx) {
        this.tweetPreviewTextEl.appendChild(document.createTextNode(visualText.slice(lastIdx, match.index)));
      }
      const span = document.createElement('span');
      span.className = 'tw-link';
      span.textContent = match[0];
      this.tweetPreviewTextEl.appendChild(span);
      lastIdx = match.index + match[0].length;
    }
    if (lastIdx < visualText.length) {
      this.tweetPreviewTextEl.appendChild(document.createTextNode(visualText.slice(lastIdx)));
    }
  }

  private selectMediaTab(tab: 'card' | 'highlight' | 'full'): void {
    this.activeMediaTab = tab;
    this.tabCardBtn.classList.toggle('active', tab === 'card');
    this.tabClipBtn.classList.toggle('active', tab === 'highlight');
    this.tabFullBtn.classList.toggle('active', tab === 'full');

    if (tab === 'card') {
      this.clipPreviewVideo.classList.add('hidden');
      this.clipPreviewVideo.pause();
      this.clipProgressWrap.classList.add('hidden');
      if (this.lastScoreCard) {
        this.scoreCardImgEl.classList.remove('hidden');
        this.downloadMediaLink.href = this.lastScoreCard.url;
        this.downloadMediaLink.download = `isekai-meme-${this.lastSummary?.outcome || 'run'}-${this.lastSummary?.score || 0}.png`;
        this.downloadMediaLink.textContent = '⬇';
        this.downloadMediaLink.classList.remove('hidden');
      }
      this.shareXBtn.textContent = 'Post';
      this.copyCardHintEl.textContent = 'Copies Score Card → paste (⌘V / Ctrl+V) in X';
      return;
    }

    // Video tab (5s Highlight or Full-Run Proof MP4)
    this.scoreCardImgEl.classList.add('hidden');
    const existing = this.renderedClips[tab];
    if (existing) {
      this.showRenderedVideo(tab, existing);
    } else {
      void this.handleRenderVideo(tab);
    }
  }

  private showRenderedVideo(mode: ClipRenderMode, clip: RenderedClipResult): void {
    this.clipProgressWrap.classList.add('hidden');
    this.clipPreviewVideo.src = clip.url;
    this.clipPreviewVideo.classList.remove('hidden');
    void this.clipPreviewVideo.play().catch(() => {});

    const tag = mode === 'full' ? 'full-run' : 'highlight';
    this.downloadMediaLink.href = clip.url;
    this.downloadMediaLink.download = `isekai-meme-${tag}-${this.lastSummary?.score || 0}.${clip.extension}`;
    this.downloadMediaLink.textContent = '⬇';
    this.downloadMediaLink.classList.remove('hidden');
    this.shareXBtn.textContent = 'Save & Post';
    this.copyCardHintEl.textContent =
      mode === 'full'
        ? 'Full-run proof ready — saves MP4 to attach in X!'
        : '5s highlight ready — saves MP4 to attach in X!';
  }

  private async handleShareToX(): Promise<void> {
    if (!this.lastSummary) return;

    if (this.activeMediaTab === 'card') {
      if (this.lastScoreCard && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({ 'image/png': this.lastScoreCard.blob }),
          ]);
          this.copyCardHintEl.textContent = '✓ Card copied! Press ⌘V / Ctrl+V in X to attach it!';
          this.copyCardHintEl.classList.add('copy-hint-ok');
        } catch {
          this.copyCardHintEl.textContent = 'Click ⬇ PNG to save & attach in X';
        }
      }
    } else {
      // Trigger automatic MP4 download so user can immediately drop it into the X compose box!
      const clip = this.renderedClips[this.activeMediaTab];
      if (clip) {
        this.downloadMediaLink.click();
        this.copyCardHintEl.textContent = '✓ MP4 saved! Drag it into the X post window!';
        this.copyCardHintEl.classList.add('copy-hint-ok');
      }
    }

    const text = this.tweetDraftInput.value.trim() || this.buildShareText(this.lastSummary);
    const url = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  private async refreshScoreCardImage(summary: RunSummary): Promise<void> {
    if (this.lastScoreCard) {
      URL.revokeObjectURL(this.lastScoreCard.url);
      this.lastScoreCard = null;
    }

    try {
      const card = await renderScoreCardPng({
        summary,
        isPersonalBest: this.lastRunIsPB,
        previousBestScore: this.lastPrevBestScore,
        playerHandle: this.currentUser?.handle,
        playerAvatarUrl: this.currentUser?.avatarUrl,
        globalRank: this.lastRunRank?.rank,
        totalPlayers: this.lastRunRank?.totalPlayers,
      });
      this.lastScoreCard = card;
      this.scoreCardImgEl.src = card.url;
      this.guestScoreCardImgEl.src = card.url;
      this.guestScoreCardImgEl.classList.remove('hidden');
      this.guestDlCardLink.href = card.url;
      this.guestDlCardLink.download = `isekai-meme-${summary.outcome}-${summary.score}.png`;
      this.guestDlCardLink.classList.remove('hidden');
      if (this.activeMediaTab === 'card') {
        this.scoreCardImgEl.classList.remove('hidden');
        this.downloadMediaLink.href = card.url;
        this.downloadMediaLink.download = `isekai-meme-${summary.outcome}-${summary.score}.png`;
        this.downloadMediaLink.textContent = '⬇';
        this.downloadMediaLink.classList.remove('hidden');
      }
    } catch (err) {
      console.warn('Score card render skipped:', err);
    }
  }

  private resetClipUi(): void {
    for (const key of Object.keys(this.renderedClips) as ClipRenderMode[]) {
      const c = this.renderedClips[key];
      if (c) URL.revokeObjectURL(c.url);
    }
    this.renderedClips = {};
    this.activeMediaTab = 'card';
    this.isEditingTweet = false;
    this.userEditedTweet = false;
    this.tweetDraftInput.classList.add('hidden');
    this.tweetPreviewTextEl.classList.remove('hidden');
    this.editTweetBtn.textContent = 'Edit text';

    this.tabCardBtn.classList.add('active');
    this.tabClipBtn.classList.remove('active');
    this.tabFullBtn.classList.remove('active');
    this.tabClipBtn.disabled = false;
    this.tabFullBtn.disabled = false;

    this.downloadMediaLink.classList.add('hidden');
    this.clipProgressWrap.classList.add('hidden');
    this.clipPreviewVideo.classList.add('hidden');
    this.clipPreviewVideo.removeAttribute('src');
    this.shareXBtn.textContent = 'Post';
    this.copyCardHintEl.textContent = 'Copies Score Card → paste (⌘V / Ctrl+V) in X';
    this.copyCardHintEl.classList.remove('copy-hint-ok');
  }

  private async handleRenderVideo(mode: ClipRenderMode): Promise<void> {
    if (!this.lastSummary) return;
    this.tabClipBtn.disabled = true;
    this.tabFullBtn.disabled = true;
    this.clipPreviewVideo.classList.add('hidden');
    this.downloadMediaLink.classList.add('hidden');
    this.clipProgressWrap.classList.remove('hidden');
    this.clipProgressFill.style.width = '5%';
    const label = mode === 'full' ? 'Rendering Full-Run Proof MP4' : 'Rendering 5s Highlight MP4';
    this.clipProgressText.textContent = `${label}… 5%`;

    try {
      const rankCtx = this.lastRunRank
        ? {
            rank: this.lastRunRank.rank,
            totalPlayers: this.lastRunRank.totalPlayers,
            playerHandle: this.currentUser?.handle,
          }
        : null;

      const clip = await this.engine.exportHighlightClip(mode, this.lastSummary, rankCtx, (pct) => {
        this.clipProgressFill.style.width = `${pct}%`;
        this.clipProgressText.textContent = `${label}… ${pct}%`;
      });

      this.renderedClips[mode] = clip;
      if (this.activeMediaTab === mode) {
        this.showRenderedVideo(mode, clip);
      }
    } catch (err) {
      console.error('Clip render error:', err);
      this.clipProgressText.textContent = 'Render failed — try Score Card or retry';
    } finally {
      this.tabClipBtn.disabled = false;
      this.tabFullBtn.disabled = false;
    }
  }

  private bindTouchControls(): void {
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (isTouch) {
      this.touchPadEl.classList.remove('hidden');
    }

    const activeTouches = new Map<number, { x: number; y: number }>();

    const applyTouches = () => {
      if (activeTouches.size === 0 || !this.engine.isRunning()) {
        this.engine.clearTouchInput();
        this.touchPadEl.classList.remove('is-active', 'is-braking');
        this.touchReticleEl.classList.add('hidden');
        this.touchReticleEl.classList.remove('braking', 'steer-left', 'steer-right');
        return;
      }

      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      const brakeLineY = h * 0.8;
      const halfW = w * 0.5;
      const deadzone = 0.09; // ~9% deadzone around screen center so straight driving is effortless
      const fullLockSpan = 0.52; // full lock reached comfortably before screen bezel

      let anyBrake = false;
      let anyGas = false;
      let bestSteer = 0;
      let primary: { x: number; y: number } | null = null;

      for (const pt of activeTouches.values()) {
        primary = pt;
        if (pt.y >= brakeLineY) {
          anyBrake = true;
        } else {
          anyGas = true;
        }

        const normX = (pt.x - halfW) / halfW; // -1..+1
        const absNorm = Math.abs(normX);
        const mag = absNorm <= deadzone ? 0 : Math.min(1, (absNorm - deadzone) / fullLockSpan);
        const s = Math.sign(normX) * mag;
        if (Math.abs(s) >= Math.abs(bestSteer)) {
          bestSteer = s;
        }
      }

      const brake = anyBrake ? 1 : 0;
      const gas = anyBrake ? 0 : anyGas ? 1 : 0;
      // Braking while steering in the bottom 25% smoothly kicks out a hairpin drift!
      const drift = brake > 0 && Math.abs(bestSteer) > 0.28;

      this.engine.setTouchInput(gas, brake, bestSteer, drift);
      this.touchPadEl.classList.add('is-active');
      this.touchPadEl.classList.toggle('is-braking', brake > 0);

      if (primary) {
        this.touchReticleEl.classList.remove('hidden');
        this.touchReticleEl.style.left = `${primary.x}px`;
        this.touchReticleEl.style.top = `${primary.y}px`;
        this.touchReticleEl.classList.toggle('braking', brake > 0);
        this.touchReticleEl.classList.toggle('steer-left', bestSteer < -0.15);
        this.touchReticleEl.classList.toggle('steer-right', bestSteer > 0.15);
        this.touchReticleLabelEl.textContent = brake > 0 ? (drift ? 'DRIFT' : 'BRAKE') : 'GAS';
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      // Never hijack taps on HUD action buttons
      if ((e.target as HTMLElement | null)?.closest('button, a, input, textarea')) return;
      if (!this.engine.isRunning()) return;
      e.preventDefault();
      this.touchPadEl.classList.remove('hidden');
      this.engine.resumeAudioOnGesture();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
      }
      applyTouches();
    };

    const onTouchMove = (e: TouchEvent) => {
      if (activeTouches.size === 0) return;
      e.preventDefault();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (activeTouches.has(t.identifier)) {
          activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
        }
      }
      applyTouches();
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (activeTouches.size === 0) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        activeTouches.delete(e.changedTouches[i].identifier);
      }
      applyTouches();
    };

    this.touchPadEl.addEventListener('touchstart', onTouchStart, { passive: false });
    this.touchPadEl.addEventListener('touchmove', onTouchMove, { passive: false });
    this.touchPadEl.addEventListener('touchend', onTouchEnd, { passive: false });
    this.touchPadEl.addEventListener('touchcancel', onTouchEnd, { passive: false });

    // Also clear stuck touches if the tab blurs or run ends
    window.addEventListener('blur', () => {
      activeTouches.clear();
      applyTouches();
    });
  }

  private bindMusicUpload(): void {
    const refreshStatus = () => {
      const label = this.engine.music.getDisplayStatus();
      const clean = label.length > 32 ? `${label.slice(0, 30)}…` : label;
      this.musicStatusEl.textContent = clean;
      this.musicStatusEl.classList.toggle('loaded', label !== 'No track loaded');
    };

    void this.engine.music.init(() => refreshStatus());

    // Persistent mobile-safe audio wake/recovery: first gesture starts radio,
    // subsequent gestures recover cleanly if iOS/Android interrupted playback.
    let radioStarted = false;
    const onUserGesture = () => {
      if (!radioStarted) {
        radioStarted = true;
        this.engine.audio.unlock();
        this.engine.music.ensurePlaying(1.0);
      } else {
        this.engine.resumeAudioOnGesture();
      }
    };
    window.addEventListener('touchstart', onUserGesture, { passive: true });
    window.addEventListener('pointerdown', onUserGesture, { passive: true });
    window.addEventListener('keydown', onUserGesture);
  }

  public launch(mode: GameMode): void {
    this.lastMode = mode;
    this.reportOpen = false;
    this.menuEl.classList.add('hidden');
    this.reportEl.classList.add('hidden');
    this.wipeoutFlashEl.classList.add('hidden');
    this.stageBannerEl.classList.add('hidden');
    this.hudEl.classList.remove('hidden');
    this.toastEl.classList.add('hidden');
    this.touchPadEl.classList.remove('is-active', 'is-braking');
    this.touchReticleEl.classList.add('hidden');
    // Request a fresh server-signed run token for anti-cheat wall-clock verification
    this.activeRunTokenPromise = startRunSession();
    this.engine.startRun(mode, this.activeRoster);
  }

  public quickRestart(): void {
    this.launch(this.lastMode);
  }

  public onStageAdvance(stage: StageConfig, timeAddedSec: number, checkpointBonus: number): void {
    this.stageBannerTitleEl.textContent = stage.stageLabel;
    this.stageBannerSubEl.textContent = `${stage.stageTitle}  •  +${timeAddedSec}s TIME EXTENDED  •  x${stage.scoreMultiplier.toFixed(1)} SCORE (+${checkpointBonus.toLocaleString()})`;
    this.stageBannerEl.classList.remove('hidden');
    this.stageBannerEl.classList.remove('pop');
    void this.stageBannerEl.offsetWidth;
    this.stageBannerEl.classList.add('pop');
    this.stageBannerTimer = 2.1;
  }

  public onCliffFallStart(fallSpot: Omit<CliffFallMarker, 'handle'>): void {
    this.wipeoutFlashEl.classList.remove('hidden');
    const handle = this.currentUser ? `@${this.currentUser.handle}` : 'you';
    this.engine.addLocalCliffFall({ ...fallSpot, handle });
    void recordCliffFall(fallSpot);
  }

  public onTelemetry(snap: TelemetrySnapshot): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= 1 / 60;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.add('hidden');
      }
    }

    if (this.stageBannerTimer > 0) {
      this.stageBannerTimer -= 1 / 60;
      if (this.stageBannerTimer <= 0) {
        this.stageBannerEl.classList.add('hidden');
      }
    }

    // Throttle DOM + 2D minimap writes to ~20 Hz (50ms) to avoid 60Hz layout/paint overhead
    const now = performance.now();
    if (now - this.lastHudUpdateMs < 50) return;
    this.lastHudUpdateMs = now;

    const scoreText = snap.score.toLocaleString();
    if (scoreText !== this.lastScoreText) {
      this.scoreEl.textContent = scoreText;
      this.lastScoreText = scoreText;
    }
    if (snap.isekaiCount !== this.lastIsekaiCount) {
      this.isekaiCountEl.textContent = `${snap.isekaiCount} MOOT${snap.isekaiCount === 1 ? '' : 'S'} ISEKAI'D`;
      this.lastIsekaiCount = snap.isekaiCount;
    }
    const stageStr = `${snap.stageLabel} (${snap.stageNumber}/4)`;
    if (stageStr !== this.lastStageLabel) {
      this.stagePillEl.textContent = stageStr;
      this.lastStageLabel = stageStr;
    }
    if (snap.sectorName !== this.lastSectorName) {
      this.sectorLabelEl.textContent = snap.sectorName;
      this.lastSectorName = snap.sectorName;
    }
    this.timerEl.textContent = snap.mode === 'downhill' ? snap.timeRemaining.toFixed(1) : '∞';
    this.timerEl.style.color = snap.mode === 'downhill' && snap.timeRemaining < 10 ? '#ff2a55' : '#ffffff';

    const pct = Math.round(snap.progressNorm * 100);
    this.progressFillEl.style.width = `${pct}%`;
    this.progressPctEl.textContent = `${pct}%`;

    if (snap.combo > 1) {
      this.comboWrapEl.classList.remove('hidden');
      this.comboEl.textContent = `x${snap.combo} COMBO`;
      this.comboBarEl.style.width = `${Math.round(snap.comboTimerNorm * 100)}%`;
    } else {
      this.comboWrapEl.classList.add('hidden');
    }

    this.badgeDriftEl.classList.toggle('hidden', !snap.isDrifting);
    this.badgeGutterEl.classList.toggle('hidden', !snap.isGutterHook);
    this.badgeCliffEl.classList.toggle('hidden', !snap.isCliffDanger);
    if (!snap.isFalling) {
      this.wipeoutFlashEl.classList.add('hidden');
    }

    this.speedEl.textContent = String(snap.speedKmh);
    if (snap.gear !== this.lastGear) {
      this.gearEl.textContent = String(snap.gear);
      this.lastGear = snap.gear;
    }
    this.rpmBarEl.style.width = `${Math.round(snap.rpmNorm * 100)}%`;
    this.rpmBarEl.style.background =
      snap.rpmNorm > 0.85
        ? 'linear-gradient(90deg, #ffb800, #ff2a55)'
        : 'linear-gradient(90deg, #00e5ff, #ff2a85)';
    this.driftAngleEl.textContent = `${snap.slipAngleDeg}°`;

    this.drawMinimap(snap);
  }

  public onIsekai(ev: IsekaiEvent): void {
    this.toastKickerEl.textContent = ev.wasDevSplat
      ? '☠ NO ISEKAI FOR THE DEV ☠'
      : '✦ ISEKAI DELIVERED! ✦';
    this.toastTitleEl.textContent = ev.animeTitle;
    const tags = [
      `+${ev.points.toLocaleString()} PTS`,
      ev.wasDevSplat ? '🩸 ROADKILL DEV CAMEO' : '',
      ev.wasWilhelmScream ? '🔊 WILHELM SCREAM!! (5%)' : '',
      ev.wasCliffEdge ? '★ CLIFF EDGE x2.5!' : '',
      ev.wasDrifting ? 'DRIFT x1.5' : '',
      ev.wasGutterHook ? 'GUTTER HOOK x2!' : '',
    ]
      .filter(Boolean)
      .join('  •  ');
    this.toastPointsEl.textContent = tags;
    this.toastEl.classList.remove('hidden');
    this.toastEl.classList.remove('pop');
    void this.toastEl.offsetWidth;
    this.toastEl.classList.add('pop');
    this.toastTimer = 2.4;
  }

  public onRunComplete(summary: RunSummary): void {
    this.lastSummary = summary;
    this.reportOpen = true;
    this.resetClipUi();

    // Detect local Personal Best BEFORE saving this run!
    const prevLocalBest = this.loadLocalLeaderboard()[0]?.score ?? null;
    this.lastPrevBestScore = prevLocalBest;
    this.lastRunIsPB = summary.score > 0 && (prevLocalBest === null || summary.score > prevLocalBest);
    this.saveLocalScore(summary);
    this.renderPbHighlight(summary);

    this.hudEl.classList.add('hidden');
    this.touchPadEl.classList.remove('is-active', 'is-braking');
    this.touchReticleEl.classList.add('hidden');
    this.wipeoutFlashEl.classList.add('hidden');
    this.stageBannerEl.classList.add('hidden');
    this.reportEl.classList.remove('hidden');

    const isClear = summary.outcome === 'cleared';
    const wasAlreadyUnlocked = this.cybertruckUnlocked;
    if (isClear) {
      this.unlockCybertruck();
    }
    this.cyberUnlockBannerEl.classList.toggle('hidden', !isClear);
    if (isClear) {
      this.equipCyberBtn.textContent =
        this.selectedVehicle === 'cybertruck'
          ? 'EQUIPPED ✓'
          : wasAlreadyUnlocked
            ? 'SWITCH TO ⚡'
            : 'EQUIP ⚡';
    }

    // Focused 2-stage flow: Guests see Login-First Claim Card; Signed-in players see X Post Preview!
    const isLoggedIn = Boolean(this.currentUser);
    this.guestClaimCardEl.classList.toggle('hidden', isLoggedIn);
    this.tweetDraftBoxEl.classList.toggle('hidden', !isLoggedIn);

    this.goddessBackdropEl.classList.toggle('hidden', !isClear);
    this.reportEl.classList.toggle('overlay-clear', isClear);
    this.reportCardEl.classList.toggle('report-clear', isClear);
    this.reportCardEl.classList.toggle('report-fail', !isClear);

    this.repStatusStampEl.textContent = isClear ? 'CLEAR' : 'FAIL';
    this.repStatusStampEl.classList.toggle('stamp-clear', isClear);
    this.repStatusStampEl.classList.toggle('stamp-fail', !isClear);

    if (isClear) {
      this.repEyebrowEl.textContent = '✦ ALL 4 STAGES CONQUERED ✦';
      this.repEyebrowEl.style.color = '#ffd13b';
      this.repTitleEl.textContent = 'ISEKAI GODDESS APPROVED!';
      this.repSubtitleEl.textContent = `Finished all 4 stages in ${summary.timeElapsedSec}s (${summary.timeRemainingSec}s left on the clock).`;
    } else if (summary.outcome === 'cliff_fall') {
      this.repEyebrowEl.textContent = `☠ ${summary.stageLabel} (${summary.stageNumber}/4) • ${summary.progressPct}% ☠`;
      this.repEyebrowEl.style.color = '#ff2a55';
      this.repTitleEl.textContent = 'MISSION FAILED';
      this.repSubtitleEl.textContent = `Flew off the cliff in ${summary.sectorReached} after ${summary.timeElapsedSec}s. Clear Final Stage to earn S Rank & meet the Goddess!`;
    } else {
      this.repEyebrowEl.textContent = `⏱ ${summary.stageLabel} (${summary.stageNumber}/4) • ${summary.progressPct}% ⏱`;
      this.repEyebrowEl.style.color = '#ffd13b';
      this.repTitleEl.textContent = 'MISSION FAILED';
      this.repSubtitleEl.textContent = `Time expired in ${summary.sectorReached} after ${summary.timeElapsedSec}s. Clear Final Stage to earn S Rank!`;
    }

    const bd = summary.breakdown;
    this.repGradeEl.textContent = summary.grade;
    this.repScoreEl.textContent = `${bd.totalScore.toLocaleString()} PTS`;

    this.bdMootsMetaEl.textContent = `${summary.isekaiCount} moot${summary.isekaiCount === 1 ? '' : 's'} • max x${summary.maxCombo} combo`;
    this.bdMootsPtsEl.textContent = `+${bd.mootPoints.toLocaleString()}`;

    this.bdDriftMetaEl.textContent = `${summary.driftSeconds.toFixed(1)}s drifted • max ${summary.maxSlipAngleDeg}° slip`;
    this.bdDriftPtsEl.textContent = `+${bd.driftPoints.toLocaleString()}`;

    this.bdSpeedMetaEl.textContent = `${summary.topSpeedKmh} km/h × 25 pts`;
    this.bdSpeedPtsEl.textContent = `+${bd.speedBonus.toLocaleString()}`;

    this.bdTimeMetaEl.textContent = isClear
      ? `${summary.timeElapsedSec}s run • ${summary.timeRemainingSec}s left × 150 pts`
      : `${summary.timeElapsedSec}s run • Clear Stage 4 for Time Bonus`;
    this.bdTimePtsEl.textContent = `+${bd.timeBonus.toLocaleString()}`;

    const checkpointsHit = isClear ? 4 : Math.max(0, summary.stageNumber - 1);
    this.bdClearMetaEl.textContent = isClear
      ? '3 Checkpoints + 10,000 ALL CLEAR Bonus'
      : checkpointsHit > 0
        ? `${checkpointsHit} checkpoint${checkpointsHit === 1 ? '' : 's'} cleared`
        : 'No checkpoints cleared yet';
    this.bdClearPtsEl.textContent = `+${bd.clearBonus.toLocaleString()}`;
    this.renderTweetAuthor();
    this.setTweetText(this.buildShareText(summary));
    void this.refreshScoreCardImage(summary);

    void this.evaluateLeaderboardForRun(summary);
  }

  private renderPbHighlight(summary: RunSummary): void {
    const isClear = summary.outcome === 'cleared';
    const showHype = this.lastRunIsPB || isClear;
    this.pbBannerEl.classList.toggle('hidden', !showHype);
    this.tweetDraftBoxEl.classList.toggle('tweet-draft-hype', showHype);

    if (isClear && this.lastRunIsPB) {
      this.pbBannerEl.textContent = '🏆 ALL-TIME PERSONAL BEST + 4-STAGE CLEAR!! FLEX THIS ON X!';
    } else if (this.lastRunIsPB) {
      const gain =
        this.lastPrevBestScore !== null ? ` (+${(summary.score - this.lastPrevBestScore).toLocaleString()} PTS)` : '';
      this.pbBannerEl.textContent = `🔥 NEW PERSONAL BEST${gain}! POST YOUR SCORE CARD TO X!`;
    } else if (isClear) {
      this.pbBannerEl.textContent = '✨ GODDESS CLEAR! POST YOUR SCORE CARD TO X!';
    }
  }

  private getRankTierTag(rank: number): string {
    if (rank === 1) return '👑 #1 GLOBAL';
    if (rank <= 3) return `👑 TOP 3 (#${rank})`;
    if (rank <= 10) return `🔥 TOP 10 (#${rank})`;
    if (rank <= 100) return `⚡ TOP 100 (#${rank})`;
    return `#${rank}`;
  }

  private async evaluateLeaderboardForRun(summary: RunSummary): Promise<void> {
    this.lbCtaBoxEl.classList.add('hidden');
    this.claimXBtn.classList.add('hidden');
    this.reportRankBoxEl.classList.add('hidden');
    this.lastRunRank = null;
    if (summary.score <= 0) return;

    // Attach server-issued run token before submitting or stashing for post-login claim
    if (this.activeRunTokenPromise) {
      const tok = await this.activeRunTokenPromise;
      if (tok) summary.runToken = tok;
    }

    if (this.currentUser) {
      const submitted = await submitGlobalScore(summary);
      if (submitted?.ok) {
        this.globalEntries = submitted.entries;
        this.globalTotalPlayers = submitted.totalPlayers;
        this.globalMyEntry = submitted.myEntry;
        if (submitted.cybertruckUnlocked) {
          this.unlockCybertruck();
        }
        this.lastRunRank = {
          rank: submitted.rank,
          totalPlayers: submitted.totalPlayers,
          rivalHandle: submitted.nextRival?.handle,
          pointsBehind: submitted.nextRival?.pointsBehind,
        };

        // 5-place ranking neighborhood (Top 5 if rank <= 5, else 2 above + You + 2 below)
        const windowRows =
          submitted.aroundMe && submitted.aroundMe.length > 0
            ? submitted.aroundMe
            : this.sliceFiveAroundRank(submitted.entries, submitted.rank);
        this.renderReportRankWindow(windowRows, submitted.rank, submitted.totalPlayers, false);

        const tierTag = this.getRankTierTag(submitted.rank);
        this.lbCtaBoxEl.classList.remove('hidden');
        if (submitted.rank === 1) {
          this.lbCtaTextEl.textContent = `👑 #1 OF ${submitted.totalPlayers} ON ISEKAI.MEME!! @${this.currentUser.handle} holds the Gold Crown!`;
        } else if (submitted.nextRival) {
          const prefix = submitted.isNewBest ? '🏆 NEW BEST! ' : '';
          this.lbCtaTextEl.textContent = `${prefix}${tierTag} of ${submitted.totalPlayers} — Only ${submitted.nextRival.pointsBehind.toLocaleString()} PTS behind @${submitted.nextRival.handle} (#${submitted.nextRival.rank})!`;
        } else {
          this.lbCtaTextEl.textContent = `${tierTag} of ${submitted.totalPlayers} on the Global Leaderboard!`;
        }

        if (submitted.isNewBest) {
          this.lastRunIsPB = true;
          this.renderPbHighlight(summary);
        }

        // Refresh drafted viral tweet & visual Score Card PNG with exact live rank & crown!
        this.setTweetText(this.buildShareText(summary));
        void this.refreshScoreCardImage(summary);
      }
      return;
    }

    const lb = await fetchGlobalLeaderboard();
    if (!lb) return;
    this.globalEntries = lb.entries;
    this.globalTotalPlayers = lb.totalPlayers;
    this.globalMyEntry = lb.myEntry;

    const projectedRank = lb.entries.filter((e) => e.score > summary.score).length + 1;
    const projectedTotal = lb.totalPlayers + 1;
    const rival = projectedRank > 1 ? lb.entries[projectedRank - 2] : undefined;
    this.lastRunRank = {
      rank: projectedRank,
      totalPlayers: projectedTotal,
      rivalHandle: rival?.x_handle,
      pointsBehind: rival ? Math.max(1, rival.score - summary.score) : undefined,
    };

    // Build projected 5-place ranking neighborhood with guest's live run inserted!
    const projectedEntry: GlobalLeaderboardEntry = {
      rank: projectedRank,
      x_user_id: '__guest_you__',
      x_handle: 'YOU',
      x_display_name: 'YOU (Guest)',
      x_avatar_url: null,
      score: summary.score,
      grade: summary.grade,
      outcome: summary.outcome,
      stage_number: summary.stageNumber,
      stage_label: summary.stageLabel,
      isekai_count: summary.isekaiCount,
      top_speed_kmh: summary.topSpeedKmh,
      drift_seconds: summary.driftSeconds,
      time_elapsed_sec: summary.timeElapsedSec,
      created_at: summary.dateIso,
    };
    const combined: GlobalLeaderboardEntry[] = [];
    let inserted = false;
    for (const e of lb.entries) {
      if (!inserted && summary.score >= e.score) {
        combined.push(projectedEntry);
        inserted = true;
      }
      combined.push({ ...e, rank: inserted ? e.rank + 1 : e.rank });
    }
    if (!inserted) {
      combined.push(projectedEntry);
    }
    const guestWindow = this.sliceFiveAroundRank(combined, projectedRank);
    this.renderReportRankWindow(guestWindow, projectedRank, projectedTotal, true);

    // Update the focused right-column Guest Claim Card (no duplicate CTA clutter on left!)
    const tierTag = this.getRankTierTag(projectedRank);
    this.guestClaimHeadlineEl.textContent = `You'd rank ${tierTag} of ${projectedTotal} (${summary.score.toLocaleString()} PTS)!`;
    this.guestClaimXBtn.textContent = `𝕏 SIGN IN & CLAIM ${tierTag}`;
    this.setTweetText(this.buildShareText(summary));
    void this.refreshScoreCardImage(summary);
  }

  private sliceFiveAroundRank(
    ordered: GlobalLeaderboardEntry[],
    myRank: number
  ): GlobalLeaderboardEntry[] {
    if (ordered.length <= 5) return ordered;
    if (myRank <= 5) return ordered.slice(0, 5);
    const startIdx = Math.max(0, Math.min(myRank - 3, ordered.length - 5));
    return ordered.slice(startIdx, startIdx + 5);
  }

  private renderReportRankWindow(
    rows: GlobalLeaderboardEntry[],
    myRank: number,
    totalPlayers: number,
    isProjected: boolean
  ): void {
    if (rows.length === 0) {
      this.reportRankBoxEl.classList.add('hidden');
      return;
    }

    this.reportRankBoxEl.classList.remove('hidden');
    this.reportRankTitleEl.textContent =
      myRank <= 5
        ? isProjected
          ? '🏆 PROJECTED TOP 5'
          : '🏆 TOP 5 GLOBAL'
        : isProjected
          ? `🏆 PROJECTED RANK #${myRank}`
          : `🏆 AROUND YOUR RANK (#${myRank})`;
    this.reportRankSubEl.textContent = `${totalPlayers.toLocaleString()} driver${totalPlayers === 1 ? '' : 's'}`;

    this.reportRankListEl.innerHTML = '';
    for (const row of rows) {
      const isMe = isProjected
        ? row.x_user_id === '__guest_you__'
        : this.currentUser?.id === row.x_user_id;

      const li = document.createElement('li');
      li.className = 'rr-row';
      if (row.rank <= 3) li.classList.add('rr-top3');
      if (isMe) li.classList.add(isProjected ? 'rr-me-guest' : 'rr-me');

      const left = document.createElement('span');
      left.className = 'rr-left';

      const rankSpan = document.createElement('span');
      rankSpan.className = 'rr-rank';
      rankSpan.textContent = `#${row.rank}`;
      left.appendChild(rankSpan);

      if (row.rank <= 3) {
        const crown = document.createElement('span');
        crown.className = `crown crown-${row.rank === 1 ? 'gold' : row.rank === 2 ? 'silver' : 'bronze'}`;
        crown.textContent = '👑';
        left.appendChild(crown);
      }

      if (row.x_avatar_url) {
        const img = document.createElement('img');
        img.className = 'rr-avatar';
        img.src = `/api/avatar?url=${encodeURIComponent(row.x_avatar_url)}`;
        img.alt = '';
        left.appendChild(img);
      }

      const handle = document.createElement('span');
      handle.className = 'rr-handle';
      handle.textContent = isProjected && isMe ? 'YOU' : `@${row.x_handle}`;
      left.appendChild(handle);

      if (isMe && !isProjected) {
        const pill = document.createElement('span');
        pill.className = 'rr-you-pill';
        pill.textContent = 'YOU';
        left.appendChild(pill);
      }

      const right = document.createElement('span');
      right.className = 'rr-right';

      const grade = document.createElement('span');
      grade.className = 'lb-grade';
      grade.textContent = row.grade;
      right.appendChild(grade);

      const pts = document.createElement('strong');
      pts.className = 'rr-pts';
      pts.textContent = `${row.score.toLocaleString()}`;
      right.appendChild(pts);

      li.appendChild(left);
      li.appendChild(right);

      // Slanted, sticking-out arcade "𝕏 CLAIM #X!" CTA stamped directly ON their leaderboard spot!
      if (isProjected && isMe) {
        const stampBtn = document.createElement('button');
        stampBtn.type = 'button';
        stampBtn.className = 'rr-claim-stamp';
        stampBtn.textContent = `𝕏 CLAIM #${row.rank}!`;
        stampBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.triggerClaimXLogin();
        });
        li.appendChild(stampBtn);
        li.addEventListener('click', () => this.triggerClaimXLogin());
      }

      this.reportRankListEl.appendChild(li);
    }
  }

  private async refreshLeaderboard(): Promise<void> {
    const lb = await fetchGlobalLeaderboard();
    if (lb) {
      this.globalEntries = lb.entries;
      this.globalTotalPlayers = lb.totalPlayers;
      this.globalMyEntry = lb.myEntry;
    }
    this.renderLeaderboard();
  }

  private ensureMinimapBase(stageNumber: number, w: number, h: number): void {
    if (this.minimapStaticCanvas && this.minimapCachedStage === stageNumber && this.minimapStaticCanvas.width === w && this.minimapStaticCanvas.height === h) {
      return;
    }
    const off = this.minimapStaticCanvas ?? document.createElement('canvas');
    off.width = w;
    off.height = h;
    const octx = off.getContext('2d')!;
    octx.clearRect(0, 0, w, h);

    const b = this.engine.track.bounds;
    const pad = 16;
    const spanX = Math.max(1, b.maxX - b.minX);
    const spanZ = Math.max(1, b.maxZ - b.minZ);
    const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
    const offsetX = (w - spanX * scale) * 0.5 - b.minX * scale;
    const offsetZ = (h - spanZ * scale) * 0.5 - b.minZ * scale;
    this.minimapTransform = { scale, offsetX, offsetZ };

    const samples = this.engine.track.samples;
    octx.beginPath();
    for (let i = 0; i < samples.length; i += 2) {
      const c = samples[i].center;
      const x = c.x * scale + offsetX;
      const y = c.z * scale + offsetZ;
      if (i === 0) octx.moveTo(x, y);
      else octx.lineTo(x, y);
    }
    octx.strokeStyle = 'rgba(0, 229, 255, 0.6)';
    octx.lineWidth = 4;
    octx.stroke();

    const end = samples[samples.length - 1].center;
    octx.fillStyle = '#ff2a85';
    octx.beginPath();
    octx.arc(end.x * scale + offsetX, end.z * scale + offsetZ, 4.5, 0, Math.PI * 2);
    octx.fill();

    this.minimapStaticCanvas = off;
    this.minimapCachedStage = stageNumber;
  }

  private drawMinimap(snap: TelemetrySnapshot): void {
    const ctx = this.minimapCtx;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    this.ensureMinimapBase(snap.stageNumber, w, h);

    ctx.clearRect(0, 0, w, h);
    if (this.minimapStaticCanvas) {
      ctx.drawImage(this.minimapStaticCanvas, 0, 0);
    }

    const { scale, offsetX, offsetZ } = this.minimapTransform;
    const toX = (x: number) => x * scale + offsetX;
    const toY = (z: number) => z * scale + offsetZ;

    for (const m of this.engine.moots.getActiveMootPositions()) {
      ctx.fillStyle = m.color;
      ctx.beginPath();
      ctx.arc(toX(m.x), toY(m.z), m.isCliffEdge ? 3.2 : 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    const px = toX(snap.truckX);
    const py = toY(snap.truckZ);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(Math.atan2(Math.cos(snap.truckHeading), Math.sin(snap.truckHeading)));
    ctx.fillStyle = '#ff2a85';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(7, 0);
    ctx.lineTo(-5, -4.5);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-5, 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private buildShareText(summary: RunSummary): string {
    const scoreStr = summary.score.toLocaleString();
    const rank = this.lastRunRank?.rank;
    const behind = this.lastRunRank?.pointsBehind;
    const count = summary.isekaiCount;

    // Quote-tweet your launch announcement once ANNOUNCEMENT_TWEET_URL is set, otherwise link isekai.meme!
    // Never auto-@mention other accounts to stay cleanly within X's ToS / anti-spam rules.
    const footerLink = this.announcementTweetUrl || 'https://isekai.meme';
    const mootBit =
      count > 0 ? `sent ${count} moot${count === 1 ? '' : 's'} to another world` : `drifted Mt. Timeline`;

    // 1. Crown #1 Global!
    if (rank === 1) {
      return `👑 #1 on isekai.meme (${scoreStr} PTS) — ${mootBit} 🚚💨\nbet you can't take my crown\n${footerLink}`;
    }

    // 2. Cleared All 4 Stages (Goddess Clear / S Rank!)
    if (summary.outcome === 'cleared') {
      const rankBit = rank && rank <= 10 ? `#${rank} global` : `${summary.grade} rank`;
      return `✨ beat all 4 stages & met the goddess (${scoreStr} PTS • ${rankBit})\n${mootBit} 🚚💨 bet you can't beat this\n${footerLink}`;
    }

    // 3. New PB or Top 10 close to next rank!
    if ((this.lastRunIsPB || (rank && rank <= 10)) && rank && rank > 1 && behind) {
      return `🔥 ${scoreStr} PTS — only ${behind.toLocaleString()} PTS away from #${rank - 1} on isekai.meme 🚚💨\nbet you can't beat my run\n${footerLink}`;
    }

    // 4. Funny Rage-Bait Fail (sweet, short, no @mentions!)
    if (count > 0) {
      return `${mootBit} before flying off ${summary.stageLabel.toLowerCase()} 🚚💥 (${scoreStr} PTS)\nbet you can't clear final stage\n${footerLink}`;
    }

    return `flew off a cliff on ${summary.stageLabel.toLowerCase()} (${scoreStr} PTS) 🚚💥\nbet you can't beat this\n${footerLink}`;
  }

  private saveLocalScore(summary: RunSummary): void {
    if (summary.score <= 0) return;
    const list = this.loadLocalLeaderboard();
    list.push({
      score: summary.score,
      isekaiCount: summary.isekaiCount,
      stageLabel: summary.stageLabel,
      stageNumber: summary.stageNumber,
      cleared: summary.outcome === 'cleared',
      dateIso: summary.dateIso,
    });
    list.sort((a, b) => b.score - a.score);
    localStorage.setItem(LEADERBOARD_KEY, JSON.stringify(list.slice(0, 5)));
  }

  private loadLocalLeaderboard(): LocalLeaderboardEntry[] {
    try {
      const raw = localStorage.getItem(LEADERBOARD_KEY);
      return raw ? (JSON.parse(raw) as LocalLeaderboardEntry[]) : [];
    } catch {
      return [];
    }
  }

  private renderLeaderboard(): void {
    this.menuLbList.innerHTML = '';

    if (this.globalEntries !== null) {
      this.menuLbWrap.classList.remove('hidden');
      const countText =
        this.globalTotalPlayers > 0
          ? ` — ${this.globalTotalPlayers} DRIVER${this.globalTotalPlayers === 1 ? '' : 'S'} RANKED`
          : '';
      this.menuLbTitle.textContent = `🏆 GLOBAL RANKINGS${countText}`;
      if (this.globalEntries.length === 0) {
        const li = document.createElement('li');
        li.className = 'lb-empty';
        li.textContent = 'No global runs yet — be #1 by signing in with X after a run!';
        this.menuLbList.appendChild(li);
        return;
      }

      const renderRow = (item: GlobalLeaderboardEntry, isPinnedMe = false) => {
        const isMe = this.currentUser?.id === item.x_user_id;
        const tierClass =
          item.rank <= 3
            ? ' lb-tier-top3'
            : item.rank <= 10
              ? ' lb-tier-top10'
              : item.rank <= 100
                ? ' lb-tier-top100'
                : '';
        const li = document.createElement('li');
        li.className = `lb-row-global${tierClass}${isMe ? ' lb-row-me' : ''}${isPinnedMe ? ' lb-row-pinned' : ''}`;
        const avatarHtml = item.x_avatar_url
          ? `<img class="lb-avatar" src="/api/avatar?url=${encodeURIComponent(item.x_avatar_url)}" alt="" />`
          : '';
        const crownHtml =
          item.rank === 1
            ? '<span class="crown crown-gold" title="#1 Gold Crown">👑</span>'
            : item.rank === 2
              ? '<span class="crown crown-silver" title="#2 Silver Crown">👑</span>'
              : item.rank === 3
                ? '<span class="crown crown-bronze" title="#3 Bronze Crown">👑</span>'
                : '';
        const tierPill =
          item.rank <= 3
            ? ''
            : item.rank <= 10
              ? '<span class="tier-pill tier-10">TOP 10</span>'
              : item.rank <= 100
                ? '<span class="tier-pill tier-100">TOP 100</span>'
                : '';
        const stageTag = item.outcome === 'cleared' ? '🏆 CLEAR' : `ST${item.stage_number}/4`;
        li.innerHTML =
          `<div class="lb-user"><span class="lb-rank">#${item.rank}</span>${avatarHtml}<span class="lb-handle">@${escapeHtml(item.x_handle)}</span>${crownHtml}${tierPill}<span class="lb-grade">${escapeHtml(item.grade)}</span></div>` +
          `<div class="lb-right"><strong>${item.score.toLocaleString()} PTS</strong><span>${stageTag} • ${item.isekai_count} moots</span></div>`;
        this.menuLbList.appendChild(li);
      };

      this.globalEntries.forEach((item, idx) => {
        if (idx === 10) {
          const divider = document.createElement('li');
          divider.className = 'lb-tier-divider';
          divider.textContent = '— TOP 100 TIER —';
          this.menuLbList.appendChild(divider);
        }
        renderRow(item);
      });

      if (this.globalMyEntry && !this.globalEntries.some((e) => e.x_user_id === this.globalMyEntry!.x_user_id)) {
        renderRow(this.globalMyEntry, true);
      }
      return;
    }

    // Fallback to local storage when running pure offline Vite dev
    const list = this.loadLocalLeaderboard();
    if (list.length === 0) {
      this.menuLbWrap.classList.add('hidden');
      return;
    }
    this.menuLbWrap.classList.remove('hidden');
    this.menuLbTitle.textContent = 'LOCAL MT. TIMELINE LEADERBOARD';
    for (const item of list) {
      const li = document.createElement('li');
      const stageTag = item.cleared ? '🏆 ALL CLEAR' : `${item.stageLabel} (${item.stageNumber}/4)`;
      li.innerHTML = `<strong>${item.score.toLocaleString()} PTS</strong><span>${stageTag} • ${item.isekaiCount} moots</span>`;
      this.menuLbList.appendChild(li);
    }
  }
}

function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
