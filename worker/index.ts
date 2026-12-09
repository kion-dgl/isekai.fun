/**
 * Cloudflare Worker backend for isekai.meme:
 * - X OAuth 2.0 PKCE login (with ALLOWED_X_HANDLES testing allowlist)
 * - Snowball Community Moots Pool (seeded from @WagieWeeb, grows on every X login!)
 * - Full Global D1 Leaderboard (every player ranked #X of Y + rival above you!)
 * - twitterapi.io real moots (mutuals) fetcher with 24h D1 caching
 * - CORS-safe pbs.twimg.com avatar proxy for Three.js WebGL 3D moot heads
 */

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean }>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}

interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface Env {
  ASSETS: AssetsFetcher;
  DB: D1Database;
  ALLOWED_X_HANDLES?: string;
  DEFAULT_SEED_HANDLE?: string;
  ANNOUNCEMENT_TWEET_URL?: string;
  X_CLIENT_ID?: string;
  X_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
  TWITTERAPI_IO_KEY?: string;
}

interface SessionUser {
  id: string;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  exp: number;
}

interface CachedMoot {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  accentColor: string;
}

const SESSION_COOKIE = 'isekai_session';
const MOOT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const PALETTE = [
  '#ff3e8a',
  '#00e5ff',
  '#ffae00',
  '#9b5dff',
  '#2dff88',
  '#ff5733',
  '#38b6ff',
  '#ffd93d',
];

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, url, env, ctx);
      } catch (err) {
        console.error('API Error:', err);
        return json({ error: 'Internal server error' }, 500);
      }
    }

    return env.ASSETS.fetch(request);
  },
};

async function handleApi(
  request: Request,
  url: URL,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  const path = url.pathname;
  const method = request.method;

  if (path === '/api/me' && method === 'GET') {
    const user = await readSession(request, env);
    const allowed = parseAllowedHandles(env);
    let cybertruckUnlocked = false;
    if (user) {
      const clearedRow = await env.DB.prepare(
        "SELECT 1 AS ok FROM leaderboard WHERE x_user_id = ? AND outcome = 'cleared' LIMIT 1"
      )
        .bind(user.id)
        .first<{ ok: number }>();
      cybertruckUnlocked = Boolean(clearedRow?.ok);
    }
    return json({
      user,
      cybertruckUnlocked,
      configStatus: {
        xOauthReady: Boolean(env.X_CLIENT_ID),
        twitterApiReady: Boolean(env.TWITTERAPI_IO_KEY),
        testingOnly: allowed !== null,
        allowedHandles: allowed ?? [],
        announcementTweetUrl: (env.ANNOUNCEMENT_TWEET_URL || '').trim() || null,
      },
    });
  }

  if (path === '/api/run/start' && method === 'POST') {
    return handleRunStart(request, env);
  }

  if (path === '/api/falls' && method === 'GET') {
    return handleGetCliffFalls(env);
  }

  if (path === '/api/falls' && method === 'POST') {
    return handleRecordCliffFall(request, env);
  }

  if (path === '/api/auth/x/login' && method === 'GET') {
    return handleXLogin(url, env);
  }

  if (path === '/api/auth/x/callback' && method === 'GET') {
    return handleXCallback(url, env, ctx);
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
      },
    });
  }

  if (path === '/api/leaderboard' && method === 'GET') {
    const user = await readSession(request, env);
    const data = await buildLeaderboardPayload(env.DB, user?.id ?? null);
    return json(data);
  }

  if (path === '/api/leaderboard' && method === 'POST') {
    return handleLeaderboardSubmit(request, env);
  }

  if (path === '/api/moots/default' && method === 'GET') {
    return handleDefaultMootsPool(env);
  }

  if (path === '/api/moots' && method === 'GET') {
    return handleFetchMoots(request, url, env);
  }

  if (path === '/api/avatar' && method === 'GET') {
    return handleAvatarProxy(url);
  }

  return json({ error: 'Not found' }, 404);
}

// ============================================================================
// X OAuth 2.0 PKCE Login (with Testing Allowlist + Snowball Pool Ingestion!)
// ============================================================================

async function handleXLogin(url: URL, env: Env): Promise<Response> {
  if (!env.X_CLIENT_ID) {
    return Response.redirect(`${url.origin}/?auth_error=missing_x_config`, 302);
  }

  const state = randomBase64Url(24);
  const codeVerifier = randomBase64Url(48);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  const now = Date.now();

  await env.DB.prepare('DELETE FROM oauth_states WHERE created_at < ?')
    .bind(now - 15 * 60 * 1000)
    .run();
  await env.DB.prepare(
    'INSERT INTO oauth_states (state, code_verifier, return_to, created_at) VALUES (?, ?, ?, ?)'
  )
    .bind(state, codeVerifier, '/', now)
    .run();

  const redirectUri = `${url.origin}/api/auth/x/callback`;
  const authUrl = new URL('https://x.com/i/oauth2/authorize');
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', env.X_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', 'users.read tweet.read');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return Response.redirect(authUrl.toString(), 302);
}

