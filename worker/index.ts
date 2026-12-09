/**
 * Cloudflare Worker backend for isekai.meme:
 * - X OAuth 2.0 PKCE login (with ALLOWED_X_HANDLES testing allowlist)
 * - Global D1 Leaderboard (best run per X user + rank lookup)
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
}

interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  ASSETS: AssetsFetcher;
  DB: D1Database;
  ALLOWED_X_HANDLES?: string;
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
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, url, env);
      } catch (err) {
        console.error('API Error:', err);
        return json({ error: 'Internal server error' }, 500);
      }
    }

    return env.ASSETS.fetch(request);
  },
};

async function handleApi(request: Request, url: URL, env: Env): Promise<Response> {
  const path = url.pathname;
  const method = request.method;

  if (path === '/api/me' && method === 'GET') {
    const user = await readSession(request, env);
    const allowed = parseAllowedHandles(env);
    return json({
      user,
      configStatus: {
        xOauthReady: Boolean(env.X_CLIENT_ID),
        twitterApiReady: Boolean(env.TWITTERAPI_IO_KEY),
        testingOnly: allowed !== null,
        allowedHandles: allowed ?? [],
      },
    });
  }

  if (path === '/api/auth/x/login' && method === 'GET') {
    return handleXLogin(url, env);
  }

  if (path === '/api/auth/x/callback' && method === 'GET') {
    return handleXCallback(url, env);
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
    const lb = await fetchTopLeaderboard(env.DB, 20);
    const cutoffScore = lb.length >= 20 ? lb[lb.length - 1].score : 0;
    return json({ entries: lb, cutoffScore });
  }

  if (path === '/api/leaderboard' && method === 'POST') {
    return handleLeaderboardSubmit(request, env);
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
// X OAuth 2.0 PKCE Login (with Testing Allowlist)
// ============================================================================

async function handleXLogin(url: URL, env: Env): Promise<Response> {
  if (!env.X_CLIENT_ID) {
    return Response.redirect(`${url.origin}/?auth_error=missing_x_config`, 302);
  }

  const state = randomBase64Url(24);
  const codeVerifier = randomBase64Url(48);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  const now = Date.now();

  // Prune stale states (>15m) & save new PKCE verifier in D1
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

async function handleXCallback(url: URL, env: Env): Promise<Response> {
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

  // Immediately delete one-time state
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

  const avatarUrl = xUser.profile_image_url
    ? upgradeAvatarUrl(xUser.profile_image_url)
    : null;

  const session: SessionUser = {
    id: xUser.id,
    handle: xUser.username,
    displayName: xUser.name || xUser.username,
    avatarUrl,
    exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
  };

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
// Global Leaderboard (D1)
// ============================================================================

interface LeaderboardRow {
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

async function fetchTopLeaderboard(db: D1Database, limit: number): Promise<LeaderboardRow[]> {
  const { results } = await db
    .prepare(
      `WITH ranked AS (
         SELECT *,
           ROW_NUMBER() OVER (PARTITION BY x_user_id ORDER BY score DESC, created_at ASC) AS rn
         FROM leaderboard
       )
       SELECT x_user_id, x_handle, x_display_name, x_avatar_url, score, grade, outcome,
              stage_number, stage_label, isekai_count, top_speed_kmh, drift_seconds,
              time_elapsed_sec, created_at
       FROM ranked
       WHERE rn = 1
       ORDER BY score DESC, created_at ASC
       LIMIT ?`
    )
    .bind(limit)
    .all<LeaderboardRow>();
  return results;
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

  if (
    !Number.isFinite(score) ||
    score <= 0 ||
    score > 5_000_000 ||
    stageNumber < 1 ||
    stageNumber > 4 ||
    !['cleared', 'cliff_fall', 'timeout'].includes(outcome) ||
    !['S+', 'S', 'A', 'B', 'C', 'D'].includes(grade)
  ) {
    return json({ error: 'Invalid run telemetry' }, 400);
  }

  // Check user's previous best before inserting
  const prevBest = await env.DB.prepare(
    'SELECT MAX(score) as best FROM leaderboard WHERE x_user_id = ?'
  )
    .bind(user.id)
    .first<{ best: number | null }>();

  await env.DB.prepare(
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
      Math.max(0, Math.min(350, topSpeedKmh)),
      Math.max(0, driftSeconds),
      Math.max(0, timeElapsedSec)
    )
    .run();

  const isNewBest = prevBest?.best == null || score > prevBest.best;
  const bestScore = Math.max(score, prevBest?.best ?? 0);

  // Compute user's global rank among unique X players
  const rankRow = await env.DB.prepare(
    `SELECT COUNT(*) + 1 AS rank FROM (
       SELECT x_user_id, MAX(score) AS best_score FROM leaderboard GROUP BY x_user_id
     ) WHERE best_score > ?`
  )
    .bind(bestScore)
    .first<{ rank: number }>();

  const entries = await fetchTopLeaderboard(env.DB, 20);
  const cutoffScore = entries.length >= 20 ? entries[entries.length - 1].score : 0;

  return json({
    ok: true,
    rank: rankRow?.rank ?? 1,
    isNewBest,
    entries,
    cutoffScore,
  });
}

// ============================================================================
// twitterapi.io Real Moots Fetcher (with 24h D1 Cache)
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

async function handleFetchMoots(request: Request, url: URL, env: Env): Promise<Response> {
  const session = await readSession(request, env);
  const rawHandle = (url.searchParams.get('handle') || session?.handle || '')
    .trim()
    .replace(/^@+/, '');

  if (!rawHandle || !/^[A-Za-z0-9_]{1,20}$/.test(rawHandle)) {
    return json({ error: 'Provide a valid X @handle' }, 400);
  }

  const handleLower = rawHandle.toLowerCase();

  // During closed testing, protect twitterapi.io credits by only allowing allowlisted handles or logged-in testers
  const allowed = parseAllowedHandles(env);
  if (allowed !== null && !session && !allowed.includes(handleLower)) {
    return json(
      {
        error: `Live moot fetching is currently in closed testing for @${allowed.join(', @')}. Sign in with X or type custom handles below!`,
      },
      403
    );
  }

  const forceRefresh = url.searchParams.get('refresh') === '1' && Boolean(session);

  // 1. Check 24h D1 cache first
  if (!forceRefresh) {
    const cached = await env.DB.prepare(
      'SELECT moots_json, is_mutuals, updated_at FROM moot_cache WHERE handle_lower = ?'
    )
      .bind(handleLower)
      .first<{ moots_json: string; is_mutuals: number; updated_at: number }>();

    if (cached && Date.now() - cached.updated_at < MOOT_CACHE_TTL_MS) {
      const moots = JSON.parse(cached.moots_json) as CachedMoot[];
      return json({
        targetHandle: rawHandle,
        source: 'cache',
        isMutuals: Boolean(cached.is_mutuals),
        moots,
      });
    }
  }

  if (!env.TWITTERAPI_IO_KEY) {
    return json(
      {
        error: 'TWITTERAPI_IO_KEY secret is not configured on Cloudflare yet.',
        needsSecret: true,
      },
      503
    );
  }

  // 2. Fetch followings & followers in parallel from twitterapi.io to find real mutuals ("moots")!
  const [followings, followers] = await Promise.all([
    fetchTwitterApiList('followings', rawHandle, env.TWITTERAPI_IO_KEY),
    fetchTwitterApiList('followers', rawHandle, env.TWITTERAPI_IO_KEY),
  ]);

  if (followings.length === 0 && followers.length === 0) {
    return json(
      {
        error: `Couldn't find followings/followers for @${rawHandle} via twitterapi.io (account may be private or empty).`,
      },
      404
    );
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

  // Prefer true mutuals; top up from followings if fewer than 10 mutuals in first page
  const isMutuals = mutuals.length >= 6;
  const combined = [...mutuals, ...nonMutualFollowings].slice(0, 32);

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

  // Save in D1 cache for 24h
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

  return json({
    targetHandle: rawHandle,
    source: 'twitterapi',
    isMutuals,
    moots,
  });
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
