import { CliffFallMarker, MootProfile, RunSummary } from '../types';

export interface SessionUser {
  id: string;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface MeResponse {
  user: SessionUser | null;
  cybertruckUnlocked?: boolean;
  configStatus: {
    xOauthReady: boolean;
    twitterApiReady: boolean;
    testingOnly: boolean;
    allowedHandles: string[];
    announcementTweetUrl?: string | null;
  };
}

export interface GlobalLeaderboardEntry {
  rank: number;
  x_user_id: string;
  x_handle: string;
  x_display_name: string;
  x_avatar_url: string | null;
  score: number;
  grade: string;
  outcome: string;
  stage_number: number;
  stage_label: string;
  isekai_count: number;
  top_speed_kmh: number;
  drift_seconds: number;
  time_elapsed_sec: number;
  created_at: string;
}

export interface LeaderboardResponse {
  entries: GlobalLeaderboardEntry[];
  aroundMe?: GlobalLeaderboardEntry[];
  totalPlayers: number;
  myEntry: GlobalLeaderboardEntry | null;
  cutoffTop10?: number;
  cutoffTop100?: number;
  cutoffScore: number;
}

export interface NextRivalInfo {
  handle: string;
  rank: number;
  score: number;
  pointsBehind: number;
}

export interface SubmitScoreResponse extends LeaderboardResponse {
  ok: boolean;
  rank: number;
  isNewBest: boolean;
  cybertruckUnlocked?: boolean;
  nextRival: NextRivalInfo | null;
}

export interface CliffFallsResponse {
  stages: Record<string, Array<Omit<CliffFallMarker, 'stageNumber'>>>;
}

export interface FetchMootsResponse {
  targetHandle: string;
  source: 'cache' | 'twitterapi';
  isMutuals: boolean;
  moots: MootProfile[];
  totalPoolCount?: number;
}

export interface DefaultMootsResponse {
  moots: MootProfile[];
  totalPoolCount: number;
  seedHandle: string;
}

const PENDING_RUN_KEY = 'isekai_pending_leaderboard_run_v1';

export async function fetchMe(): Promise<MeResponse | null> {
  try {
    const res = await fetch('/api/me', { credentials: 'same-origin' });
    if (!res.ok) return null;
    return (await res.json()) as MeResponse;
  } catch {
    return null;
  }
}

export async function logoutX(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  } catch {
    // ignore
  }
}

export async function fetchGlobalLeaderboard(): Promise<LeaderboardResponse | null> {
  try {
    const res = await fetch('/api/leaderboard', { credentials: 'same-origin' });
    if (!res.ok) return null;
    return (await res.json()) as LeaderboardResponse;
  } catch {
    return null;
  }
}

export async function startRunSession(): Promise<string | null> {
  try {
    const res = await fetch('/api/run/start', { method: 'POST', credentials: 'same-origin' });
    if (!res.ok) return null;
    const data = (await res.json()) as { runToken?: string };
    return data.runToken ?? null;
  } catch {
    return null;
  }
}

export async function fetchCliffFalls(): Promise<CliffFallsResponse | null> {
  try {
    const res = await fetch('/api/falls', { credentials: 'same-origin' });
    if (!res.ok) return null;
    return (await res.json()) as CliffFallsResponse;
  } catch {
    return null;
  }
}

export async function recordCliffFall(spot: Omit<CliffFallMarker, 'handle'>): Promise<void> {
  try {
    await fetch('/api/falls', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(spot),
    });
  } catch {
    // non-fatal
  }
}

export async function submitGlobalScore(summary: RunSummary): Promise<SubmitScoreResponse | null> {
  try {
    const hitHandles = summary.events.map((e) => e.moot.handle);
    const res = await fetch('/api/leaderboard', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        score: summary.score,
        grade: summary.grade,
        outcome: summary.outcome,
        stageNumber: summary.stageNumber,
        stageLabel: summary.stageLabel,
        isekaiCount: summary.isekaiCount,
        topSpeedKmh: summary.topSpeedKmh,
        driftSeconds: summary.driftSeconds,
        timeElapsedSec: summary.timeElapsedSec,
        runToken: summary.runToken,
        inputLog: summary.inputLog,
        hitHandles,
      }),
    });
    if (!res.ok) return null;
    return (await res.json()) as SubmitScoreResponse;
  } catch {
    return null;
  }
}

export async function fetchDefaultMootsPool(): Promise<DefaultMootsResponse | null> {
  try {
    const res = await fetch('/api/moots/default', { credentials: 'same-origin' });
    if (!res.ok) return null;
    return (await res.json()) as DefaultMootsResponse;
  } catch {
    return null;
  }
}

export async function fetchMootsFromApi(
  handle?: string,
  refresh = false
): Promise<{ data?: FetchMootsResponse; error?: string }> {
  try {
    const params = new URLSearchParams();
    if (handle) params.set('handle', handle.replace(/^@+/, ''));
    if (refresh) params.set('refresh', '1');
    const qs = params.toString();
    const res = await fetch(`/api/moots${qs ? `?${qs}` : ''}`, { credentials: 'same-origin' });
    const payload = (await res.json()) as FetchMootsResponse & { error?: string };
    if (!res.ok) {
      return { error: payload.error || `Failed to load moots (${res.status})` };
    }
    return { data: payload };
  } catch {
    return { error: 'Moot API unavailable in offline dev mode.' };
  }
}

export function stashPendingRun(summary: RunSummary): void {
  try {
    sessionStorage.setItem(PENDING_RUN_KEY, JSON.stringify(summary));
  } catch {
    // ignore
  }
}

export function consumePendingRun(): RunSummary | null {
  try {
    const raw = sessionStorage.getItem(PENDING_RUN_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_RUN_KEY);
    return JSON.parse(raw) as RunSummary;
  } catch {
    return null;
  }
}