async function handleXCallback(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const errParam = url.searchParams.get('error');
  if (errParam) {
    return Response.redirect(`${url.origin}/?auth_error=${encodeURIComponent(errParam)}`, 302);
  }

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state || !env.X_CLIENT_ID) {
    return Response.redirect(`${url.origin}/?auth_error=invalid_callback`, 302);
  }

  const row = await env.DB.prepare('SELECT code_verifier, created_at FROM oauth_states WHERE state = ?')
    .bind(state)
    .first<{ code_verifier: string; created_at: number }>();

  await env.DB.prepare('DELETE FROM oauth_states WHERE state = ?').bind(state).run();

  if (!row || Date.now() - row.created_at > 15 * 60 * 1000) {
    return Response.redirect(`${url.origin}/?auth_error=expired_state`, 302);
  }

  const redirectUri = `${url.origin}/api/auth/x/callback`;
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    code_verifier: row.code_verifier,
    client_id: env.X_CLIENT_ID,
  });

  const tokenHeaders: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
  };
  if (env.X_CLIENT_SECRET) {
    tokenHeaders['Authorization'] = `Basic ${btoa(`${env.X_CLIENT_ID}:${env.X_CLIENT_SECRET}`)}`;
  }

  const tokenRes = await fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers: tokenHeaders,
    body: body.toString(),
  });

  if (!tokenRes.ok) {
    console.error('X token exchange failed:', tokenRes.status, await tokenRes.text());
    return Response.redirect(`${url.origin}/?auth_error=token_exchange_failed`, 302);
  }

  const tokenJson = (await tokenRes.json()) as { access_token?: string };
  if (!tokenJson.access_token) {
    return Response.redirect(`${url.origin}/?auth_error=no_access_token`, 302);
  }

  const meRes = await fetch('https://api.x.com/2/users/me?user.fields=profile_image_url,name,username', {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });

  if (!meRes.ok) {
    console.error('X /users/me failed:', meRes.status, await meRes.text());
    return Response.redirect(`${url.origin}/?auth_error=profile_fetch_failed`, 302);
  }

  const meJson = (await meRes.json()) as {
    data?: { id: string; username: string; name: string; profile_image_url?: string };
  };
  const xUser = meJson.data;
  if (!xUser?.id || !xUser?.username) {
    return Response.redirect(`${url.origin}/?auth_error=invalid_profile`, 302);
  }

  // Enforce closed-testing handle allowlist (e.g. WagieWeeb, TheKingOfStank)
  const allowed = parseAllowedHandles(env);
  if (allowed !== null && !allowed.includes(xUser.username.toLowerCase())) {
    return Response.redirect(
      `${url.origin}/?auth_error=not_allowlisted&handle=${encodeURIComponent(xUser.username)}`,
      302
    );
  }

  const rawAvatar = xUser.profile_image_url ? upgradeAvatarUrl(xUser.profile_image_url) : null;

  const session: SessionUser = {
    id: xUser.id,
    handle: xUser.username,
    displayName: xUser.name || xUser.username,
    avatarUrl: rawAvatar,
    exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
  };

  // Immediately add this player + preload their personal moots into D1 BEFORE redirecting
  // (with a 4.5s timeout cap so login never hangs if twitterapi.io is slow) so their moots
  // are already cached and ready the instant they click START RUN!
  const selfMoot: CachedMoot = {
    handle: `@${xUser.username}`,
    displayName: xUser.name || xUser.username,
    avatarUrl: rawAvatar ? `/api/avatar?url=${encodeURIComponent(rawAvatar)}` : null,
    accentColor: hashColor(`@${xUser.username}`),
  };

  const preloadPromise = (async () => {
    await upsertIntoMootsPool(env.DB, [selfMoot], xUser.username.toLowerCase());
    if (env.TWITTERAPI_IO_KEY) {
      await fetchAndCacheMootsForHandle(env, xUser.username, false);
    }
  })().catch((err) => console.warn('Preload moots failed:', err));

  ctx.waitUntil(preloadPromise);
  await Promise.race([
    preloadPromise,
    new Promise((resolve) => setTimeout(resolve, 4500)),
  ]);

  const signed = await signSession(session, env);
  const isHttps = url.protocol === 'https:';
  const cookie = `${SESSION_COOKIE}=${signed}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${isHttps ? '; Secure' : ''}`;

  return new Response(null, {
    status: 302,
    headers: {
      Location: `${url.origin}/?logged_in=1`,
      'Set-Cookie': cookie,
    },
  });
}

// ============================================================================
// Global Leaderboard (D1 — Full Rankings + Rival Above You!)
// ============================================================================

interface LeaderboardRow {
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

async function buildLeaderboardPayload(db: D1Database, currentUserId: string | null) {
  const { results } = await db
    .prepare(
      `WITH best_per_user AS (
         SELECT *,
           ROW_NUMBER() OVER (PARTITION BY x_user_id ORDER BY score DESC, created_at ASC) AS user_rn
         FROM leaderboard
       ),
       ordered AS (
         SELECT
           ROW_NUMBER() OVER (ORDER BY score DESC, created_at ASC) AS rank,
           x_user_id, x_handle, x_display_name, x_avatar_url, score, grade, outcome,
           stage_number, stage_label, isekai_count, top_speed_kmh, drift_seconds,
           time_elapsed_sec, created_at
         FROM best_per_user
         WHERE user_rn = 1
       )
       SELECT * FROM ordered ORDER BY rank ASC LIMIT 100`
    )
    .all<LeaderboardRow>();

  const countRow = await db
    .prepare('SELECT COUNT(DISTINCT x_user_id) AS total FROM leaderboard')
    .first<{ total: number }>();

  const totalPlayers = countRow?.total ?? results.length;
  let myEntry: LeaderboardRow | null = currentUserId
    ? results.find((r) => r.x_user_id === currentUserId) ?? null
    : null;

  // If user is ranked outside top 100, still fetch their exact rank!
  if (currentUserId && !myEntry) {
    const userBest = await db
      .prepare(
        `SELECT x_user_id, x_handle, x_display_name, x_avatar_url, score, grade, outcome,
                stage_number, stage_label, isekai_count, top_speed_kmh, drift_seconds,
                time_elapsed_sec, created_at
         FROM leaderboard
         WHERE x_user_id = ?
         ORDER BY score DESC, created_at ASC
         LIMIT 1`
      )
      .bind(currentUserId)
      .first<Omit<LeaderboardRow, 'rank'>>();

    if (userBest) {
      const rankRow = await db
        .prepare(
          `SELECT COUNT(*) + 1 AS rank FROM (
             SELECT x_user_id, MAX(score) AS best_score FROM leaderboard GROUP BY x_user_id
           ) WHERE best_score > ?`
        )
        .bind(userBest.score)
        .first<{ rank: number }>();
      myEntry = { ...userBest, rank: rankRow?.rank ?? totalPlayers };
    }
  }

  // Compute 5-place ranking neighborhood around the player (Top 5 if rank <= 5, else rank-2..rank+2)
  let aroundMe: LeaderboardRow[] = results.slice(0, 5);
  if (myEntry && totalPlayers > 0) {
    const r = myEntry.rank;
    const startRank = r <= 5 ? 1 : Math.max(1, Math.min(r - 2, Math.max(1, totalPlayers - 4)));
    const endRank = startRank + 4;
    if (endRank <= results.length) {
      aroundMe = results.slice(startRank - 1, endRank);
    } else {
      const windowRes = await db
        .prepare(
          `WITH best_per_user AS (
             SELECT
               x_user_id, x_handle, x_display_name, x_avatar_url,
               score, grade, outcome, stage_number, stage_label,
               isekai_count, top_speed_kmh, drift_seconds, time_elapsed_sec, created_at,
               ROW_NUMBER() OVER (PARTITION BY x_user_id ORDER BY score DESC, created_at ASC) AS user_rn
             FROM leaderboard
           ),
           ordered AS (
             SELECT
               ROW_NUMBER() OVER (ORDER BY score DESC, created_at ASC) AS rank,
               x_user_id, x_handle, x_display_name, x_avatar_url, score, grade, outcome,
               stage_number, stage_label, isekai_count, top_speed_kmh, drift_seconds,
               time_elapsed_sec, created_at
             FROM best_per_user
             WHERE user_rn = 1
           )
           SELECT * FROM ordered WHERE rank BETWEEN ? AND ? ORDER BY rank ASC`
        )
        .bind(startRank, endRank)
        .all<LeaderboardRow>();
      aroundMe = windowRes.results;
    }
  }

  return {
    entries: results,
    aroundMe,
    totalPlayers,
    myEntry,
    cutoffTop10: results.length >= 10 ? results[9].score : 0,
    cutoffTop100: results.length >= 100 ? results[99].score : 0,
    cutoffScore: results.length >= 100 ? results[99].score : 0,
  };
}

// ============================================================================
// Anti-Cheat Run Tokens, Theoretical Score Ceiling & Mario Maker Cliff Falls
// ============================================================================

async function handleRunStart(request: Request, env: Env): Promise<Response> {
  const user = await readSession(request, env);
  const nonce = randomBase64Url(20);
  const now = Date.now();

  // Opportunistically prune stale run nonces older than 2 hours
  await env.DB.prepare('DELETE FROM run_nonces WHERE started_at < ?')
    .bind(now - 2 * 60 * 60 * 1000)
    .run();

  await env.DB.prepare(
    'INSERT INTO run_nonces (nonce, x_user_id, started_at, used_at) VALUES (?, ?, ?, NULL)'
  )
    .bind(nonce, user?.id ?? null, now)
    .run();

  return json({ runToken: nonce, startedAt: now });
}

interface CliffFallRow {
  stage_number: number;
  track_index: number;
  x: number;
  y: number;
  z: number;
  x_handle: string;
}

async function handleGetCliffFalls(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT stage_number, track_index, x, y, z, x_handle
     FROM cliff_falls
     ORDER BY created_at DESC
     LIMIT 160`
  ).all<CliffFallRow>();

  const byStage: Record<string, Array<{ trackIndex: number; x: number; y: number; z: number; handle: string }>> = {
    '1': [],
    '2': [],
    '3': [],
    '4': [],
  };

  for (const r of results) {
    const key = String(r.stage_number);
    if (byStage[key] && byStage[key].length < 36) {
      byStage[key].push({
        trackIndex: r.track_index,
        x: r.x,
        y: r.y,
        z: r.z,
        handle: r.x_handle,
      });
    }
  }

  return json({ stages: byStage });
}

async function handleRecordCliffFall(request: Request, env: Env): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  const stageNumber = Math.round(Number(body.stageNumber));
  const trackIndex = Math.round(Number(body.trackIndex));
  const x = Number(body.x);
  const y = Number(body.y);
  const z = Number(body.z);

  if (
    stageNumber < 1 ||
    stageNumber > 4 ||
    !Number.isFinite(trackIndex) ||
    trackIndex < 0 ||
    trackIndex > 1000 ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(z) ||
    Math.abs(x) > 3000 ||
    Math.abs(y) > 2000 ||
    Math.abs(z) > 3000
  ) {
    return json({ error: 'Invalid cliff coordinates' }, 400);
  }

  const user = await readSession(request, env);
  const handle = user ? `@${user.handle}` : 'guest';
  const now = Date.now();

  await env.DB.prepare(
    `INSERT INTO cliff_falls (stage_number, track_index, x, y, z, x_handle, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      stageNumber,
      trackIndex,
      Number(x.toFixed(2)),
      Number(y.toFixed(2)),
      Number(z.toFixed(2)),
      handle,
      now
    )
    .run();

  // Keep only the latest 250 falls per stage so D1 stays compact
  await env.DB.prepare(
    `DELETE FROM cliff_falls
     WHERE stage_number = ?
       AND id NOT IN (
         SELECT id FROM cliff_falls WHERE stage_number = ? ORDER BY created_at DESC LIMIT 250
       )`
  )
    .bind(stageNumber, stageNumber)
    .run();

  return json({ ok: true });
}

/**
 * Computes a generous theoretical physics upper bound for a run's score
 * so god-tier legitimate 4-stage full-combo runs (~80M–200M) always pass
 * while impossible spoofed payloads (e.g. Stage 1 99M or 5 moots 50M) are rejected.
 */
function computeTheoreticalMaxScore(
  stageNumber: number,
  isekaiCount: number,
  driftSeconds: number
): number {
  const stageMults = [1.0, 1.5, 2.0, 3.0];
  const stageWeightMax = [3.8, 5.8, 8.2, 12.2][Math.min(3, Math.max(0, stageNumber - 1))];
  const topStageMult = stageMults[Math.min(3, Math.max(0, stageNumber - 1))];

  const comboSum = (isekaiCount * (isekaiCount + 1)) / 2;
  const maxMootPts = comboSum * 2250 * stageWeightMax;
  const maxDriftPts = Math.max(4, driftSeconds) * 2100 * topStageMult * Math.max(1, isekaiCount);
  const fixedBonuses = 65_000; // top speed + time bonus + 4 stage checkpoints + clear bonus
  return Math.round((maxMootPts + maxDriftPts + fixedBonuses) * 1.4);
}

async function handleLeaderboardSubmit(request: Request, env: Env): Promise<Response> {
  const user = await readSession(request, env);
  if (!user) {
    return json({ error: 'Sign in with X to post to the Global Leaderboard.' }, 401);
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON payload' }, 400);
  }

  const score = Math.round(Number(body.score));
  const stageNumber = Math.round(Number(body.stageNumber));
  const isekaiCount = Math.round(Number(body.isekaiCount));
  const topSpeedKmh = Math.round(Number(body.topSpeedKmh));
  const driftSeconds = Number(Number(body.driftSeconds).toFixed(1));
  const timeElapsedSec = Number(Number(body.timeElapsedSec).toFixed(1));
  const outcome = String(body.outcome || '');
  const grade = String(body.grade || '');
  const stageLabel = String(body.stageLabel || 'FIRST STAGE').slice(0, 32);
  const runToken = typeof body.runToken === 'string' ? body.runToken.trim() : '';

  if (
    !Number.isFinite(score) ||
    score <= 0 ||
    score > 500_000_000 ||
    stageNumber < 1 ||
    stageNumber > 4 ||
    !Number.isFinite(isekaiCount) ||
    isekaiCount < 0 ||
    !Number.isFinite(topSpeedKmh) ||
    topSpeedKmh < 0 ||
    topSpeedKmh > 250 ||
    !Number.isFinite(driftSeconds) ||
    driftSeconds < 0 ||
    !Number.isFinite(timeElapsedSec) ||
    timeElapsedSec < 1.5 ||
    timeElapsedSec > 600 ||
    !['cleared', 'cliff_fall', 'timeout'].includes(outcome) ||
    !['S+', 'S', 'A', 'B', 'C', 'D'].includes(grade)
  ) {
    return json({ error: 'Invalid run telemetry' }, 400);
  }

  // Only 4-stage clears can carry S / S+ grade
  if ((grade === 'S' || grade === 'S+') && outcome !== 'cleared') {
    return json({ error: 'Invalid grade for outcome' }, 400);
  }

  // Max physically spawned moots reachable up to stageNumber (+ buffer)
  const maxReachableMoots = [46, 94, 142, 190][stageNumber - 1];
  if (isekaiCount > maxReachableMoots) {
    return json({ error: 'Impossible moot count for stage' }, 400);
  }

  // Drift seconds cannot exceed actual run duration
  if (driftSeconds > timeElapsedSec + 3.0) {
    return json({ error: 'Impossible drift duration' }, 400);
  }

  // Minimum physical run duration to reach a stage / clear Final Stage
  const minElapsedForStage =
    outcome === 'cleared' ? 52 : stageNumber === 4 ? 38 : stageNumber === 3 ? 24 : stageNumber === 2 ? 12 : 1.5;
  if (timeElapsedSec < minElapsedForStage) {
    return json({ error: 'Run completed faster than physically possible' }, 400);
  }

  // Theoretical perfect-run score ceiling sanity check
  const maxPossibleScore = computeTheoreticalMaxScore(stageNumber, isekaiCount, driftSeconds);
  if (score > maxPossibleScore) {
    return json({ error: 'Score exceeds theoretical run ceiling' }, 400);
  }

  // Per-user submission cooldown (prevents rapid automated score spam)
  const recentSubmit = await env.DB.prepare(
    `SELECT (strftime('%s', 'now') - strftime('%s', created_at)) AS age_sec
     FROM leaderboard
     WHERE x_user_id = ?
     ORDER BY id DESC
     LIMIT 1`
  )
    .bind(user.id)
    .first<{ age_sec: number | null }>();
  if (recentSubmit?.age_sec != null && recentSubmit.age_sec < 6) {
    return json({ error: 'Submitting too fast — finish a real run first!' }, 429);
  }

  // Verify single-use server-issued run token & real wall-clock duration
  const now = Date.now();
  if (!runToken) {
    return json({ error: 'Missing run session token' }, 400);
  }
  const nonceRow = await env.DB.prepare(
    'SELECT nonce, x_user_id, started_at, used_at FROM run_nonces WHERE nonce = ?'
  )
    .bind(runToken)
    .first<{ nonce: string; x_user_id: string | null; started_at: number; used_at: number | null }>();

  if (!nonceRow || nonceRow.used_at !== null) {
    return json({ error: 'Invalid or already-used run token' }, 400);
  }
  if (nonceRow.x_user_id && nonceRow.x_user_id !== user.id) {
    return json({ error: 'Run token belongs to another driver' }, 403);
  }
  const wallSec = (now - nonceRow.started_at) / 1000;
  if (wallSec < Math.max(1.5, timeElapsedSec * 0.72 - 3.5)) {
    return json({ error: 'Wall-clock run duration mismatch' }, 400);
  }
  await env.DB.prepare('UPDATE run_nonces SET used_at = ? WHERE nonce = ?')
    .bind(now, runToken)
    .run();

  // Validate compact RLE input log (for replay/audit sanity check)
  let inputLogJson = '[]';
  let inputTickCount = 0;
  if (body.inputLog && typeof body.inputLog === 'object') {
    const logObj = body.inputLog as { ticks?: unknown; events?: unknown };
    const ticks = Math.round(Number(logObj.ticks ?? 0));
    const events = Array.isArray(logObj.events) ? logObj.events : [];
    const serialized = JSON.stringify({ ticks, events });
    if (ticks < 15 || events.length < 1 || serialized.length > 65_000) {
      return json({ error: 'Invalid run input log' }, 400);
    }
    inputTickCount = ticks;
    inputLogJson = serialized;
  } else {
    return json({ error: 'Missing run input log' }, 400);
  }

  const prevBest = await env.DB.prepare(
    'SELECT MAX(score) as best FROM leaderboard WHERE x_user_id = ?'
  )
    .bind(user.id)
    .first<{ best: number | null }>();

  const insertRes = await env.DB.prepare(
    `INSERT INTO leaderboard
      (x_user_id, x_handle, x_display_name, x_avatar_url, score, grade, outcome,
       stage_number, stage_label, isekai_count, top_speed_kmh, drift_seconds, time_elapsed_sec)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      user.id,
      user.handle,
      user.displayName,
      user.avatarUrl,
      score,
      grade,
      outcome,
      stageNumber,
      stageLabel,
      Math.max(0, isekaiCount),
      Math.max(0, Math.min(250, topSpeedKmh)),
      Math.max(0, driftSeconds),
      Math.max(0, timeElapsedSec)
    )
    .run();

  const insertedId = Number(insertRes.meta?.last_row_id ?? 0);
  if (insertedId > 0) {
    await env.DB.prepare(
      `INSERT INTO run_replays (leaderboard_id, x_user_id, score, stage_number, duration_sec, tick_count, input_log_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(insertedId, user.id, score, stageNumber, timeElapsedSec, inputTickCount, inputLogJson)
      .run();
  }

  // Optional: increment times_isekaid counters on moots_pool for moots hit during this run!
  if (Array.isArray(body.hitHandles) && body.hitHandles.length > 0) {
    const cleanHits = (body.hitHandles as unknown[])
      .map((h) => String(h).trim().replace(/^@+/, '').toLowerCase())
      .filter((h) => /^[a-z0-9_]{1,20}$/.test(h))
      .slice(0, 40);
    if (cleanHits.length > 0) {
      const stmts = cleanHits.map((h) =>
        env.DB.prepare('UPDATE moots_pool SET times_isekaid = times_isekaid + 1 WHERE handle_lower = ?').bind(h)
      );
      await env.DB.batch(stmts);
    }
  }

  const isNewBest = prevBest?.best == null || score > prevBest.best;
  const payload = await buildLeaderboardPayload(env.DB, user.id);
  const rank = payload.myEntry?.rank ?? 1;
  const totalPlayers = payload.totalPlayers;

  // Check Cybertruck Easter egg unlock (clearing Final Stage unlocks it permanently!)
  const clearedRow =
    outcome === 'cleared'
      ? { ok: 1 }
      : await env.DB.prepare(
          "SELECT 1 AS ok FROM leaderboard WHERE x_user_id = ? AND outcome = 'cleared' LIMIT 1"
        )
          .bind(user.id)
          .first<{ ok: number }>();
  const cybertruckUnlocked = Boolean(clearedRow?.ok);

  // Find the exact rival 1 rank above the player (checking both top-100 and aroundMe!)
  const rivalRow =
    rank > 1
      ? payload.aroundMe.find((e) => e.rank === rank - 1) ??
        payload.entries.find((e) => e.rank === rank - 1) ??
        null
      : null;
  const nextRival = rivalRow
    ? {
        handle: rivalRow.x_handle,
        rank: rivalRow.rank,
        score: rivalRow.score,
        pointsBehind: Math.max(1, rivalRow.score - (payload.myEntry?.score ?? score)),
      }
    : null;

  return json({
    ok: true,
    rank,
    totalPlayers,
    isNewBest,
    cybertruckUnlocked,
    nextRival,
    ...payload,
  });
}

// ============================================================================
// Snowball Community Moots Pool + twitterapi.io Fetcher
// ============================================================================

interface TwitterApiUser {
  userName?: string;
  username?: string;
  screen_name?: string;
  name?: string;
  profilePicture?: string;
  profile_image_url_https?: string;
  profile_image_url?: string;
}

interface MootsPoolRow {
  handle: string;
  display_name: string;
  avatar_url: string | null;
  accent_color: string;
  times_isekaid: number;
}

async function handleDefaultMootsPool(env: Env): Promise<Response> {
  const countBefore = await env.DB.prepare('SELECT COUNT(*) AS total FROM moots_pool').first<{
    total: number;
  }>();

  // Auto-seed (or upgrade legacy <=45-cap seed) from @WagieWeeb's real moots!
  if ((countBefore?.total ?? 0) < 60 && env.TWITTERAPI_IO_KEY) {
    const seedHandle = (env.DEFAULT_SEED_HANDLE || 'WagieWeeb').replace(/^@+/, '');
    await fetchAndCacheMootsForHandle(env, seedHandle, (countBefore?.total ?? 0) > 0);
  }

  const { results } = await env.DB.prepare(
    'SELECT handle, display_name, avatar_url, accent_color, times_isekaid FROM moots_pool ORDER BY RANDOM() LIMIT 240'
  ).all<MootsPoolRow>();

  const countRow = await env.DB.prepare('SELECT COUNT(*) AS total FROM moots_pool').first<{
    total: number;
  }>();

  const moots: CachedMoot[] = results.map((r) => ({
    handle: r.handle,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
    accentColor: r.accent_color,
  }));

  return json({
    moots,
    totalPoolCount: countRow?.total ?? moots.length,
    seedHandle: env.DEFAULT_SEED_HANDLE || 'WagieWeeb',
  });
}

async function handleFetchMoots(request: Request, url: URL, env: Env): Promise<Response> {
  const session = await readSession(request, env);
  if (!session) {
    return json({ error: 'Sign in with X to load your personal moots.' }, 401);
  }

  // Always scope personal moot fetching to the signed-in user to protect twitterapi.io credits
  const rawHandle = session.handle.trim().replace(/^@+/, '');
  if (!rawHandle || !/^[A-Za-z0-9_]{1,20}$/.test(rawHandle)) {
    return json({ error: 'Invalid X handle' }, 400);
  }

  const forceRefresh = url.searchParams.get('refresh') === '1';
  const result = await fetchAndCacheMootsForHandle(env, rawHandle, forceRefresh);

  if (result.error) {
    return json({ error: result.error }, result.status ?? 500);
  }

  // Keep user's personal moots FIRST, then top up with unique accounts from the community pool
  // so every 4-stage run (~178 slots) has 100% unique people with zero repeats!
  const combined: CachedMoot[] = [...result.moots];
  if (combined.length < 210) {
    const seen = new Set(combined.map((m) => m.handle.replace(/^@+/, '').toLowerCase()));
    seen.add(rawHandle.toLowerCase());
    const extraRes = await env.DB.prepare(
      'SELECT handle, display_name, avatar_url, accent_color, times_isekaid FROM moots_pool ORDER BY RANDOM() LIMIT 240'
    ).all<MootsPoolRow>();
    for (const r of extraRes.results) {
      const key = r.handle.replace(/^@+/, '').toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      combined.push({
        handle: r.handle,
        displayName: r.display_name,
        avatarUrl: r.avatar_url,
        accentColor: r.accent_color,
      });
      if (combined.length >= 220) break;
    }
  }

  const countRow = await env.DB.prepare('SELECT COUNT(*) AS total FROM moots_pool').first<{
    total: number;
  }>();

  return json({
    targetHandle: rawHandle,
    source: result.source,
    isMutuals: result.isMutuals,
    moots: combined,
    totalPoolCount: countRow?.total ?? combined.length,
  });
}

async function fetchAndCacheMootsForHandle(
  env: Env,
  rawHandle: string,
  forceRefresh: boolean
): Promise<{
  moots: CachedMoot[];
  isMutuals: boolean;
  source: 'cache' | 'twitterapi';
  error?: string;
  status?: number;
}> {
  const handleLower = rawHandle.toLowerCase();

  if (!forceRefresh) {
    const cached = await env.DB.prepare(
      'SELECT moots_json, is_mutuals, updated_at FROM moot_cache WHERE handle_lower = ?'
    )
      .bind(handleLower)
      .first<{ moots_json: string; is_mutuals: number; updated_at: number }>();

    if (cached && Date.now() - cached.updated_at < MOOT_CACHE_TTL_MS) {
      const moots = JSON.parse(cached.moots_json) as CachedMoot[];
      // Automatically upgrade legacy <=36-capped cache entries to the full ~240 unique roster!
      if (moots.length > 40) {
        await upsertIntoMootsPool(env.DB, moots, handleLower);
        return {
          moots,
          isMutuals: Boolean(cached.is_mutuals),
          source: 'cache',
        };
      }
    }
  }

  if (!env.TWITTERAPI_IO_KEY) {
    return {
      moots: [],
      isMutuals: false,
      source: 'twitterapi',
      error: 'TWITTERAPI_IO_KEY secret is not configured on Cloudflare yet.',
      status: 503,
    };
  }

  const [followings, followers] = await Promise.all([
    fetchTwitterApiList('followings', rawHandle, env.TWITTERAPI_IO_KEY),
    fetchTwitterApiList('followers', rawHandle, env.TWITTERAPI_IO_KEY),
  ]);

  if (followings.length === 0 && followers.length === 0) {
    return {
      moots: [],
      isMutuals: false,
      source: 'twitterapi',
      error: `Couldn't find followings/followers for @${rawHandle} via twitterapi.io.`,
      status: 404,
    };
  }

  const followerSet = new Set(
    followers.map((u) => extractHandle(u)?.toLowerCase()).filter(Boolean) as string[]
  );

  const mutuals: TwitterApiUser[] = [];
  const nonMutualFollowings: TwitterApiUser[] = [];

  for (const u of followings) {
    const h = extractHandle(u);
    if (!h) continue;
    if (followerSet.has(h.toLowerCase())) {
      mutuals.push(u);
    } else {
      nonMutualFollowings.push(u);
    }
  }

  // Prefer true mutuals; top up from all returned followings & followers (up to 240 unique accounts, zero extra API calls!)
  const isMutuals = mutuals.length >= 6;
  const seen = new Set<string>([handleLower]);
  const combined: TwitterApiUser[] = [];
  for (const u of [...mutuals, ...nonMutualFollowings, ...followers]) {
    const h = extractHandle(u)?.toLowerCase();
    if (!h || seen.has(h)) continue;
    seen.add(h);
    combined.push(u);
    if (combined.length >= 240) break;
  }

  const moots: CachedMoot[] = combined
    .map((u): CachedMoot | null => {
      const handle = extractHandle(u);
      if (!handle) return null;
      const rawPic = u.profilePicture || u.profile_image_url_https || u.profile_image_url || null;
      const upgraded = rawPic ? upgradeAvatarUrl(rawPic) : null;
      return {
        handle: `@${handle}`,
        displayName: u.name || handle,
        avatarUrl: upgraded ? `/api/avatar?url=${encodeURIComponent(upgraded)}` : null,
        accentColor: hashColor(`@${handle}`),
      };
    })
    .filter((m): m is CachedMoot => m !== null);

  await env.DB.prepare(
    `INSERT INTO moot_cache (handle_lower, moots_json, is_mutuals, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(handle_lower) DO UPDATE SET
       moots_json = excluded.moots_json,
       is_mutuals = excluded.is_mutuals,
       updated_at = excluded.updated_at`
  )
    .bind(handleLower, JSON.stringify(moots), isMutuals ? 1 : 0, Date.now())
    .run();

  await upsertIntoMootsPool(env.DB, moots, handleLower);

  return { moots, isMutuals, source: 'twitterapi' };
}

async function upsertIntoMootsPool(
  db: D1Database,
  moots: CachedMoot[],
  addedBy: string
): Promise<void> {
  if (moots.length === 0) return;
  const now = Date.now();
  const CHUNK_SIZE = 50;
  for (let i = 0; i < moots.length; i += CHUNK_SIZE) {
    const chunk = moots.slice(i, i + CHUNK_SIZE);
    const stmts = chunk.map((m) => {
      const cleanHandle = m.handle.startsWith('@') ? m.handle : `@${m.handle}`;
      const lower = cleanHandle.slice(1).toLowerCase();
      return db
        .prepare(
          `INSERT INTO moots_pool (handle_lower, handle, display_name, avatar_url, accent_color, added_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(handle_lower) DO UPDATE SET
             display_name = excluded.display_name,
             avatar_url = COALESCE(excluded.avatar_url, moots_pool.avatar_url),
             updated_at = excluded.updated_at`
        )
        .bind(lower, cleanHandle, m.displayName, m.avatarUrl, m.accentColor, addedBy, now);
    });
    await db.batch(stmts);
  }
}

async function fetchTwitterApiList(
  kind: 'followings' | 'followers',
  userName: string,
  apiKey: string
): Promise<TwitterApiUser[]> {
  const endpoint = `https://api.twitterapi.io/twitter/user/${kind}?userName=${encodeURIComponent(userName)}&pageSize=200`;
  const res = await fetch(endpoint, {
    headers: { 'X-API-Key': apiKey },
  });
  if (!res.ok) {
    console.warn(`twitterapi.io ${kind} failed:`, res.status);
    return [];
  }
  const data = (await res.json()) as Record<string, unknown>;
  const list =
    (Array.isArray(data[kind]) && (data[kind] as TwitterApiUser[])) ||
    (Array.isArray(data.users) && (data.users as TwitterApiUser[])) ||
    (Array.isArray(data.data) && (data.data as TwitterApiUser[])) ||
    [];
  return list;
}

function extractHandle(u: TwitterApiUser): string | null {
  return u.userName || u.username || u.screen_name || null;
}

// ============================================================================
// CORS-safe X Avatar Proxy (strictly pbs.twimg.com only!)
// ============================================================================

async function handleAvatarProxy(url: URL): Promise<Response> {
  const target = url.searchParams.get('url');
  if (!target) return new Response('Missing url', { status: 400 });

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return new Response('Invalid url', { status: 400 });
  }

  if (parsed.protocol !== 'https:' || parsed.hostname !== 'pbs.twimg.com') {
    return new Response('Disallowed host', { status: 403 });
  }

  const upstream = await fetch(parsed.toString(), {
    cf: { cacheTtl: 86400, cacheEverything: true },
  } as RequestInit);

  if (!upstream.ok) {
    return new Response('Avatar unavailable', { status: 404 });
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') || 'image/jpeg',
      'Cache-Control': 'public, max-age=86400',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

// ============================================================================
// Session Signing & Utilities
// ============================================================================

function parseAllowedHandles(env: Env): string[] | null {
  const raw = (env.ALLOWED_X_HANDLES ?? '').trim();
  if (!raw || raw === '*') return null;
  return raw
    .split(',')
    .map((s) => s.trim().replace(/^@+/, '').toLowerCase())
    .filter(Boolean);
}

function upgradeAvatarUrl(raw: string): string {
  return raw.replace('_normal.', '_200x200.');
}

function hashColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  return PALETTE[Math.abs(h) % PALETTE.length];
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function randomBase64Url(bytesLen: number): string {
  const bytes = new Uint8Array(bytesLen);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return toBase64Url(new Uint8Array(digest));
}

async function hmacKey(env: Env): Promise<CryptoKey> {
  const secret = env.SESSION_SECRET || env.X_CLIENT_SECRET || 'dev-fallback-change-me';
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function signSession(session: SessionUser, env: Env): Promise<string> {
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify(session)));
  const key = await hmacKey(env);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return `${payload}.${toBase64Url(new Uint8Array(sig))}`;
}

async function readSession(request: Request, env: Env): Promise<SessionUser | null> {
  const cookieHeader = request.headers.get('Cookie');
  if (!cookieHeader) return null;

  const match = cookieHeader
    .split(';')
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${SESSION_COOKIE}=`));
  if (!match) return null;

  const token = match.slice(SESSION_COOKIE.length + 1);
  const dot = token.indexOf('.');
  if (dot <= 0) return null;

  const payloadB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);

  try {
    const key = await hmacKey(env);
    const sigBytes = fromBase64Url(sigB64);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      new TextEncoder().encode(payloadB64)
    );
    if (!valid) return null;

    const decoded = new TextDecoder().decode(fromBase64Url(payloadB64));
    const session = JSON.parse(decoded) as SessionUser;
    if (!session.id || !session.handle || session.exp < Date.now()) return null;
    return session;
  } catch {
    return null;
  }
}

function fromBase64Url(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
