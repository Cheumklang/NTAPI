/**
 * free-pi bridge.
 *
 * The published `free-pi-cli` has no `--mode rpc`: its entry point always boots
 * the TUI. So instead of spawning it, we do what its own `launchPi()` does:
 * create a pi agent session, register the `free-pi` provider against the free-pi
 * backend, and drive it with the pi SDK.
 *
 * All values that mirror free-pi-cli (base URL, provider config, catalog shape)
 * are copied from free-pi-cli 0.6.19 so this app talks to the same backend.
 * Credentials default to the CLI's ~/.free-pi/agent/credentials.json for
 * standalone use; the desktop app calls setAgentDir() so each local profile
 * keeps its own login under that profile's data root instead of sharing one.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const { planProviders, FREE_PI_TOOL_NAMES, ZRO_PROVIDER, NVIDIA_PROVIDER, TOKENHARBOR_PROVIDER, TOKENROUTER_PROVIDER, LLM7_PROVIDER, DEEPSEEK_PROVIDER, ANTHROPIC_PROVIDER, GOOGLE_PROVIDER, ZAI_PROVIDER, OPENROUTER_PROVIDER, KILO_PROVIDER, CLOUDFLARE_PROVIDER, MISTRAL_PROVIDER, POLLINATIONS_PROVIDER, OPENAI_PROVIDER } = require('./provider-plan');
const { listAccess, describeForTool, callProvider, PROVIDER_APIS } = require('./provider-apis');
const { askWithProvider } = require('./provider-chat');
const { ASK_MODEL_TIMEOUT_MS, askableProviders, createAskBudget } = require('./ask-model');
const { createHelpers, HELPER_TOOL_NAMES } = require('./helper-agent');
const { runProbes } = require('./model-probe');
const { detectClientVersion, upgradedClientVersion, FALLBACK_CLIENT_VERSION } = require('./client-version');
const { COARENA_PROVIDER, coarenaProviderConfig, coarenaModelEntries, fetchCoarenaModels, retagModels, setCoarenaFreeTier } = require('./coarena');
const {
  EXTENSION_ID,
  DEFAULT_PORT,
  CHROME_EXTENSIONS_URL,
  BROWSER_TOOLS,
  browserGuardedTools,
  createBrowserBridge,
} = require('./browser-bridge');
const { formatSnapshot, findInTable } = require('./browser-snapshot');
const { createTodoNudger } = require('./todo-nudge');
const { sanitizeToolResult } = require('./binary-guard');
const { createRefTables, resolveRefArgs, resolveFieldRefs } = require('./browser-target');
const { REACTIONS } = require('./chat-reactions');
const { ZRO_MODELS, zroProviderConfig, zroModelEntries, resolveZroModels } = require('./zro');
const { fallback } = require('./catalog-facts');
const { resolveNvidiaModels, nvidiaProviderConfig, nvidiaModelEntries } = require('./nvidia');
const {
  resolveTokenHarborModels,
  tokenharborProviderConfig,
  tokenharborModelEntries,
} = require('./tokenharbor');
const {
  resolveTokenRouterModels,
  tokenrouterProviderConfig,
  tokenrouterModelEntries,
} = require('./tokenrouter');
const {
  fetchLlm7Models,
  llm7ProviderConfig,
  llm7ModelEntries,
} = require('./llm7');
const {
  resolveDeepSeekModels,
  deepseekProviderConfig,
  deepseekModelEntries,
} = require('./deepseek');
const {
  resolveAnthropicModels,
  anthropicProviderConfig,
  anthropicModelEntries,
} = require('./anthropic');
const {
  resolveGoogleModels,
  googleProviderConfig,
  googleModelEntries,
} = require('./google-ai');
const { resolveZaiModels, zaiProviderConfig, zaiModelEntries } = require('./zai');
const {
  LOCAL_CHAT_PROVIDER,
  LOCAL_CHAT_MODEL_ID,
  localChatProviderConfig,
  localChatModelEntries,
} = require('./local-chat');
const {
  resolveOpenRouterModels,
  openrouterProviderConfig,
  openrouterModelEntries,
} = require('./openrouter');
const {
  resolveKiloModels,
  kiloProviderConfig,
  kiloModelEntries,
} = require('./kilo');
const {
  resolveCloudflareModels,
  cloudflareProviderConfig,
  cloudflareModelEntries,
} = require('./cloudflare');
const {
  resolveMistralModels,
  mistralProviderConfig,
  mistralModelEntries,
} = require('./mistral');
const {
  GROK_PROVIDER,
  resolveGrokModels,
  grokProviderConfig,
  grokModelEntries,
} = require('./grok');
const {
  resolvePollinationsModels,
  pollinationsProviderConfig,
  pollinationsModelEntries,
} = require('./pollinations');
const {
  resolveOpenaiModels,
  openaiProviderConfig,
  openaiModelEntries,
} = require('./openai');
const { withModelCapabilities } = require('./model-vision');
const modelUsable = require('./model-usable');
const { profilePrompt } = require('./user-profile');
const { providerIdleTimeoutMs } = require('./provider-timeout');
const { tagPlans } = require('./model-filter');
const { pruneImages } = require('./image-history');
const { recallUserMessages, remindFreePiTask } = require('./compaction-memory');
const { reviewAllowance } = require('./image-review');
const LOCAL_READ = require('./local-read');
const freepiPaths = require('./freepi-paths');

const DEFAULT_BASE_URL = 'https://api.freepi.ai';
const PROVIDER_NAME = 'free-pi';
const DEFENSE_PROVIDER_NAME = 'free-pi-defense';
const CONTEXT_WINDOW = 200000;
// 8,192 cut a whole-file `write` off mid-call and the turn ended with no answer
// at all (2026-11-26). The ceiling was ours, not the backend's: a probe with
// max_tokens=32768 answered 32,290 output tokens in one go.
const MAX_OUTPUT_TOKENS = 32768;
const MODEL_ID = 'deepseek/deepseek-v4-flash';
const SAFE_TOOLS = ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'];
const FREE_PI_DIR_NAME = freepiPaths.LEGACY_DIR_NAME;
/** Set by the desktop app to this profile's own FreePi agent folder. */
let agentDirOverride = null;

/**
 * The version header the backend compares against `min` in /client-version.
 *
 * Resolved per call, not once at load: a CLI the user updates mid-session must
 * be visible without restarting the app, and the answer is never below the
 * protocol floor (see src/client-version.js).
 */
function currentClientVersion() {
  return detectClientVersion();
}

function getAgentDir() {
  return agentDirOverride || path.join(os.homedir(), FREE_PI_DIR_NAME, 'agent');
}
/** Point the token (and guest token) at one profile's own folder. */
function setAgentDir(dir) {
  agentDirOverride = dir ? path.resolve(String(dir)) : null;
}
function getCredentialsPath(agentDir = getAgentDir()) {
  return freepiPaths.credentialsInAgentDir(agentDir);
}
function resolveBaseUrl(env = process.env) {
  return env.FREEPI_BASE_URL || DEFAULT_BASE_URL;
}

async function loadJwt(credentialsPath) {
  try {
    const parsed = JSON.parse(await fs.promises.readFile(credentialsPath, 'utf8'));
    return typeof parsed.token === 'string' && parsed.token.length > 0 ? parsed.token : null;
  } catch {
    return null;
  }
}

async function saveJwt(credentialsPath, token) {
  await fs.promises.mkdir(path.dirname(credentialsPath), { recursive: true });
  await fs.promises.writeFile(credentialsPath, JSON.stringify({ token }), { mode: 0o600 });
}

function completionsBaseUrl(baseUrl) {
  const trimmed = baseUrl.replace(/\/+$/, '');
  return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`;
}

function deviceReport() {
  // Keep this intentionally minimal; the CLI sends a fuller report.
  return {};
}

/** Start a guest session (same endpoint the CLI uses when no token is stored). */
async function startGuestSession(baseUrl) {
  const res = await fetch(new URL('/auth/guest', baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      // The backend validates this as a string; a number is rejected with
      // "invalid body". "4" is the current terms version used by the CLI.
      consent_version: '4',
      client: { os: process.platform, cli_version: currentClientVersion() },
      ...deviceReport(),
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let code = null;
    let message = '';
    try {
      const parsed = JSON.parse(text);
      code = parsed.code || null;
      message = parsed.message || '';
    } catch {}
    if (code === 'guest_unavailable' || code === 'guest_login_required') {
      throw new Error(
        'Guest access is turned off for this network. Sign in with GitHub (Settings → Sign in…) to keep using free-pi.'
      );
    }
    throw new Error(`guest start failed: HTTP ${res.status} ${message || text.slice(0, 200)}`);
  }
  const parsed = await res.json();
  if (!parsed || typeof parsed.token !== 'string') throw new Error('guest start returned no token');
  return parsed;
}

async function fetchMe(baseUrl, jwt) {
  // The same ceiling the catalog uses: a stalled request must not hold up
  // opening a chat, and the guest fallback below already covers no answer.
  const res = await fetch(new URL('/me', baseUrl), {
    signal: AbortSignal.timeout(4000),
    headers: { authorization: `Bearer ${jwt}`, 'x-freepi-features': 'choice-prompts' },
  }).catch(() => null);
  if (!res || !res.ok) return null;
  return res.json().catch(() => null);
}

/** Same shape as the CLI's version check; only the model catalog is used here. */
async function fetchCatalog(baseUrl, jwt) {
  try {
    const res = await fetch(new URL('/client-version', baseUrl), {
      signal: AbortSignal.timeout(4000),
      headers: jwt ? { authorization: `Bearer ${jwt}` } : undefined,
    });
    if (!res.ok) return { model: undefined, models: undefined };
    const parsed = await res.json();
    return { model: parsed.model, models: parsed.models };
  } catch {
    return { model: undefined, models: undefined };
  }
}

function splitCatalogModels(models) {
  // The catalog's `name` is the marketing string the terminal shows, emoji and
  // "Free Unlimited: limited time" suffix included; `display_name` is the plain
  // one. The picker has no room for the pitch, so the plain name wins whenever
  // the catalog offers it.
  const list = (models || []).map((model) => ({
    ...model,
    name: (typeof model?.display_name === 'string' && model.display_name) || model?.name || model?.id,
  }));
  return {
    main: list.filter((m) => m.section !== 'defense'),
    defense: list.filter((m) => m.section === 'defense'),
  };
}
/**
 * The picker's rows for free-pi.
 *
 * When the catalog publishes no `models` array there is exactly one route to
 * offer. Its id is ours (`MODEL_ID`, the one this app has been talking to), and
 * the catalog's `model` string is a display name — `"DeepSeek V4 Flash"` — so it
 * may name the row but it must never be sent as the id (free-pi dropped the
 * multi-model catalog in 2026-12: `/client-version` returns 0 models).
 */
function catalogModelsFor(models, catalogName) {
  const main = splitCatalogModels(models || []).main;
  if (main.length > 0) return main;
  const name = typeof catalogName === 'string' && catalogName.trim() ? catalogName.trim() : MODEL_ID;
  return [{ id: MODEL_ID, name }];
}
function defenseModelsFor(models) {
  return splitCatalogModels(models || []).defense;
}

/**
 * One dropdown entry — the shape the renderer receives. `plan` and `planNote`
 * travel with it so the picker can separate the free routes from the ones that
 * spend money, using the provider's own catalog rather than a second lookup.
 */
function modelEntry(provider, model) {
  return {
    provider,
    id: model.id,
    name: model.name,
    plan: model.plan === 'paid' || model.plan === 'unknown' ? model.plan : 'free',
    planNote: model.planNote || '',
    // The price per million tokens, when the provider publishes one. The window
    // shows it in the language's currency, so it has to reach the renderer.
    cost: model.cost || null,
    // FreePi's free group and how fast a route draws the daily credits.
    access: model.access,
    usageX: model.usage_x || undefined,
  };
}

function buildProviderConfig(baseUrl, jwt, sessionId, models, name = PROVIDER_NAME) {
  return {
    name,
    baseUrl: completionsBaseUrl(baseUrl),
    apiKey: jwt,
    api: 'openai-completions',
    headers: { 'x-session-id': sessionId, 'x-client-version': currentClientVersion() },
    models: models.map((m) => ({
      id: m.id,
      name: m.name,
      reasoning: true,
      compat: { supportsDeveloperRole: false },
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: CONTEXT_WINDOW,
      maxTokens: MAX_OUTPUT_TOKENS,
    })),
  };
}

/**
 * Resolve credentials, refreshing a guest token when the stored one is rejected.
 */
/**
 * What the account looks like, remembered for a few minutes.
 *
 * `fetchMe` is a network round trip, and it ran on every chat opened — one of
 * the reasons "new chat" felt slow. A plan or guest state does not change
 * second to second, and only a real answer is remembered: `null` (401 or
 * offline) must be asked again next time.
 */
const AUTH_TTL_MS = 5 * 60 * 1000;
const authCache = new Map();

async function cachedFetchMe(baseUrl, jwt) {
  const hit = authCache.get(jwt);
  if (hit && Date.now() - hit.at < AUTH_TTL_MS) return hit.me;
  /*
   * Kept on disk as well, for the same five minutes.
   *
   * This call is the single biggest thing standing between a launch and a
   * window with a conversation in it — measured at 1.2 s against the real
   * backend, on every restart of the program. The answer only says who the
   * token belongs to (guest or not, plan, credits), and it is no more current
   * here than the five minutes of memory cache above already accepts
   * (2026-11-26).
   */
  return cachedCatalog(
    'me',
    `${baseUrl}|${jwt}`,
    async () => {
      const me = await fetchMe(baseUrl, jwt);
      // A rejected or unreachable token is never written down: the caller has
      // to see that failure and fall back to a guest session.
      if (!me) throw new Error('no account for this token');
      authCache.set(jwt, { at: Date.now(), me });
      return me;
    },
    null,
    AUTH_TTL_MS,
    // Never an old answer: guest or not, and the credits left, must be current.
    { stale: false }
  );
}

/** The FreePi model catalog, remembered per token for the same reason. */
const catalogByJwt = new Map();

async function cachedFetchCatalog(baseUrl, jwt) {
  const hit = catalogByJwt.get(jwt);
  if (hit && Date.now() - hit.at < CATALOG_TTL_MS) return hit.value;
  const value = await fetchCatalog(baseUrl, jwt);
  if (value && value.models) catalogByJwt.set(jwt, { at: Date.now(), value });
  return value;
}

async function resolveAuth(baseUrl, credentialsPath) {
  let jwt = await loadJwt(credentialsPath);
  if (!jwt) {
    const guest = await startGuestSession(baseUrl);
    await saveJwt(credentialsPath, guest.token);
    jwt = guest.token;
    return { jwt, guest: true, fresh: true };
  }
  const me = await cachedFetchMe(baseUrl, jwt);
  if (me === null) {
    // 401 or network issue: try a guest session before giving up.
    try {
      const guest = await startGuestSession(baseUrl);
      await saveJwt(credentialsPath, guest.token);
      return { jwt: guest.token, guest: true, fresh: true };
    } catch {
      return { jwt, guest: false, fresh: false };
    }
  }
  return { jwt, guest: Boolean(me.guest), me, fresh: false };
}

/* ------------------------------- ads -------------------------------
 * free-pi is free because ads pay for it, and the backend enforces that:
 * a client that never asks for an ad and never reports the impression gets
 * `403 ads_required` on every completion, with no assistant text at all.
 * That is what the CLI's `pi-ads` extension prevents, so this mirrors it:
 *
 *   1. start a turn (a fresh uuid),
 *   2. GET /ads/next?slot=banner tagged with that turn id,
 *   3. show the ad to the user and report the impression,
 *   4. send the same turn id on the completion request.
 *
 * The ad is fetched before each user message (and once at session start), so
 * the turn the model answers always has an ad attached to it.
 */

const TURN_HEADER = 'x-turn-id';
const ADS_TIMEOUT_MS = 5000;
const LAUNCH_AD_MAX_AGE_MS = 60 * 60000;
/**
 * Providers cap images per request (Coarena: 8). Keep the newest four so a long
 * render-QC run cannot push the session over the limit and brick every turn.
 */
const MAX_REQUEST_IMAGES = 4;
/**
 * Token Harbor rejects a request body over 4 MB. Old screenshots stay in the
 * conversation, so cap the total base64 size of the images we resend, not just
 * how many there are.
 */
const MAX_REQUEST_IMAGE_BYTES = 1_200_000;
/**
 * How many images one user turn may look at. A judge of a finished video looks
 * twice; an agent driving a desktop looks after every press ("did that land?"),
 * so the budget is a guard against a loop, not against looking.
 */
const MAX_IMAGE_REVIEWS_PER_TURN = 8;

/**
 * Shrink a picture before it enters the conversation.
 *
 * pi sends the whole conversation on every call, so a full 1920x1080 PNG adds
 * ~1.5 MB of base64 to every later turn until it is pruned. Downscale to at most
 * 1280px and re-encode as JPEG instead. Falls back to the original bytes when
 * Electron's image decoder is not available (headless selftests).
 */
function shrinkImageForModel(buf, mediaType) {
  const original = { data: buf.toString('base64'), mimeType: mediaType };
  try {
    const { nativeImage } = require('electron');
    const img = nativeImage.createFromBuffer(buf);
    if (!img || img.isEmpty()) return original;
    const { width, height } = img.getSize();
    const maxDim = 1280;
    const resized =
      Math.max(width, height) > maxDim
        ? img.resize(width >= height ? { width: maxDim } : { height: maxDim })
        : img;
    const jpeg = resized.toJPEG(72);
    if (jpeg && jpeg.length && jpeg.length < buf.length) {
      return { data: jpeg.toString('base64'), mimeType: 'image/jpeg' };
    }
  } catch {}
  return original;
}

function clientLocaleHeaders() {
  try {
    const o = Intl.DateTimeFormat().resolvedOptions();
    return {
      ...(o.timeZone ? { 'x-client-timezone': o.timeZone } : {}),
      ...(o.locale ? { 'x-client-locale': o.locale } : {}),
    };
  } catch {
    return {};
  }
}

/** Only follow impression pixels that really belong to the ad network. */
function isGravityImpUrl(raw) {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && /(^|\.)trygravity\.(ai|com)$/.test(u.hostname);
  } catch {
    return false;
  }
}

function createAdsClient(options) {
  const {
    baseUrl,
    getToken,
    sessionId,
    clientVersion = currentClientVersion(),
    onAd = () => {},
    log = () => {},
  } = options;

  let turnId = null;
  let lastImpressionToken = null;
  let launchTurnUnused = false;
  let launchAdOk = false;
  let launchPromise = null;
  let launchAt = 0;
  let launchToken = null;

  const startTurn = () => {
    turnId = crypto.randomUUID();
    return turnId;
  };
  const currentTurnId = () => turnId;

  async function adsFetch(pathname, init = {}) {
    const token = await Promise.resolve(getToken());
    const headers = {
      ...(init.headers || {}),
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    };
    if (sessionId) headers['x-session-id'] = sessionId;
    if (pathname.startsWith('/ads/next')) {
      if (turnId) headers[TURN_HEADER] = turnId;
      if (clientVersion) headers['x-client-version'] = clientVersion;
      headers['x-client-os'] = process.platform;
      headers['x-client-arch'] = os.arch();
      Object.assign(headers, clientLocaleHeaders());
    }
    return fetch(`${baseUrl}${pathname}`, {
      ...init,
      signal: AbortSignal.timeout(ADS_TIMEOUT_MS),
      headers,
    });
  }

  async function fetchAdNext(slot, trigger) {
    try {
      const res = await adsFetch(
        `/ads/next?slot=${slot}`,
        trigger ? { headers: { 'x-ad-trigger': trigger } } : undefined
      );
      if (res.status === 204 || !res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  function fireGravityImpression(ad) {
    if (ad?.source !== 'gravity' || !isGravityImpUrl(ad.imp_url)) return false;
    try {
      Promise.resolve(fetch(ad.imp_url, { method: 'GET', signal: AbortSignal.timeout(3000) })).catch(
        () => {}
      );
    } catch {}
    return true;
  }

  async function postImpression(ad, impFired) {
    try {
      await adsFetch('/ads/impression', {
        method: 'POST',
        body: JSON.stringify({
          ad_id: ad.ad_id,
          click_token: ad.click_token,
          ...(impFired ? { imp_fired: true } : {}),
        }),
      });
    } catch {}
  }

  async function showAd(trigger) {
    const turnAtStart = turnId;
    const ad = await fetchAdNext('banner', trigger);
    if (!ad) {
      log('free-pi: no ad available right now');
      return false;
    }
    // A new turn started while this ad was loading, so it belongs to the
    // previous turn. Showing it (and reporting an impression for it) would
    // attach the wrong ad to the new turn.
    if (turnAtStart !== turnId) return false;
    try {
      onAd(ad);
    } catch {}
    if (lastImpressionToken !== ad.click_token) {
      lastImpressionToken = ad.click_token;
      const impFired = fireGravityImpression(ad);
      await postImpression(ad, impFired);
    }
    return true;
  }

  /**
   * Ad for the launch turn. Called once when the session opens so the banner is
   * visible before the first message, and reused by that first message.
   */
  function prefetchLaunchAd() {
    if (!launchPromise) {
      startTurn();
      launchTurnUnused = true;
      launchAdOk = false;
      launchAt = Date.now();
      launchPromise = Promise.resolve(getToken())
        .catch(() => null)
        .then((token) => {
          launchToken = token;
          return showAd('launch');
        })
        .then((ok) => {
          launchAdOk = Boolean(ok);
          return launchAdOk;
        });
    }
    return launchPromise;
  }

  const extension = {
    name: 'ntapi-freepi-ads',
    factory(pi) {
      // Every free-pi completion carries the turn id the ad was fetched for.
      // A Coarena request has no ad behind it, so the header would be noise
      // (and a lie) there.
      pi.on('before_provider_headers', (event, ctx) => {
        if (!turnId) return;
        // Coarena has no ad behind it, so the header would be a lie there. An
        // unknown provider keeps the FreePi behaviour rather than silently
        // dropping the header a free-pi completion needs.
        if (ctx?.getModel?.()?.provider === COARENA_PROVIDER) return;
        event.headers[TURN_HEADER] = turnId;
      });

      /*
       * No ad fetch on session_start.
       *
       * This handler used to `await prefetchLaunchAd()`, and pi awaits every
       * session_start handler before the tab exists — so every restored tab, on
       * every launch, waited 2–3 s for a banner ad before the window could show
       * the conversation it already had on disk. The bridge asks for the same ad
       * right after the tab is up (and the UI is told when it arrives), so the
       * network is never in the way of opening a chat (2026-11-26).
       */

      pi.on('before_agent_start', async (event, ctx) => {
        if (event.messageType !== 'user') return;
        // Switching to a Coarena model must not fetch or require an ad.
        if (ctx?.getModel?.()?.provider === COARENA_PROVIDER) return;
        // The launch ad already covers the first message of a fresh session —
        // but only if it actually arrived and is still fresh.
        if (launchTurnUnused) {
          launchTurnUnused = false;
          if (launchPromise) await launchPromise.catch(() => false);
          const token = await Promise.resolve(getToken()).catch(() => null);
          if (launchAdOk && token === launchToken && Date.now() - launchAt < LAUNCH_AD_MAX_AGE_MS) return;
        }
        startTurn();
        await showAd('user_message');
      });
    },
  };

  /**
   * Ad for the current turn, fetched again while the window sits idle. This is
   * for display only: the next user message still gets its own ad for its own
   * turn, exactly like the terminal client.
   */
  async function rotateAd() {
    if (!turnId) startTurn();
    return showAd();
  }

  return { extension, startTurn, currentTurnId, prefetchLaunchAd, rotateAd };
}

/**
 * Create a pi agent session wired to the free-pi provider.
 *
 * The returned handle exposes:
 *   session      the pi AgentSession
 *   modelList    [{ provider, id, name }] usable with setModel()
 *   setModel()   switch model by id
 *   dispose()
 */
/**
 * One provider catalog per key, remembered for ten minutes.
 *
 * A catalog is a network call, and opening a chat used to make all of them
 * again — one after the other. The answer is just a list of model ids, so ten
 * minutes of staleness costs nothing, while a failed refresh keeps the last
 * good list instead of emptying the picker.
 */
const CATALOG_TTL_MS = 10 * 60 * 1000;
/*
 * How long an old model list may still open a chat while a fresh one is fetched.
 *
 * Ten minutes after the last fetch, "new chat" waited on every provider again —
 * measured at 6.6 s with fifteen keys saved, against 0.5 s on a fresh cache
 * (2026-11-29). A list of model ids is still right a day later, so past the ten
 * minutes the saved list opens the chat at once and the refresh runs behind it.
 * The account check never takes this path: guest or not, and credits, must be
 * current.
 */
const CATALOG_STALE_MAX_MS = 3 * 24 * 60 * 60 * 1000;
const catalogCache = new Map();

/** How long an entry may be kept at all: its own clock if it cannot go stale. */
function catalogKeepMs(entry) {
  return entry && entry.stale === false ? entry.ttl || CATALOG_TTL_MS : CATALOG_STALE_MAX_MS;
}
/** Reads already on the wire, so two tabs opening at once share one request. */
const catalogInFlight = new Map();
/*
 * Reads that failed with nothing real to fall back on. Held in memory only, so a
 * provider that is down does not slow every new chat, and a built-in stand-in
 * list is never written to disk as if the provider had sent it.
 */
const catalogMisses = new Map();

/** Why a catalog answer is not the provider's own list, or '' when it is. */
function catalogFailure(value) {
  if (value?.stale) return String(value.stale);
  if (value?.error) return String(value.error);
  // FreePi's reader answers with neither field when it could not read.
  const unread = value && !Array.isArray(value) && 'models' in value && value.models === undefined && value.model === undefined;
  return unread ? 'the catalog did not answer' : '';
}

const KEPT_LAST = ' · kept the last list';

/** The last real list, marked with why it was not replaced. */
function keepLast(value, reason) {
  const why = `${reason}${KEPT_LAST}`;
  return Array.isArray(value) ? fallback(value, why) : { ...value, error: why };
}
/**
 * Where that cache survives a restart.
 *
 * Ten minutes of memory helped nothing on the complaint that started this —
 * "opening the program again is slow" — because the process, and its cache, had
 * just died. The same provider round trips are on the next launch's critical
 * path, so the answers are written beside the other app data and read back
 * before any tab is built (2026-11-26).
 */
let catalogCacheFile = null;
let catalogSaveTimer = null;

function loadCatalogCache(file) {
  if (!file || file === catalogCacheFile) return;
  catalogCacheFile = file;
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const [id, entry] of Object.entries(saved || {})) {
      if (!entry || !Number.isFinite(entry.at)) continue;
      if (Date.now() - entry.at >= catalogKeepMs(entry)) continue;
      catalogCache.set(id, entry);
    }
  } catch {}
}

function saveCatalogCache() {
  if (!catalogCacheFile || catalogSaveTimer) return;
  catalogSaveTimer = setTimeout(() => {
    catalogSaveTimer = null;
    const fresh = {};
    for (const [id, entry] of catalogCache) {
      if (entry && Date.now() - entry.at < catalogKeepMs(entry)) fresh[id] = entry;
    }
    try {
      const tmp = `${catalogCacheFile}.tmp`;
      fs.mkdirSync(path.dirname(catalogCacheFile), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(fresh));
      fs.renameSync(tmp, catalogCacheFile);
    } catch {}
  }, 300);
  catalogSaveTimer.unref?.();
}

/**
 * Nothing real to show: a resolver's built-in stand-in is dropped, so the menu
 * never offers a model the provider did not send. The reason stays on it.
 */
function noList(value, reason) {
  if (Array.isArray(value)) return fallback([], reason);
  return { ...value, models: value?.models && [], error: reason };
}

/** `since` asks for a list read at or after that moment: what the refresh button promises. */
function cachedCatalog(name, key, run, empty = [], ttlMs = CATALOG_TTL_MS, { stale = true, since = 0 } = {}) {
  const clean = String(key || '').trim();
  if (!clean) return Promise.resolve(empty);
  // The id is a hash, and it has to be: this map is written to disk, and a
  // plain `${name}:${key}` would put the user's API keys in a file in the clear.
  const id = `${name}:${crypto.createHash('sha256').update(clean).digest('hex').slice(0, 16)}`;
  const hit = catalogCache.get(id);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && (since ? hit.at >= since : age < (hit.ttl || CATALOG_TTL_MS))) return Promise.resolve(hit.value);
  const miss = !since && !hit && catalogMisses.get(id);
  if (miss && Date.now() - miss.at < CATALOG_TTL_MS) return Promise.resolve(miss.value);
  // Past its ten minutes but still a usable list: answer with it now and fetch
  // the new one behind the chat (see CATALOG_STALE_MAX_MS).
  const serveOld = !since && Boolean(hit) && stale && hit.stale !== false && age < CATALOG_STALE_MAX_MS;
  // Restored tabs are opened together, and without this each one asked the same
  // provider for the same catalog in the same instant — four times the traffic
  // and four chances to wait on the same slow endpoint.
  const pending = catalogInFlight.get(id);
  if (pending) return serveOld ? Promise.resolve(hit.value) : pending;
  const request = run()
    .then(
      (value) => {
        // A failed read is never written down, and never replaces a real list.
        const reason = catalogFailure(value);
        if (reason) {
          if (hit) return keepLast(hit.value, reason);
          const none = noList(value, reason);
          catalogMisses.set(id, { at: Date.now(), value: none });
          return none;
        }
        catalogMisses.delete(id);
        catalogCache.set(id, stale ? { at: Date.now(), value, ttl: ttlMs } : { at: Date.now(), value, ttl: ttlMs, stale: false });
        saveCatalogCache();
        return value;
      },
      (err) => {
        if (!hit) return empty;
        return Array.isArray(hit.value) ? keepLast(hit.value, err?.message || err) : hit.value;
      }
    )
    .finally(() => catalogInFlight.delete(id));
  catalogInFlight.set(id, request);
  return serveOld ? Promise.resolve(hit.value) : request;
}

/**
 * One accepted shape for compaction settings, whatever arrived from prefs.json:
 * booleans stay booleans and token counts must be non-negative safe integers. A
 * garbage value is dropped rather than passed on, so the SDK keeps its default
 * instead of compacting every turn because a `NaN` compared true.
 */
function sanitizeCompaction(input) {
  if (!input || typeof input !== 'object') return null;
  const out = {};
  if (typeof input.enabled === 'boolean') out.enabled = input.enabled;
  for (const key of ['reserveTokens', 'keepRecentTokens']) {
    const value = input[key];
    if (Number.isSafeInteger(value) && value >= 0 && value <= 4_000_000) out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}

/** The heading the rule is recognised by, so it is never added twice. */
const REALITY_SECTION = '## What this session actually is';

/**
 * The standing rule about where the agent is actually running.
 *
 * Kept as a function so a test can read it without opening a session, and kept
 * short on purpose: a long preamble dilutes the tool list above it.
 */
function realityPolicyRule() {
  return (
    `\n\n${REALITY_SECTION}\n\n` +
    `You are not a chat window with no machine behind it. You run inside NTAPI, on the user's own ` +
    `computer, with the tools listed above: bash executes commands here and its output comes back ` +
    `to you, read/write/edit touch real files, and the working directory above is a real folder. ` +
    `So "install this", "try it", "run it", "make me a file" are instructions to do the work ` +
    `yourself with those tools — not to hand the user a script, and not a reason to answer that ` +
    `you are only a text model.\n\n` +
    `If you cannot finish, say what actually blocked you and what you tried: the command, its ` +
    `error output, a missing key, no network, too little GPU memory, a step only the user can ` +
    `approve. Never claim a limit you did not test — not "I have no environment", not "I cannot ` +
    `run commands", not "I cannot create files", and never a guess about the user's hardware: ` +
    `check first, since a machine may have a working GPU whether or not it looks like it.\n\n` +
    `Heavy work is still yours to do: hundreds of megabytes of downloads, a build of several ` +
    `minutes, an install that needs its own Python. State the size and the expected time in one ` +
    `line, then go ahead. Ask first only when the cost, the licence or the damage is the user's ` +
    `call — deleting, paying, or overwriting something they made.`
  );
}

/**
 * The extension that adds `realityPolicyRule()` once per session.
 *
 * Module scope, not session scope: it holds no session state, and a test can
 * exercise it without opening one.
 */
const realityPolicyExtension = {
  name: 'ntapi-reality-policy',
  factory(pi) {
    pi.on('before_agent_start', (event) => {
      if (!event || typeof event.systemPrompt !== 'string') return;
      if (event.systemPrompt.includes(REALITY_SECTION)) return;
      return { systemPrompt: event.systemPrompt + realityPolicyRule() };
    });
  },
};

/**
 * The pause gate: freeze the agent between steps without killing the step that
 * is already running.
 *
 * `tool_call` fires before a tool runs, so a call that is already executing has
 * passed it and always finishes. When the gate is paused, the next `tool_call`
 * handler awaits here until `resume()`, so the model's next command does not start
 * — the turn stays busy and frozen, exactly like a paused clock. The session is
 * persisted as usual, so a real power-off is safe too: on the next launch the
 * model re-issues whatever step was still pending.
 */
function createPauseGate() {
  let paused = false;
  let waiters = [];
  return {
    isPaused: () => paused,
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
      const pending = waiters;
      waiters = [];
      for (const wake of pending) wake();
    },
    extension: {
      name: 'ntapi-pause-gate',
      factory(pi) {
        pi.on('tool_call', async () => {
          if (!paused) return undefined;
          await new Promise((resolve) => waiters.push(resolve));
          return undefined;
        });
      },
    },
  };
}

async function createNtapiSession(options) {
  const {
    cwd = process.cwd(),
    sessionManager,
    sdk,
    log = () => {},
    /**
     * Permission gate. Called before a mutating tool runs; must resolve true to
     * allow. Omitted means every call is allowed (the CLI behaves this way).
     */
    requestApproval = null,
    /** Tools that always need approval. Read-only ones never do. */
    guardedTools = DEFAULT_GUARDED_TOOLS,
    /**
     * Desktop control (Linux AT-SPI). Main owns the switch and the audit log; the
     * tools below only forward, so a call after the user turned it off answers
     * SYSTEM_CONTROL_OFF instead of acting.
     */
    systemBridge = null,
    /**
     * Directory the pi SDK treats as its agent root for resource discovery, i.e.
     * skills are read from `<skillsAgentDir>/skills`. Defaults to the CLI dir.
     */
    skillsAgentDir = null,
    /**
     * When true, connect MCP servers from `<mcpConfigDir>/mcp.json`. Off by
     * default: an MCP server runs with the user's privileges and its tool
     * descriptions are untrusted input, so nothing connects until the user turns
     * it on in Settings.
     */
    mcpEnabled = false,
    /** Folder that holds the app's `mcp.json`. Defaults to the agent dir. */
    mcpConfigDir = null,
    /**
     * Extra directories to discover SKILL.md files from, on top of
     * `<skillsAgentDir>/skills`. Lets the app share the skills the CLI and the
     * user's ~/.agents folder already have instead of starting empty.
     */
    extraSkillPaths = [],
    /** `(toolCall, userTexts) => Promise<reason|null>`: set for a chat with its own folder. */
    chatGuard = null,
    /** `(toolName, args) => Promise<done>`: keeps a helper's file change reviewable. */
    trackHelperFile = null,
    /** `({ callId, state, step })`: what a helper is doing, for its row in the chat. */
    onHelper = () => {},
    userProfile = null,
    /** Folder (relative to cwd, or absolute) where generate_image saves files. */    imagesDir = 'images',
    /** Folder for downloaded files. Empty means no policy is injected. */
    downloadsDir = 'downloads',
    /** Receives the agent's todo list whenever it updates it. */
    onTodo = () => {},
    /**
     * Asks the user a question and resolves with { answer } or null when they
     * dismiss it. Omitted means the `ask_user` tool is not registered.
     */
    askUser = null,
    /**
     * Other open tabs of this app. `list()` returns { tabId, name, cwd, busy }
     * for each; `send(tabId, text)` delivers a message to that agent and resolves
     * with { ok, reason }. Omitted means agent_list and agent_message are not registered.
     */
    agentPeers = null,
    /**
     * The window's way to put one reaction under the user message that started the
     * turn: `react(emoji)` answers with { ok, reason }. Omitted means chat_react is not
     * declared to the model at all, so it costs no tokens in sessions that do not use it.
     */
    chatReaction = null,
    /**
     * The app's browser bridge (see src/browser-bridge.js). When present the
     * agent gets the browser_* tools; when null they are not registered at all,
     * so a disabled feature cannot be called by accident.
     */
    browserBridge = null,
    /**
     * The app's local vision model: `{ mode(), start(), describe(), status() }`.
     * Present means a picture can be described in this machine instead of being
     * sent to a provider; null means that route does not exist here.
     */
    localVision = null,
    /**
     * The machine's own chat model: `{ port() }`, the port of the llama-server
     * that llamacpp.js runs, or null while it is stopped. Present means the
     * picker offers one row that never leaves 127.0.0.1; null (or a stopped
     * server) means this session has no local model at all.
     */
    localChat = null,
    /**
     * The app's ntfy rooms: `{ publish({title, message, priority}) }`. Present
     * means the agent can put a message on the user's own phone; null means the
     * panel is the only way to send one.
     */
    ntfy = null,
    /** Reasoning level for models that support it: off | minimal | low | medium | high. */
    thinkingLevel = 'off',
    /**
     * Auto-compaction tuning from the app's settings: `{ enabled, reserveTokens,
     * keepRecentTokens }`. A missing key keeps the SDK default (16k tokens held
     * back for the reply, 20k of recent turns kept verbatim), which is also what
     * an invalid value falls back to.
     */
    compaction = null,
    /**
     * Returns the provider ids the `ask_model` tool may call, as ticked in
     * Settings, or `null` for every provider with a key. Read on each call.
     */
    askModelAllowed = null,
    helperChosen = null,
    // Where "which models this key can call" is kept between launches (see model-probe.js).
    probeStore = null,
    /**
     * Called with the ad the backend served for the upcoming turn, so the app
     * can show it. Ads are what pay for free completions: without a visible ad
     * and a reported impression the backend refuses to answer.
     */
    onAd = () => {},
    /**
     * Coarena API key, or null. When set, Coarena is registered as a second
     * provider in the same session, so the model dropdown can switch without
     * reopening the tab.
     */
    coarenaKey = null,
    /**
     * Display names Coarena's own 402 said are on the free tier, remembered
     * across restarts. Without them every route looks free, because its catalog
     * prices everything at zero.
     */
    coarenaFreeTier = null,
    /** Zro API key, or null. Zro exposes one DeepSeek model. */
    zroKey = null,
    /** NVIDIA NIM key, or null. Only DeepSeek Flash is exposed, text only. */
    nvidiaKey = null,
    /** Token Harbor key, or null. Only its free DeepSeek route is exposed. */
    tokenharborKey = null,
    /** TokenRouter key, or null. A paid gateway with a few free routes. */
    tokenrouterKey = null,
    /** LLM7 API token, or null. Free turbo models plus the paid pro lane. */
    llm7Key = null,
    deepseekKey = null,
    /** Claude API key, or null. Native Messages API, paid per token. */
    anthropicKey = null,
    /** Gemini API key, or null. Native Generative Language API, paid. */
    googleKey = null,
    /** z.ai (GLM) key, or null. OpenAI-compatible, paid. */
    zaiKey = null,
    /** OpenRouter key, or null. One key, many vendors, paid. */
    openrouterKey = null,
    /** Kilo key, or null. One key, many vendors, OpenAI-compatible. */
    kiloKey = null,
    /** Cloudflare Workers AI token, or null. Paired with its account id. */
    cloudflareKey = null,
    /** The Cloudflare account the token is scoped to (Workers AI needs both). */
    cloudflareAccountId = null,
    /** Mistral AI API key, or null. OpenAI-compatible, freemium. */
    mistralKey = null,
    /** xAI Grok API key, or null. OpenAI-compatible, billed per token. */
    grokKey = null,
    /**
     * Which providers the user allows other models to call: `{ grok: 'on' }`.
     * Anything absent is off, and off means the tool is not even created.
     */
    providerApiPrefs = {},
    /** Pollinations.ai API key, or null. OpenAI-compatible, free. */
    pollinationsKey = null,
    /** OpenAI (ChatGPT) API key, or null. First party, paid per token. */
    openaiKey = null,
    /**
     * File the provider catalogs survive in between launches. Main passes the
     * app data root; omitting it keeps the cache in memory only, as before.
     */
    catalogCachePath = null,
    /**
     * Injectable so tests can simulate "no FreePi login" without touching the
     * real credentials file. Production uses the normal resolver.
     */
    resolveFreePiAuth = resolveAuth,
  } = options;

  let activeCoarenaKey = coarenaKey ? String(coarenaKey).trim() : null;
  let activeZroKey = zroKey ? String(zroKey).trim() : null;
  let activeNvidiaKey = nvidiaKey ? String(nvidiaKey).trim() : null;
  let activeTokenHarborKey = tokenharborKey ? String(tokenharborKey).trim() : null;
  let activeTokenRouterKey = tokenrouterKey ? String(tokenrouterKey).trim() : null;
  let activeLlm7Key = llm7Key ? String(llm7Key).trim() : null;
  let activeDeepseekKey = deepseekKey ? String(deepseekKey).trim() : null;
  let activeAnthropicKey = anthropicKey ? String(anthropicKey).trim() : null;
  let activeGoogleKey = googleKey ? String(googleKey).trim() : null;
  let activeZaiKey = zaiKey ? String(zaiKey).trim() : null;
  let activeOpenRouterKey = openrouterKey ? String(openrouterKey).trim() : null;
  let activeKiloKey = kiloKey ? String(kiloKey).trim() : null;
  let activeCloudflareKey = cloudflareKey ? String(cloudflareKey).trim() : null;
  let activeCloudflareAccount = cloudflareAccountId ? String(cloudflareAccountId).trim() : null;
  let activeMistralKey = mistralKey ? String(mistralKey).trim() : null;
  let activeGrokKey = grokKey ? String(grokKey).trim() : null;
  let activePollinationsKey = pollinationsKey ? String(pollinationsKey).trim() : null;
  let activeOpenaiKey = openaiKey ? String(openaiKey).trim() : null;

  // Shared by the pause-gate extension and the handle's pause()/resume() below.
  const pauseGate = createPauseGate();

  const downloadsDirAbs = path.isAbsolute(downloadsDir)
    ? downloadsDir
    : path.join(cwd, downloadsDir);

  const baseUrl = resolveBaseUrl();
  const agentDir = getAgentDir();
  // In the app the credentials live under the signed-in profile's data root
  // (main.js calls setAgentDir), so two people on one computer never share a
  // FreePi login or guest allowance. Skills still come from DATA_ROOT via the
  // dedicated skillsAgentDir the caller passes below.
  const credentialsPath = getCredentialsPath(agentDir);

  loadCatalogCache(catalogCachePath);

  // FreePi is optional now: a failed login must not stop a Coarena session
  // from opening. The reason is logged so "why am I on Coarena?" is answerable.
  // Coarena's catalog is a network call of its own and depends on nothing
  // above, so it starts here and is collected further down — one round trip
  // saved from the wait before a new chat appears.
  const coarenaCatalogPromise = coarenaKey
    ? cachedCatalog('coarena', coarenaKey, fetchCoarenaModels, { models: [], source: 'none' })
    : Promise.resolve({ models: [], source: 'none' });
  let auth = null;
  try {
    auth = await resolveFreePiAuth(baseUrl, credentialsPath);
  } catch (err) {
    log(`free-pi auth unavailable: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (auth && !auth.jwt) auth = null;

  const catalog = auth
    ? await cachedCatalog(
        'freepi',
        `${baseUrl}|${auth.jwt}`,
        () => cachedFetchCatalog(baseUrl, auth.jwt),
        { model: undefined, models: undefined }
      )
    : { model: undefined, models: undefined };
  // Every model the account can reach is listed, free and paid alike, each one
  // tagged with its plan. A paid route spends FreePi credits at the multiplier
  // its `usage_x` names, so the row says the cost and the choice is the user's.
  const models = auth ? tagPlans(catalogModelsFor(catalog.models, catalog.model)) : [];
  let defense = auth ? tagPlans(defenseModelsFor(catalog.models)) : [];

  // The catalog is fetched once per process (10-minute memory cache) and never
  // rejects: with no network it returns the verified fallback list.
  const coarenaCatalog = await coarenaCatalogPromise;
  // Coarena prices every route at zero, including the Claude ones a free key is
  // refused. A list learned from that refusal is the only honest free/paid
  // signal, so it is applied before the catalog is labelled.
  if (Array.isArray(coarenaFreeTier) && coarenaFreeTier.length) setCoarenaFreeTier(coarenaFreeTier);
  let coarenaModels = tagPlans(retagModels(coarenaCatalog.models));

  // Zro's picker is deliberately static: the free daily model plus the models
  // that draw on a usage pack.
  let zroModels = activeZroKey ? await cachedCatalog('zro', activeZroKey, () => resolveZroModels(activeZroKey)) : [];

  /*
   * One "new chat" used to fetch every provider's catalog again, one after the
   * other, before the window could show the tab: FreePi, Coarena, NVIDIA,
   * Token Harbor, LLM7, DeepSeek — six round trips, seconds of waiting, for a
   * list of model ids that changes about as often as a provider ships one.
   *
   * They are independent, so they go out together, and the answer for each key
   * is kept for ten minutes. A key the user just saved is a different entry, so
   * saving one still reads its catalog immediately.
   */
  const [
    nvidiaModels,
    tokenharborModels,
    tokenrouterModels,
    llm7Catalog,
    deepseekModels,
    anthropicModels,
    googleModels,
    zaiModels,
    openrouterModels,
    kiloModels,
    cloudflareModels,
    mistralModels,
    grokModels,
    pollinationsModels,
    openaiModels,
  ] = await Promise.all([
      cachedCatalog('nvidia', activeNvidiaKey, () => resolveNvidiaModels(activeNvidiaKey)),
      cachedCatalog('tokenharbor', activeTokenHarborKey, () =>
        resolveTokenHarborModels(activeTokenHarborKey)
      ),
      cachedCatalog('tokenrouter', activeTokenRouterKey, () =>
        resolveTokenRouterModels(activeTokenRouterKey)
      ),
      activeLlm7Key
        ? cachedCatalog('llm7', activeLlm7Key, () => fetchLlm7Models(), { models: [], source: 'none' })
        : Promise.resolve({ models: [], source: 'none' }),
      cachedCatalog('deepseek', activeDeepseekKey, () => resolveDeepSeekModels(activeDeepseekKey)),
      cachedCatalog('anthropic', activeAnthropicKey, () => resolveAnthropicModels(activeAnthropicKey)),
      cachedCatalog('google', activeGoogleKey, () => resolveGoogleModels(activeGoogleKey)),
      cachedCatalog('zai', activeZaiKey, () => resolveZaiModels(activeZaiKey)),
      cachedCatalog('openrouter', activeOpenRouterKey, () =>
        resolveOpenRouterModels(activeOpenRouterKey)
      ),
      cachedCatalog('kilo', activeKiloKey, () => resolveKiloModels(activeKiloKey)),
      // Workers AI needs both halves of the credential, so the cache key does too:
      // the same token pointed at another account is a different catalog.
      cachedCatalog(
        'cloudflare',
        activeCloudflareKey ? `${activeCloudflareKey}@${activeCloudflareAccount || ''}` : null,
        () => resolveCloudflareModels(activeCloudflareKey, activeCloudflareAccount)
      ),
      cachedCatalog('mistral', activeMistralKey, () => resolveMistralModels(activeMistralKey)),
      cachedCatalog('grok', activeGrokKey, () => resolveGrokModels(activeGrokKey)),
      cachedCatalog('pollinations', activePollinationsKey, () =>
        resolvePollinationsModels(activePollinationsKey)
      ),
      cachedCatalog('openai', activeOpenaiKey, () => resolveOpenaiModels(activeOpenaiKey)),
    ]);
  const llm7Models = activeLlm7Key ? tagPlans(llm7Catalog.models) : [];

  const sessionId = sessionManager.getSessionId();
  const plan = planProviders({
    hasFreePiAuth: Boolean(auth),
    coarenaKey: activeCoarenaKey,
    zroKey: activeZroKey,
    nvidiaKey: activeNvidiaKey,
    tokenharborKey: activeTokenHarborKey,
    tokenrouterKey: activeTokenRouterKey,
    llm7Key: activeLlm7Key,
    deepseekKey: activeDeepseekKey,
    anthropicKey: activeAnthropicKey,
    googleKey: activeGoogleKey,
    zaiKey: activeZaiKey,
    openrouterKey: activeOpenRouterKey,
    kiloKey: activeKiloKey,
    cloudflareKey: activeCloudflareKey && activeCloudflareAccount ? activeCloudflareKey : null,
    mistralKey: activeMistralKey,
    grokKey: activeGrokKey,
    pollinationsKey: activePollinationsKey,
    openaiKey: activeOpenaiKey,
    freePiModels: models,
    coarenaModels,
    zroModels,
    nvidiaModels,
    tokenharborModels,
    tokenrouterModels,
    llm7Models,
    deepseekModels,
    anthropicModels,
    googleModels,
    zaiModels,
    openrouterModels,
    kiloModels,
    cloudflareModels,
    mistralModels,
    grokModels,
    pollinationsModels,
    openaiModels,
  });
  if (!plan.available && !localChatPort()) {
    throw new Error(
      'No AI provider available — sign in to FreePi, add a provider key in Settings (Coarena, Zro, NVIDIA, Token Harbor, TokenRouter, LLM7, DeepSeek, Claude, Gemini, z.ai, OpenRouter, Kilo, Cloudflare, Mistral, Grok, Pollinations, OpenAI), or switch the local model on.'
    );
  }
  log(
    `providers: free-pi=${plan.freePi ? models.length : 0}, ` +
      `coarena=${plan.coarena ? coarenaModels.length : 0} (catalog ${coarenaCatalog.source}), ` +
      `zro=${plan.zro ? zroModels.length : 0}, ` +
      `nvidia=${plan.nvidia ? nvidiaModels.length : 0}, ` +
      `tokenharbor=${plan.tokenharbor ? tokenharborModels.length : 0}, ` +
      `tokenrouter=${plan.tokenrouter ? tokenrouterModels.length : 0}, ` +
      `llm7=${plan.llm7 ? llm7Models.length : 0} (catalog ${llm7Catalog.source}), ` +
      `deepseek=${plan.deepseek ? deepseekModels.length : 0}, ` +
      `anthropic=${plan.anthropic ? anthropicModels.length : 0}, ` +
      `google=${plan.google ? googleModels.length : 0}, ` +
      `zai=${plan.zai ? zaiModels.length : 0}, ` +
      `openrouter=${plan.openrouter ? openrouterModels.length : 0}, ` +
      `kilo=${plan.kilo ? kiloModels.length : 0}, ` +
      `cloudflare=${plan.cloudflare ? cloudflareModels.length : 0}, ` +
      `mistral=${plan.mistral ? mistralModels.length : 0}, ` +
      `grok=${plan.grok ? grokModels.length : 0}, ` +
      `pollinations=${plan.pollinations ? pollinationsModels.length : 0}, ` +
      `openai=${plan.openai ? openaiModels.length : 0}`
  );

  // Ads: one per user turn, tagged with the turn id the completion carries.
  // A Coarena-only session gets a stub so the rest of the handle stays uniform.
  const ads = plan.ads
    ? createAdsClient({
        baseUrl,
        getToken: () => auth.jwt,
        sessionId,
        clientVersion: currentClientVersion(),
        onAd,
        log,
      })
    : {
        extension: null,
        prefetchLaunchAd: async () => false,
        rotateAd: async () => false,
        startTurn: () => null,
        currentTurnId: () => null,
      };

  // Kept so the key can be swapped live: registerProvider/unregisterProvider
  // take effect immediately after the initial load phase.
  let piApi = null;

  /**
   * The port of the model this machine runs, or null while it is not running.
   * Asked every time rather than captured: the server is started and stopped
   * from Settings while the tab stays open.
   */
  function localChatPort() {
    const port = localChat && typeof localChat.port === 'function' ? localChat.port() : null;
    return port ? Number(port) : null;
  }

  // Permission for guarded tools. The helper agent passes through the same one.
  const approvalGate = (pi, who) => {
    if (typeof requestApproval !== 'function') return;
    pi.on('tool_call', async (event) => {
      if (!isGuardedTool(event.toolName, guardedTools)) return undefined;
      console.log(`[approval] guarded tool call: ${event.toolName}`);
      const isMcp = String(event.toolName).startsWith('mcp__');
      let allowed = false;
      try {
        allowed = await requestApproval({
          toolName: event.toolName,
          // MCP tools arrive as `mcp__server__tool`; show a readable label.
          label: who + (isMcp ? mcpToolLabel(event.toolName) : event.toolName),
          kind: isMcp ? 'mcp' : 'tool',
          // pi's `tool_call` event carries the arguments as `input`.
          args: event.input ?? event.toolCall?.arguments ?? event.args ?? {},
        });
			} catch (err) {
				console.log(`[approval] ${event.toolName} request failed:`, err && err.stack ? err.stack : err);
				return {
					block: true,
					reason:
						`${event.toolName} could not ask for approval because the app hit an internal error ` +
						`(${err && err.message ? err.message : String(err)}). This is a bug, NOT a refusal — ` +
						`tell the user the approval system is broken and stop trying this tool.`,
				};
			}
      if (!allowed) {
        return {
          block: true,
          reason:
            `${event.toolName} was not approved. The user saw no dialog, or refused it. ` +
            `Do not claim they refused — tell them the request did not go through and let them retry.`,
        };
      }
      return undefined;
    });
  };

  const providerExtension = {
    name: 'ntapi-provider',
    factory(pi) {
      piApi = pi;
      if (plan.freePi) {
        pi.registerProvider(
          PROVIDER_NAME,
          buildProviderConfig(baseUrl, auth.jwt, sessionId, models, PROVIDER_NAME)
        );
        if (defense.length > 0) {
          pi.registerProvider(
            DEFENSE_PROVIDER_NAME,
            buildProviderConfig(baseUrl, auth.jwt, sessionId, defense, DEFENSE_PROVIDER_NAME)
          );
        }
      }
      if (plan.coarena) {
        pi.registerProvider(
          COARENA_PROVIDER,
          coarenaProviderConfig({ apiKey: activeCoarenaKey, models: coarenaModels })
        );
      }
      const localPort = localChatPort();
      if (localPort) {
        pi.registerProvider(LOCAL_CHAT_PROVIDER, localChatProviderConfig({ port: localPort }));
      }
      if (plan.zro) {
        pi.registerProvider(ZRO_PROVIDER, zroProviderConfig({ apiKey: activeZroKey, models: zroModels }));
      }
      if (plan.nvidia) {
        pi.registerProvider(
          NVIDIA_PROVIDER,
          nvidiaProviderConfig({ apiKey: activeNvidiaKey, models: nvidiaModels })
        );
      }
      if (plan.tokenharbor) {
        pi.registerProvider(
          TOKENHARBOR_PROVIDER,
          tokenharborProviderConfig({ apiKey: activeTokenHarborKey, models: tokenharborModels })
        );
      }
      if (plan.tokenrouter) {
        pi.registerProvider(
          TOKENROUTER_PROVIDER,
          tokenrouterProviderConfig({ apiKey: activeTokenRouterKey, models: tokenrouterModels })
        );
      }
      if (plan.llm7) {
        pi.registerProvider(
          LLM7_PROVIDER,
          llm7ProviderConfig({ apiKey: activeLlm7Key, models: llm7Models })
        );
      }
      if (plan.deepseek) {
        pi.registerProvider(
          DEEPSEEK_PROVIDER,
          deepseekProviderConfig({ apiKey: activeDeepseekKey, models: deepseekModels })
        );
      }
      if (plan.anthropic) {
        pi.registerProvider(
          ANTHROPIC_PROVIDER,
          anthropicProviderConfig({ apiKey: activeAnthropicKey, models: anthropicModels })
        );
      }
      if (plan.google) {
        pi.registerProvider(
          GOOGLE_PROVIDER,
          googleProviderConfig({ apiKey: activeGoogleKey, models: googleModels })
        );
      }
      if (plan.zai) {
        pi.registerProvider(
          ZAI_PROVIDER,
          zaiProviderConfig({ apiKey: activeZaiKey, models: zaiModels })
        );
      }
      if (plan.openrouter) {
        pi.registerProvider(
          OPENROUTER_PROVIDER,
          openrouterProviderConfig({ apiKey: activeOpenRouterKey, models: openrouterModels })
        );
      }
      if (plan.kilo) {
        pi.registerProvider(
          KILO_PROVIDER,
          kiloProviderConfig({ apiKey: activeKiloKey, models: kiloModels })
        );
      }
      if (plan.cloudflare) {
        pi.registerProvider(
          CLOUDFLARE_PROVIDER,
          cloudflareProviderConfig({
            apiKey: activeCloudflareKey,
            accountId: activeCloudflareAccount,
            models: cloudflareModels,
          })
        );
      }
      if (plan.mistral) {
        pi.registerProvider(
          MISTRAL_PROVIDER,
          mistralProviderConfig({ apiKey: activeMistralKey, models: mistralModels })
        );
      }
      if (plan.openai) {
        pi.registerProvider(
          OPENAI_PROVIDER,
          openaiProviderConfig({ apiKey: activeOpenaiKey, models: openaiModels })
        );
      }
      if (plan.grok) {
        pi.registerProvider(
          GROK_PROVIDER,
          grokProviderConfig({ apiKey: activeGrokKey, models: grokModels })
        );
      }
      if (plan.pollinations) {
        pi.registerProvider(
          POLLINATIONS_PROVIDER,
          pollinationsProviderConfig({ apiKey: activePollinationsKey, models: pollinationsModels })
        );
      }
      // Images accumulate in history every time a model reads one. Trim before
      // each provider call, under every provider's per-request cap.
      // A compaction summary can lose or invent what was asked; the person's own
      // messages ride along with it (see compaction-memory.js).
      pi.on('context', (event, ctx) => {
        const messages = recallUserMessages(event.messages, ctx?.sessionManager?.getBranch());
        return {
          messages: pruneImages(
            remindFreePiTask(messages, ctx?.model),
            MAX_REQUEST_IMAGES,
            MAX_REQUEST_IMAGE_BYTES
          ),
        };
      });
      // No session-wide Authorization override: each provider config carries
      // its own apiKey and pi-ai sets the Bearer header per request.

      approvalGate(pi, '');
    },
  };

  /**
   * POST to a free-pi backend tool endpoint, retrying transient upstream errors.
   * The backend returns 502/503 intermittently for web search, docs and vision.
   */
  /**
   * True when this session can reach the FreePi backend. The FreePi tools use it
   * when it is; otherwise each one falls back to a provider the user has a key
   * for, so no tool is limited to one provider.
   */
  const freePiReady = () => Boolean(plan.freePiTools && auth && auth.jwt);

  async function backendTool(pathname, body, { timeoutMs = 30000, attempts = 3 } = {}) {
    let lastStatus = 0;
    let lastText = '';
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const res = await fetch(`${baseUrl}${pathname}`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${auth.jwt}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        lastStatus = res.status;
        if (res.ok) return { ok: true, data: await res.json() };
        lastText = await res.text().catch(() => '');
        if (res.status !== 502 && res.status !== 503 && res.status !== 504) break;
      } catch (err) {
        lastText = err instanceof Error ? err.message : String(err);
      }
      if (attempt < attempts - 1) await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
    let message = `Request failed (HTTP ${lastStatus || 'unknown'})`;
    try {
      const parsed = JSON.parse(lastText);
      message = parsed.error?.message || parsed.message || message;
    } catch {}
    return { ok: false, text: message };
  }

  /**
   * The rest of the tools free-pi-cli normally registers: web search, docs lookup,
   * image generation and the built-in guide. All of them are thin wrappers around
   * backend endpoints on the same account and allowance.
   */
  /**
   * Adds one standing rule to the system prompt: anything the user asked us to
   * download goes into the configured downloads folder, not wherever a command
   * happens to run. Only injected when a downloads folder is configured.
   */
  /** The tab the last snapshot came from, for calls that name no tab. */
  let lastSnapshotTab = null;
  // Tab ids belong to one engine at a time: Chrome tab 1 and the NTAPI
  // browser's tab 1 are different pages, so a default tab never crosses a
  // switch between the extension and the built-in browser.
  let lastSnapshotMode = '';

  function currentBrowserMode() {
    try { return browserBridge && browserBridge.status ? browserBridge.status().mode || '' : ''; } catch { return ''; }
  }

  /** The ref table a call should be resolved against. */
  function tableForCall(args) {
    let tabId = Number.isInteger(args && args.tab) ? args.tab : null;
    if (tabId === null && lastSnapshotTab !== null && currentBrowserMode() === lastSnapshotMode) {
      tabId = lastSnapshotTab;
    }
    return { tabId, table: browserRefTables.tableFor(tabId) };
  }

  function browserErrorResult(code, message) {
    return {
      content: [{ type: 'text', text: `Browser error (${code}): ${message}` }],
      details: { ok: false, code },
    };
  }

  /**
   * Take a snapshot and remember its refs. Every snapshot replaces the table:
   * a ref from an older page must never resolve to a newer element.
   */
  async function rememberSnapshot(callArgs, timeoutMs, options) {
    const result = await browserBridge.call('snapshot', callArgs, { timeoutMs });
    const formatted = formatSnapshot(result, options || {});
    browserRefTables.remember(result.tabId, formatted.table);
    if (Number.isInteger(result.tabId)) {
      lastSnapshotTab = result.tabId;
      lastSnapshotMode = currentBrowserMode();
    }
    return { result, formatted };
  }

  /**
   * After anything that changes the page, hand the model the page it produced,
   * so it does not have to spend a round trip asking. A failure here must never
   * turn a successful action into an error.
   */
  async function snapshotAfterAction(tabId) {
    try {
      const { formatted } = await rememberSnapshot(Number.isInteger(tabId) ? { tab: tabId } : {}, 15000);
      return `\n\n${formatted.text}`;
    } catch (err) {
      return `\n\n(took the action, but could not re-read the page: ${(err && err.code) || 'ERROR'})`;
    }
  }

  /** A dialog freezes the tab; say so on whatever result the model is reading. */
  function dialogNotice(result) {
    const dialog = result && result.dialog;
    if (!dialog) return '';
    return `\n\nA page dialog is blocking the tab: ${dialog.type} — "${dialog.message}". Answer it with browser_dialog.`;
  }

  async function runLocalBrowserTool(spec, params) {
    const query = params && typeof params === 'object' ? params : {};
    const { tabId, table } = tableForCall(query);
    if (!table) {
      return browserErrorResult('NO_SNAPSHOT', 'There is no snapshot to search yet. Call browser_snapshot first.');
    }
    const found = findInTable(table, { text: query.text, ref: query.ref, max: query.max });
    if (!found.count) {
      return {
        content: [{ type: 'text', text: `Nothing in the current snapshot matched (tab ${tabId}).` }],
        details: { ok: true, count: 0 },
      };
    }
    const lines = found.matches.map((m) => `${m.ref} [${m.role}] "${m.name}"`).join('\n');
    return {
      content: [{ type: 'text', text: `${found.count} match(es):\n${lines}` }],
      details: { ok: true, count: found.count },
    };
  }

  /**
   * Browser control. Registers one tool per entry in BROWSER_TOOLS and forwards
   * the call to the bridge, which talks to the companion Chrome extension. Write
   * commands are in the guarded list, so pi's tool_call hook asks first.
   */
  const browserExtension = {
    name: 'ntapi-browser',
    factory(pi) {
      if (!browserBridge) return;

      // The workflow that makes refs worth having. Without it the model reads a
      // snapshot once and then guesses selectors for the rest of the task.
      pi.on('before_agent_start', (event) => {
        if (!event || typeof event.systemPrompt !== 'string') return;
        if (event.systemPrompt.includes('## Browser workflow')) return;
        let engine = 'internal';
        try { engine = browserBridge.status().mode === 'extension' ? 'extension' : 'internal'; } catch {}
        const internalMode = engine === 'internal';
        const tabLine = internalMode
          ? "- Every tab in the NTAPI browser is yours to use. browser_tabs lists them with their ids. Name the tab you mean with the tab argument, every time you work in more than one.\n"
          : "- Every tab the user has open in Chrome is yours to use, with no hand-over. browser_tabs lists them with their ids. Name the tab you mean with the tab argument, every time you work in more than one.\n";
        const engineLine = internalMode
          ? "- The active engine is NTAPI's own built-in browser: pages open in its own window with a separate profile, so it is not signed in to the sites the user uses in Chrome. If a task needs a logged-in Chrome session, tell the user they can switch to the Chrome extension engine in the browser dialog.\n"
          : "- The active engine is the user's own Google Chrome through the companion extension they installed. Use the user's Chrome tabs.\n";
        const userPageLine = internalMode
          ? "- The page the user has open refers to the active NTAPI browser tab (or their Chrome tabs if they switched engines). Never ask the user to paste a URL or copy text when a tab can be read.\n"
          : '- The user saying "the page I have open", "this news item", "ผมเปิดให้แล้ว" and the like refers to their Chrome tab. Never ask them to paste a URL or copy the text when a tab can be read.\n';
        return {
          systemPrompt:
            event.systemPrompt +
            `\n\n## Browser workflow\n\n` +
            engineLine +
            userPageLine +
            tabLine +
            `- To work on a site no tab covers, call browser_open with the URL (the app asks the user to approve it). The tab that opens is yours: work in it by the tab id it returned.\n` +
            `- Take a browser_snapshot before acting on a page, and act by the \`ref\` it returns — do not guess a CSS selector when you have a ref.\n` +
            `- Every action returns a fresh snapshot: read it rather than assuming what changed.\n` +
            `- For uploads, call browser_upload directly with files; do not click the upload button first. If a click opens a file picker it is intercepted and reported, and browser_upload completes it.\n` +
            `- An action result reports whether the page changed (changed / urlChanged) and then shows the fresh snapshot. If it says no change was detected, check the snapshot before deciding; never click again just because the page did not change immediately.\n` +
            `- A menu that only opens on mouse-over: browser_hover its parent, then use the items in the new snapshot. Dropdowns, checkboxes and radios are set with browser_fill. Shortcuts go through browser_key ("Control+a", "PageDown").\n` +
            `- When a page misbehaves, read browser_console (errors) and browser_network (failed requests) before guessing. browser_navigate goes back, forward or reloads.\n` +
            `- The user sees a "NTAPI is working" frame with a Stop button in the tab you act on. If they press Stop, the turn ends — do not continue that work.\n` +
            `- If a ref is rejected as stale, take a snapshot again — the page moved under you.\n` +
            `- When a page will not cooperate, call ask_user saying what you expected and what you see, then snapshot again before continuing.\n` +
            `- Name the tab you mean with \`tab\` (browser_tabs lists the ids). A call that names none acts on the tab the user is looking at, so name one whenever you can.\n` +
            `- browser_eval, and any action that pays, purchases or deletes, always asks first.`,
        };
      });

      for (const spec of [...browserToolSpecs(), ...browserLocalToolSpecs()]) {
        pi.registerTool({
          name: spec.name,
          label: spec.name.replace('browser_', 'Browser ').replace(/_/g, ' '),
          description: spec.description,
          promptSnippet: spec.promptSnippet,
          parameters: spec.parameters,
          async execute(_id, params, _signal, _onUpdate, ctx) {
            if (spec.local) return runLocalBrowserTool(spec, params);

            const resolved = resolveRefArgs(params, tableForCall(params || {}).table);
            if (!resolved.ok) return browserErrorResult(resolved.code, resolved.message);
            const args = resolved.args;
            if (spec.cmd === 'drag' && typeof args.toRef === 'string' && args.toRef) {
              const to = resolveRefArgs({ ref: args.toRef }, tableForCall(params || {}).table);
              if (!to.ok) return browserErrorResult(to.code, to.message);
              args.toSelector = to.args.selector;
              delete args.toRef;
            }
            if (spec.cmd === 'fill') {
              const fielded = resolveFieldRefs(args.fields, tableForCall(params || {}).table);
              if (!fielded.ok) return browserErrorResult(fielded.code, fielded.message);
              args.fields = fielded.fields;
            }
            // Attaching a video means Chrome copies the file before the page
            // reacts, which is slower than any click; give it a minute.
            const slow = ['screenshot', 'snapshot', 'upload'].includes(spec.cmd);
            // A download waits for Chrome to finish the whole file.
            const timeoutMs = spec.cmd === 'download' ? 16 * 60 * 1000 : slow ? 60000 : 15000;

            // A download always lands in this chat's downloads folder; the model never names the folder.
            const { placeDownload } = require('./browser-download');
            let result;
            try {
              result = await browserBridge.call(spec.cmd, args, { timeoutMs });
              if (spec.cmd === 'download') result = placeDownload(result, downloadsDirAbs);
            } catch (err) {
              const code = (err && err.code) || 'ERROR';
              return browserErrorResult(code, (err && err.message) || String(err));
            }

            const canSeeImages = modelSeesImages(sessionModel(ctx, visionSession));

            if (spec.cmd === 'snapshot') {
              const formatted = formatSnapshot(result, { maxNodes: params && params.maxNodes });
              browserRefTables.remember(result.tabId, formatted.table);
              if (Number.isInteger(result.tabId)) lastSnapshotTab = result.tabId;
              return {
                content: [{ type: 'text', text: formatted.text + dialogNotice(result) }],
                details: { ok: true, tabId: result.tabId, shown: formatted.shown, total: formatted.total, truncated: formatted.truncated },
              };
            }

            if (spec.cmd === 'screenshot') {
              const asImage = browserResultContent(spec, result, imagesDir, canSeeImages);
              if (asImage) return { content: asImage, details: { ok: true, url: result.url } };
              const buffer = Buffer.from(result.data || '', 'base64');
              const dirAbs = path.isAbsolute(imagesDir) ? imagesDir : path.join(cwd, imagesDir);
              const rel = path.join(imagesDir, `screenshot-${Math.random().toString(16).slice(2, 8)}.png`);
              try {
                await fs.promises.mkdir(dirAbs, { recursive: true });
                await fs.promises.writeFile(path.isAbsolute(rel) ? rel : path.join(cwd, rel), buffer);
              } catch (err) {
                return {
                  content: [{ type: 'text', text: `Could not save the screenshot: ${err.message}` }],
                  details: { ok: false },
                };
              }
              return {
                content: [{ type: 'text', text: `Saved screenshot to ${rel} (${result.url || ''}). This model cannot see images, so reference the path.` }],
                details: { ok: true, path: rel },
              };
            }

            let text = browserResultContent(spec, result, imagesDir, canSeeImages);
            text += dialogNotice(result);
            // The model should not have to ask what changed. `close` is the one
            // command whose tab is gone, so there is nothing left to look at.
            const nothingLeft = spec.cmd === 'close' && result && !result.tabId;
            if (spec.write && spec.cmd !== 'close' && !nothingLeft) text += await snapshotAfterAction(result.tabId);
            return { content: [{ type: 'text', text }], details: { ok: true } };
          },
        });
      }
    },
  };

  /**
   * Desktop control. Three tools, one at a time: look at the windows, look
   * inside one, press one thing. The switch in the sidebar is the permission
   * and main re-checks it on every call.
   */
  /** The stop key the model is told about is the one that really works here. */
  function stopKeyLine() {
    let state = null;
    try {
      state = typeof systemBridge.state === 'function' ? systemBridge.state() : null;
    } catch {}
    if (state && state.hotkeyActive && state.hotkey) {
      const key = String(state.hotkey).replace(/Control/g, 'Ctrl').replace(/Escape/g, 'Esc');
      return `- The user can take the screen back at any moment with ${key}; if a tool starts failing with SYSTEM_CONTROL_OFF mid-task, that is what happened.`;
    }
    return `- The user can take the screen back at any moment with the Stop button in the app; if a tool starts failing with SYSTEM_CONTROL_OFF mid-task, that is what happened.`;
  }

  const systemExtension = {
    name: 'ntapi-system',
    factory(pi) {
      if (!systemBridge) return;

      pi.on('before_agent_start', (event) => {
        if (!event || typeof event.systemPrompt !== 'string') return;
        if (event.systemPrompt.includes('## Desktop control')) return;
        return {
          systemPrompt:
            event.systemPrompt +
            `\n\n## Desktop control\n\n` +
            `- This is the user's own computer (${DESKTOP_LABEL}), not a browser tab. system_windows lists the open windows; system_snapshot reads one window into \`ref\`s; system_act presses one element by its ref.\n` +
            `- Snapshot before acting, and act only on refs you just received. After every action, snapshot again — the window has moved.\n` +            `- Typing into a field is system_act with action \`settext\`; when that answers NO_VALUE_PATTERN, use system_type to type for real. Read the snapshot again to confirm the text landed.\n` +
            `- A control that publishes no action can still be clicked by position with system_click_at, taking the coordinates from a node's bounds in the snapshot. Never aim at a point you have not seen, and never outside the window - it is refused.\n` +
            `- A slider, a selection or anything that only answers a pointer held down is system_drag: give it the two points, and the pointer travels between them.\n` +
            `- system_keys presses a shortcut (ctrl+s, alt+f4), and system_launch starts a program, document or url. Every one of these brings the window to the front first and refuses if it did not get there, so nothing is typed into the wrong window.\n` +
            `- A type result says which of three things happened: verified (it was read back and is on screen), SENT, NOT CHECKED (this window never lets a program read its text, so it may or may not have arrived - look before typing again), or NOT VERIFIED / TYPE_NOT_DELIVERED / INPUT_REJECTED (nothing was typed). "I sent the keystrokes" is not the same sentence as "the text is on screen".\n` +
            `- Window numbers come from the accessibility tree and they shift when a window opens or closes. system_windows also prints a window handle: pass it as \`window\` and the call finds that window itself. When two windows of the same application are open, the handle is the only safe way to say which one.\n` +
            `- If a type result says the text is on screen, it is there. Do not type it again, and do not open a second window to check.\n` +
            `- If a call answers SYSTEM_CONTROL_OFF, stop and ask the user to turn the desktop switch on in the sidebar. Never retry it as if it were a glitch.\n` +
            `- Anything that spends money, deletes, signs in or changes account settings is the user's call: describe what you are about to press and let them decide.\n` +
            stopKeyLine(),
        };
      });

      for (const spec of systemToolSpecs()) {
        pi.registerTool({
          name: spec.name,
          label: spec.name.replace('system_', 'Desktop ').replace(/_/g, ' '),
          description: spec.description,
          parameters: spec.parameters,
          async execute(_id, params, _signal, _onUpdate, ctx) {
            try {
              // Who is pressing: a desktop audit without a session and a
              // model cannot tell two agents apart.
              const sessionRef = visionSession &&
                (visionSession.id || visionSession.sessionId || visionSession.sessionKey);
              const agent = {
                session: (ctx && (ctx.sessionId || ctx.session)) || sessionRef || null,
                model: sessionModel(ctx, visionSession),
              };
              const result = await systemBridge.call(spec.cmd, { ...(params || {}), agent });
              if (spec.cmd === 'screenshot') {
                const canSeeImages = modelSeesImages(sessionModel(ctx, visionSession));
                return await systemScreenshotContent(result, { imagesDir, cwd, canSeeImages });
              }
              const typed = spec.cmd === 'type' || spec.cmd === 'keys';
              // A window that will not let a program read its text back cannot
              // confirm anything: that is "not checked", not "did not work".
              const unchecked = spec.cmd === 'type' && result && result.verified === false && result.checked === false;
              const unverified = spec.cmd === 'type' && result && result.verified === false && !unchecked;
              const text =
                spec.cmd === 'snapshot'
                  ? formatSystemSnapshot(result)
                  : spec.cmd === 'windows'
                    ? formatSystemWindows(result)
                    : typed && unchecked
                      ? `SENT, NOT CHECKED: ${result.did || 'the text'} into ${result.appName || 'the window'}, and whether it arrived cannot be read back from this window. Look at the window before typing anything else, and never send the same text twice.`
                      : typed && unverified
                        ? `NOT VERIFIED: ${result.did || 'the text'} was sent, but the control did not change, so nothing is on screen. Tell the user it did not work; do not say it was typed.`
                        : typed && result && result.verified === true
                          ? `Typed and checked: the window now holds ${result.afterLen} characters (was ${result.beforeLen}). The text is on screen — do not type it a second time.`
                          : `Done: ${result.did || spec.cmd}. Snapshot again before the next action.`;
              return { content: [{ type: 'text', text }], details: { ok: true } };
            } catch (err) {
              return {
                content: [{ type: 'text', text: `${(err && err.code) || 'ERROR'}: ${(err && err.message) || String(err)}` }],
                details: { ok: false },
              };
            }
          },
        });
      }
    },
  };

  const downloadsPolicyExtension = {
    name: 'ntapi-downloads-policy',
    factory(pi) {
      if (!downloadsDir) return;
      pi.on('before_agent_start', (event) => {
        const rule =
          `\n\n## Downloads\n\n` +
          `When you download anything for the user (curl, wget, Invoke-WebRequest, ` +
          `a script that writes fetched data, or saving a file the user asked you to fetch), ` +
          `write it inside ${downloadsDirAbs}. ` +
          `Create that folder if it does not exist. Never drop downloads in the workspace root, ` +
          `in temp, or in the current shell directory. If the user names a different target ` +
          `explicitly, follow the user.`;
        if (event.systemPrompt.includes('## Downloads')) return;
        return { systemPrompt: event.systemPrompt + rule };
      });
    },
  };

  const binaryGuardExtension = {
    name: 'ntapi-binary-guard',
    factory(pi) {
      // Raw binaries (a stray `cat` of an .exe, `strings`, hexdumps) cost tokens on
      // every later request in the session and teach the model nothing.
      pi.on('tool_result', (event) => {
        const content = sanitizeToolResult(event.content);
        return content ? { content } : undefined;
      });
    },
  };

  const userProfileExtension = {
    name: 'ntapi-user-profile',
    factory(pi) {
      // Read each turn, so a change in Settings applies to the next message.
      pi.on('before_agent_start', (event) => {
        if (!userProfile || typeof event?.systemPrompt !== 'string') return;
        const about = profilePrompt(userProfile());
        if (about) return { systemPrompt: event.systemPrompt + about };
      });
    },
  };

  const saidBy = (manager) =>
    (manager?.getBranch() || [])
      .filter((e) => e.type === 'message' && e.message?.role === 'user')
      .map((e) => {
        const c = e.message.content;
        return typeof c === 'string' ? c : (c || []).map((part) => part.text || '').join('\n');
      });

  const chatGuardExtension = {
    name: 'ntapi-chat-guard',
    factory(pi) {
      pi.on('tool_call', async (event, ctx) => {
        if (!chatGuard) return undefined;
        const reason = await chatGuard(event, saidBy(ctx?.sessionManager));
        return reason ? { block: true, reason } : undefined;
      });
    },
  };

  const modelHealthExtension = {
    name: 'ntapi-model-health',
    factory(pi) {
      // A model that refuses every turn leaves the picker (see model-usable.js).
      pi.on('message_end', (event) => {
        const m = event.message;
        if (m?.stopReason !== 'error' || !modelUsable.BROKEN_RE.test(String(m.errorMessage || ''))) return;
        brokenModels.set(`${m.provider}||${m.model}`, Date.now());
        modelUsable.saveBroken(brokenFile, brokenModels);
        rebuildModelList();
      });
    },
  };

  const extraToolsExtension = {
    name: 'ntapi-tools',
    factory(pi) {
      pi.registerTool({
        name: 'web_search',
        label: 'Web Search',
        description:
          'Search the web for current information. With FreePi connected it returns a numbered list of results with title, URL, publish date and page text. Without FreePi it uses the OpenRouter key the user saved and returns a sourced answer.',
        promptSnippet: 'Search the web for current information',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Specific query as typed into a search engine' },
            num_results: { type: 'integer', minimum: 1, maximum: 10, description: '1-10, default 5' },
          },
          required: ['query'],
        },
        async execute(_id, params) {
          if (!freePiReady()) {
            // Each provider the user has a key for can search with its own tool;
            // the first one that answers wins. A missing key just skips that one.
            const routes = [
              ['openrouter', providerApiKeysNow().openrouter],
              ['google', providerApiKeysNow().google],
              ['openai', providerApiKeysNow().openai],
            ];
            const problems = [];
            for (const [provider, apiKey] of routes) {
              if (!String(apiKey || '').trim()) continue;
              const found = await callProvider({
                provider,
                capability: 'web.search',
                params: { query: params?.query, num_results: params?.num_results },
                apiKey,
                cwd,
              });
              if (found.ok) {
                return {
                  content: [{ type: 'text', text: found.text || `No answer for "${params?.query}".` }],
                  details: { ok: true, via: provider },
                };
              }
              problems.push(found.error);
            }
            const why = problems.length
              ? problems.join(' ')
              : 'No search key is saved. Save an OpenRouter, Google (Gemini) or OpenAI key in Settings, or connect FreePi.';
            return {
              content: [{ type: 'text', text: `Web search could not run. ${why}` }],
              details: { ok: false },
            };
          }
          const r = await backendTool('/tools/web-search', params);
          if (!r.ok) return { content: [{ type: 'text', text: r.text }], details: { ok: false } };
          const results = r.data.results ?? [];
          if (!results.length) {
            return {
              content: [{ type: 'text', text: `No results for "${params.query}".` }],
              details: { ok: true },
            };
          }
          const text =
            `Web results for "${params.query}":\n\n` +
            results
              .map(
                (x, i) =>
                  `${i + 1}. ${x.title}\n${x.url}${x.published_date ? `\nPublished: ${x.published_date}` : ''}\n${x.text}`
              )
              .join('\n\n');
          return { content: [{ type: 'text', text }], details: { ok: true } };
        },
      });

      pi.registerTool({
        name: 'docs_lookup',
        label: 'Docs Lookup',
        description:
          'Look up documentation for a third-party library by package name. With FreePi connected it returns the matching library title, id and documentation text. Without FreePi it returns the package readme from npm or PyPI.',
        promptSnippet: 'Look up library documentation',
        parameters: {
          type: 'object',
          properties: {
            library: { type: 'string', description: 'Package name, e.g. "electron"' },
            query: { type: 'string', description: 'One specific question' },
            library_id: { type: 'string', description: 'Id from a previous lookup, to skip the search' },
          },
          required: ['library', 'query'],
        },
        async execute(_id, params) {
          const body = { library: params.library, query: params.query };
          if (params.library_id) body.library_id = params.library_id;
          if (!freePiReady()) {
            const local = await LOCAL_READ.lookupLibraryDocs(params.library, {
              maxChars: LOCAL_READ.clampChars(params.max_chars),
            });
            if (!local.ok) return { content: [{ type: 'text', text: local.error }], details: { ok: false } };
            const note = local.truncated ? '\n\n[The readme was cut short.]' : '';
            return {
              content: [{ type: 'text', text: `${local.title} (from ${local.source})\n\n${local.text}${note}` }],
              details: { ok: true, via: local.source },
            };
          }
          const r = await backendTool('/tools/docs', body);
          if (!r.ok) return { content: [{ type: 'text', text: r.text }], details: { ok: false } };
          const d = r.data;
          const head = [d.title, d.library_id ? `library_id: ${d.library_id}` : null].filter(Boolean).join('\n');
          const bodyText = d.text || d.documentation || JSON.stringify(d);
          return { content: [{ type: 'text', text: `${head}\n\n${bodyText}` }], details: { ok: true } };
        },
      });

      pi.registerTool({
        name: 'generate_image',
        label: 'Generate Image',
        description:
          'Generate one image from a text prompt and save it under images/ in the project. Returns the file path. With FreePi connected it uses FreePi; otherwise it uses Pollinations, which needs no key.',
        promptSnippet: 'Generate an image file from a prompt',
        parameters: {
          type: 'object',
          properties: {
            prompt: {
              type: 'string',
              description: 'Subject, style, any exact text to render, and composition',
            },
            aspect_ratio: {
              type: 'string',
              enum: ['1:1', '16:9', '9:16', '4:3', '3:2'],
              description: 'Default 1:1',
            },
            name: { type: 'string', description: 'Short file name hint' },
          },
          required: ['prompt'],
        },
        async execute(_id, params) {
          const body = { prompt: params.prompt };
          if (params.aspect_ratio) body.aspect_ratio = params.aspect_ratio;
          if (!freePiReady()) {
            // Without FreePi: Pollinations makes a picture with no key at all.
            const sizes = { '1:1': [1024, 1024], '16:9': [1280, 720], '9:16': [720, 1280], '4:3': [1024, 768], '3:2': [1152, 768] };
            const [width, height] = sizes[params.aspect_ratio] || sizes['1:1'];
            const made = await callProvider({
              provider: 'pollinations',
              capability: 'image.generate',
              params: { prompt: params.prompt, width, height },
              apiKey: providerApiKeysNow().pollinations,
              cwd,
              saveDir: path.isAbsolute(imagesDir) ? imagesDir : path.join(cwd, imagesDir),
            });
            if (!made.ok || !made.files?.length) {
              return { content: [{ type: 'text', text: made.error || 'No image came back.' }], details: { ok: false } };
            }
            const shown = made.files.map((f) => path.relative(cwd, f));
            return {
              content: [
                {
                  type: 'text',
                  text: `Saved image to ${shown.join(', ')} (made with Pollinations). You cannot see the image; reference this path in your answer.`,
                },
              ],
              details: { ok: true, path: shown[0], via: 'pollinations' },
            };
          }
          const r = await backendTool('/tools/image', body, { timeoutMs: 120000 });
          if (!r.ok) return { content: [{ type: 'text', text: r.text }], details: { ok: false } };

          const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[r.data.media_type];
          if (!ext) {
            return {
              content: [{ type: 'text', text: `Unsupported image type: ${r.data.media_type}` }],
              details: { ok: false },
            };
          }
          const buf = Buffer.from(r.data.image_b64 ?? '', 'base64');
          if (!buf.length) {
            return { content: [{ type: 'text', text: 'The server returned an empty image.' }], details: { ok: false } };
          }
          const slug = String(params.name || params.prompt)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 40) || 'image';
          const dirAbs = path.isAbsolute(imagesDir) ? imagesDir : path.join(cwd, imagesDir);
          // Where the saved file lands, expressed for display in the prompt.
          const rel = path.join(imagesDir, `${slug}-${Math.random().toString(16).slice(2, 8)}.${ext}`);
          try {
            await fs.promises.mkdir(dirAbs, { recursive: true });
            await fs.promises.writeFile(path.isAbsolute(rel) ? rel : path.join(cwd, rel), buf, { flag: 'wx' });
          } catch (err) {
            return {
              content: [
                { type: 'text', text: `Could not save the image: ${err instanceof Error ? err.message : String(err)}` },
              ],
              details: { ok: false },
            };
          }
          return {
            content: [
              {
                type: 'text',
                text: `Saved image to ${rel} (${ext}, ${buf.length} bytes). You cannot see the image; reference this path in your answer.`,
              },
            ],
            details: { ok: true, path: rel },
          };
        },
      });

      pi.registerTool({
        name: 'free_pi_usage',
        label: 'My Usage',
        description:
          'Report how much of the free daily allowance is used, purchased credit, and account tier. Read-only, no arguments. When FreePi is not connected it lists the providers connected here instead.',
        promptSnippet: 'Check remaining free-pi allowance',
        parameters: { type: 'object', properties: {} },
        async execute() {
          if (!freePiReady()) {
            const connected = providerApiAccess.map((entry) => entry.label);
            return {
              content: [
                {
                  type: 'text',
                  text: `FreePi is not connected, so there is no FreePi allowance to read. Providers connected here: ${connected.join(', ') || 'none'}.`,
                },
              ],
              details: { ok: false },
            };
          }
          try {
            const res = await fetch(`${baseUrl}/me/stats`, {
              headers: { authorization: `Bearer ${auth.jwt}` },
              signal: AbortSignal.timeout(5000),
            });
            if (!res.ok) {
              return { content: [{ type: 'text', text: `Could not fetch usage (HTTP ${res.status}).` }] };
            }
            const s = await res.json();
            const lines = [
              typeof s.remaining_credits_today === 'number' && typeof s.allowance_credits === 'number'
                ? `Credits left today: ${s.remaining_credits_today} / ${s.allowance_credits}`
                : null,
              typeof s.bonus_wallet_credits === 'number' && s.bonus_wallet_credits > 0
                ? `Bonus credit: ${s.bonus_wallet_credits}`
                : null,
              s.lane ? `Lane: ${s.lane}` : null,
              s.refill_at ? `Resets: ${s.refill_at}` : null,
            ].filter(Boolean);
            return { content: [{ type: 'text', text: lines.join('\n') || JSON.stringify(s) }] };
          } catch (err) {
            return {
              content: [{ type: 'text', text: `Could not fetch usage: ${err instanceof Error ? err.message : String(err)}` }],
            };
          }
        },
      });
    },
  };

  /**
   * `ntfy_send`: put a line on the user's phone.
   *
   * The room, the server and the credential all live in the app's panel, so the
   * tool asks for none of them — it sends to whatever room is active there. That
   * also means the tool is only registered when a publish path was handed in.
   */
  const ntfyExtension = {
    name: 'ntapi-ntfy',
    factory(pi) {
      if (!ntfy || typeof ntfy.publish !== 'function') return;
      pi.registerTool({
        name: 'ntfy_send',
        label: 'Notify phone',
        description:
          "Send a push notification to the user's own phone through the ntfy room set up in this app (the bell in the left sidebar). " +
          'Use it when a long job finishes or when you need an answer while they are away. Needs a room to exist; say so in one line if it does not.',
        promptSnippet: 'Send a push notification to the user\u2019s phone',
        parameters: {
          type: 'object',
          properties: {
            message: { type: 'string', description: 'The text to send (one or two lines)' },
            title: { type: 'string', description: 'Short heading, e.g. "Build finished"' },
            priority: {
              type: 'integer',
              minimum: 1,
              maximum: 5,
              description: '1 min, 3 normal, 4 important, 5 urgent',
            },
          },
          required: ['message'],
        },
        async execute(_id, params) {
          const res = await ntfy.publish({
            message: String(params?.message || ''),
            title: params?.title ? String(params.title) : '',
            priority: Number(params?.priority) || 3,
          });
          if (!res || res.ok === false) {
            return {
              content: [{ type: 'text', text: `Could not send: ${res?.error || 'no reason came back — check a room is set and the network is up'}` }],
            };
          }
          return { content: [{ type: 'text', text: 'Sent to the phone.' }] };
        },
      });
    },
  };

  /**
   * `look_at_image`: show an image to the active model when it can see images;
   * otherwise fall back to the free-pi vision endpoint. Mirrors the tool
   * free-pi-cli registers, with one addition: a vision-capable model receives
   * the picture itself instead of a second model's description.
   */
  // Set once the session exists; tool execute() reads the live model from here.
  let visionSession = null;
  /** Per-user-turn image look budget, so a QC loop cannot run away. */
  let reviewState = null;
  const visionExtension = {
    name: 'ntapi-vision',
    factory(pi) {
      // Render work is finished by the user watching the video, not by the model
      // opening every frame. State the rule once per system prompt.
      pi.on('before_agent_start', (event) => {
        if (!event || typeof event.systemPrompt !== 'string') return;
        if (event.systemPrompt.includes('## Image review')) return;
        const rule =
          `\n\n## Image review\n` +
          `Look at a picture when the answer is in the picture: a key frame, an attached image, or the screen after you pressed something. ` +
          `For a render or a video, do not walk the frames - finish the render and let the user watch it, and read ffprobe, file size or the command output for the technical checks. ` +
          `At most ${MAX_IMAGE_REVIEWS_PER_TURN} looks per turn.`;
        return { systemPrompt: event.systemPrompt + rule };
      });

      pi.registerTool({
        name: 'look_at_image',
        label: 'Look At Image',
        description:
          `Look at a PNG, JPEG or WebP image inside the project folder. When the current model can see images the image is attached directly; otherwise it is sent to a separate vision model. ` +
          `At most ${MAX_IMAGE_REVIEWS_PER_TURN} per turn. Look at what you need (a key frame, the screen after a press), not every frame of a render: the user watches the finished video.`,
        promptSnippet: 'Look at a key frame or attached image',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Image path, relative to the project or absolute' },
            question: { type: 'string', description: 'One specific question about the image' },
          },
          required: ['path', 'question'],
        },
        // pi calls execute(toolCallId, params, signal, onUpdate, ctx).
        async execute(_id, params, _signal, _onUpdate, ctx) {
          const target = path.resolve(cwd, params?.path || '');
          if (!target.startsWith(path.resolve(cwd))) {
            return { content: [{ type: 'text', text: 'Image must be inside the project folder.' }] };
          }

          // Count looks per user turn: a new message starts a fresh budget.
          const turn = (visionSession?.messages || []).filter((m) => m.role === 'user').length;
          const allowance = reviewAllowance(turn, reviewState, MAX_IMAGE_REVIEWS_PER_TURN);
          if (!allowance.allowed) {
            return {
              content: [
                {
                  type: 'text',
                  text:
                    `Image review budget for this turn is used (${MAX_IMAGE_REVIEWS_PER_TURN}). ` +
                    'Finish the render; the user watches the finished video. Use ffprobe, file size or command output for technical checks.',
                },
              ],
            };
          }
          reviewState = allowance.state;

          let buf;
          try {
            buf = await fs.promises.readFile(target);
          } catch {
            return { content: [{ type: 'text', text: `Could not read image: ${params?.path}` }] };
          }
          const ext = path.extname(target).toLowerCase();
          const mediaType =
            ext === '.jpg' || ext === '.jpeg'
              ? 'image/jpeg'
              : ext === '.webp'
              ? 'image/webp'
              : 'image/png';

          // A model that accepts images gets the picture itself: no second
          // provider, no free-pi allowance, and no 429 when FreePi is capped.
          const model = sessionModel(ctx, visionSession);
          const visionMode = localVision && localVision.mode ? localVision.mode() : 'model';

          if (visionMode === 'off') {
            return {
              content: [
                {
                  type: 'text',
                  text: 'Looking at images is turned off in Settings (see the picture control beside the thinking control). Turn it on to review this file.',
                },
              ],
            };
          }

          if (visionMode === 'local' && localVision) {
            try {
              const shrunkLocal = shrinkImageForModel(buf, mediaType);
              const localStatus = localVision.status ? localVision.status() : null;
              if (!localStatus || !localStatus.running) await localVision.start();
              const answer = await localVision.describe({
                base64: shrunkLocal.data,
                mime: shrunkLocal.mimeType,
                question: String(params?.question || 'Describe this image for someone who cannot see it.'),
              });
              return {
                content: [
                  {
                    type: 'text',
                    text: `${answer.text}\n\n(looked at by the local model; the picture never left this machine)`,
                  },
                ],
              };
            } catch (err) {
              // A switched-off model is a decision, not a fault: say that, and
              // do not send the reader to a page they just came from.
              const why = err instanceof Error ? err.message : String(err);
              const text =
                err && err.code === 'DISABLED'
                  ? `This picture was not looked at: ${why}.`
                  : `The local vision model could not look at this image: ${why}. Settings → Providers → llama.cpp shows what it needs.`;
              return { content: [{ type: 'text', text }] };
            }
          }

          if (modelSeesImages(model)) {
            const shrunk = shrinkImageForModel(buf, mediaType);
            return {
              content: [
                { type: 'image', data: shrunk.data, mimeType: shrunk.mimeType },
                { type: 'text', text: `Image attached. Answer this yourself: ${params?.question || 'Describe it.'}` },
              ],
            };
          }
          if (!freePiReady()) {
            // Without FreePi: Gemini looks at the file with the user's own key.
            if (!providerApiKeysNow().google) {
              return {
                content: [
                  {
                    type: 'text',
                    text: 'This model cannot see images. Switch to a model that can, or save a Google (Gemini) key so a separate model can look at it.',
                  },
                ],
              };
            }
            const viaGoogle = await callProvider({
              provider: 'google',
              capability: 'media.analyze',
              params: { files: [path.relative(cwd, target)], prompt: String(params?.question || 'Describe this image.') },
              apiKey: providerApiKeysNow().google,
              cwd,
            });
            if (!viaGoogle.ok) {
              return { content: [{ type: 'text', text: `Gemini could not look at this image: ${viaGoogle.error}` }] };
            }
            return {
              content: [{ type: 'text', text: `${viaGoogle.text}\n\n(looked at by Gemini with the user's own key)` }],
            };
          }
          if (!auth) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'This model cannot see images. Switch to a Coarena model that supports vision, or connect the NTAPI free lane.',
                },
              ],
            };
          }
          try {
            const shrunkVision = shrinkImageForModel(buf, mediaType);
            // The backend's vision upstream returns 502 intermittently; retry briefly.
            let res;
            let lastStatus = 0;
            for (let attempt = 0; attempt < 3; attempt += 1) {
              res = await fetch(`${baseUrl}/tools/vision`, {
                method: 'POST',
                headers: {
                  authorization: `Bearer ${auth.jwt}`,
                  'content-type': 'application/json',
                },
                body: JSON.stringify({
                  image_b64: shrunkVision.data,
                  media_type: shrunkVision.mimeType,
                  question: String(params?.question || 'Describe this image.'),
                }),
                signal: AbortSignal.timeout(60000),
              });
              lastStatus = res.status;
              if (res.ok) break;
              // Only retry transient upstream failures.
              if (res.status !== 502 && res.status !== 503 && res.status !== 504) break;
              await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
            }
            if (!res || !res.ok) {
              return {
                content: [
                  { type: 'text', text: `The vision request failed (HTTP ${lastStatus || 'unknown'}).` },
                ],
              };
            }
            const data = await res.json();
            const answer = data.text ?? data.answer ?? JSON.stringify(data);
            return { content: [{ type: 'text', text: String(answer) }] };
          } catch (err) {
            return {
              content: [
                { type: 'text', text: `The vision request failed: ${err instanceof Error ? err.message : String(err)}` },
              ],
            };
          }
        },
      });
    },
  };

  /* ------------------------------ todo tool ------------------------------ */

  // The pi TUI ships a todo tool; an SDK session does not, and the app wants a
  // visible checklist for multi-step work. Kept in memory for the tab's lifetime.
  const todoState = { items: [] };

  // See todo-nudge.js: the plan panel only moves when the model calls `todo`.
  const todoNudger = createTodoNudger();

  const todoExtension = {
    name: 'ntapi-todo',
    factory(pi) {
      pi.on('before_agent_start', () => {
        todoNudger.reset();
      });
      pi.on('tool_result', (event) => todoNudger.onToolResult(event, todoState.items));
      pi.registerTool({
        name: 'todo',
        label: 'Todo',
        description:
          'Track multi-step work with a visible checklist the user watches live above the composer. Use it for any task with three or more steps. Call it with the FULL list every time a step changes: mark a step in_progress when you start it and done the moment it is finished, before starting the next one. Never leave the list untouched until the end and tick everything at once — the user then sees a plan that never moves.',
        promptSnippet: 'Keep a todo checklist for multi-step work',
        parameters: {
          type: 'object',
          properties: {
            items: {
              type: 'array',
              description: 'The complete todo list after this update',
              items: {
                type: 'object',
                properties: {
                  text: { type: 'string', description: 'One short step' },
                  status: {
                    type: 'string',
                    enum: ['pending', 'in_progress', 'done'],
                    description: 'Defaults to pending',
                  },
                },
                required: ['text'],
              },
            },
          },
          required: ['items'],
        },
        async execute(_id, params) {
          const items = (Array.isArray(params?.items) ? params.items : [])
            .map((raw) => ({
              text: String(raw?.text || '').trim(),
              status: ['pending', 'in_progress', 'done'].includes(raw?.status) ? raw.status : 'pending',
            }))
            .filter((it) => it.text);
          todoState.items = items;
          onTodo(items);
          const lines = items.map((it) => `${it.status === 'done' ? '[x]' : it.status === 'in_progress' ? '[>]' : '[ ]'} ${it.text}`);
          const open = items.filter((it) => it.status !== 'done').length;
          return {
            content: [
              {
                type: 'text',
                text: items.length
                  ? `${open} open of ${items.length}:\n${lines.join('\n')}`
                  : 'Todo list cleared.',
              },
            ],
            details: { items },
          };
        },
      });
    },
  };

  /* ------------- agent_list and agent_message: other tabs of this app ------------- */
  // Only registered when the window passes agentPeers. Messages stay inside this
  // app; the other agent gets them as a prompt and the person sees a notice line.
  const agentPeersExtension = agentPeers
    ? {
        name: 'ntapi-agent-peers',
        factory(pi) {
          pi.registerTool({
            name: 'agent_list',
            label: 'List agents',
            description:
              'List the other agent chats open in this app, with their tab id, name, folder, and whether they are busy. Use it before agent_message to find the right tab id.',
            promptSnippet: 'List the other open agent chats in this app',
            parameters: { type: 'object', properties: {} },
            async execute() {
              const peers = agentPeers.list();
              if (!peers.length) {
                return { content: [{ type: 'text', text: 'No other agent chat is open in this app.' }], details: {} };
              }
              const lines = peers.map(
                (p) => `- tab ${p.tabId}: ${p.name || 'agent'}${p.cwd ? ` (folder ${p.cwd})` : ''}${p.busy ? ' [busy]' : ''}`
              );
              return { content: [{ type: 'text', text: lines.join('\n') }], details: { count: peers.length } };
            },
          });
          pi.registerTool({
            name: 'agent_message',
            label: 'Message agent',
            description:
              'Send a short message to another agent chat open in this app. The other agent receives it as a prompt and may answer back with this same tool. Only use it when another agent has what you need. Messages that loop between agents are stopped after a few hops.',
            promptSnippet: 'Send a message to another open agent chat in this app',
            parameters: {
              type: 'object',
              properties: {
                to_tab_id: { type: 'string', description: 'The tab id from agent_list' },
                text: { type: 'string', description: 'The message. Say what you need and what you already know.' },
              },
              required: ['to_tab_id', 'text'],
            },
            async execute(_id, params) {
              const result = await agentPeers.send(String(params?.to_tab_id || ''), String(params?.text || ''));
              if (!result?.ok) {
                return { content: [{ type: 'text', text: result?.reason || 'The message was not sent.' }], details: {}, isError: true };
              }
              return {
                content: [{ type: 'text', text: `Sent to ${result.to || 'the other agent'}. Its answer, if any, arrives as a new message.` }],
                details: { to: result.to || null },
              };
            },
          });
        },
      }
    : null;

  /* ------------- chat_react: one reaction under the user's message ------------- */
  // Only registered when the window passes chatReaction. The emoji list is short on
  // purpose; the description asks for rare use, because each call is one more round trip.
  const chatReactionExtension = chatReaction
    ? {
        name: 'ntapi-chat-react',
        factory(pi) {
          pi.registerTool({
            name: 'chat_react',
            label: 'React to message',
            description:
              `Put one emoji reaction under the user's message that started this turn, such as ${REACTIONS[0]} to show it was received. Use it rarely: at most once per turn, and only when a reaction is a better reply than words.`,
            promptSnippet: "Put one emoji reaction under the user's message",
            parameters: {
              type: 'object',
              properties: {
                emoji: { type: 'string', enum: [...REACTIONS], description: 'One of the allowed reactions' },
              },
              required: ['emoji'],
            },
            async execute(_id, params) {
              const result = await chatReaction.react(String(params?.emoji || ''));
              if (!result?.ok) {
                return {
                  content: [{ type: 'text', text: result?.reason || 'No reaction was added.' }],
                  details: {},
                  isError: true,
                };
              }
              return {
                content: [{ type: 'text', text: `Reacted ${params.emoji} to the user's message.` }],
                details: { emoji: params.emoji },
              };
            },
          });
        },
      }
    : null;

  /* ------------- web_fetch and read_pdf: local, every provider ------------- */
  // They run on this computer and need no FreePi backend, so every provider
  // gets them. Registered in every session, like `todo`.
  const localReadExtension = {
    name: 'ntapi-local-read',
    factory(pi) {
      pi.registerTool({
        name: 'web_fetch',
        label: 'Read web page',
        description:
          'Read one web page directly and return its text, without opening a browser. Works for HTML pages and for PDF links. Use it for a known address when only the text is needed. Use the browser tools instead when the page must be clicked, logged into, or filled in. Only http and https addresses are accepted.',
        promptSnippet: 'Read the text of a web page without a browser',
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'The full web address, starting with https:// or http://' },
            max_chars: {
              type: 'number',
              description: `How many characters to return at most (1000 to ${LOCAL_READ.MAX_CHARS}). Default ${LOCAL_READ.DEFAULT_CHARS}.`,
            },
          },
          required: ['url'],
        },
        async execute(_id, params) {
          const result = await LOCAL_READ.fetchPage(params?.url, {
            maxChars: LOCAL_READ.clampChars(params?.max_chars),
          });
          if (!result.ok) {
            return { content: [{ type: 'text', text: result.error }], details: {}, isError: true };
          }
          const head = [
            result.title ? `Title: ${result.title}` : null,
            `Address: ${result.url}`,
            result.pages ? `Pages: ${result.readPages} of ${result.pages}` : null,
          ].filter(Boolean);
          let body = result.text || '';
          if (result.hasText === false) body = 'No text was found. The PDF may be a scan (an image of pages).';
          const note = result.truncated ? '\n\n[The text was cut short. Ask for a smaller part or a higher max_chars.]' : '';
          return {
            content: [{ type: 'text', text: `${head.join('\n')}\n\n${body}${note}` }],
            details: { url: result.url, truncated: Boolean(result.truncated) },
          };
        },
      });
      pi.registerTool({
        name: 'read_pdf',
        label: 'Read PDF',
        description:
          'Read the text of a PDF file on this computer and return it page by page. Give a path inside the project folder or an absolute path. A scanned PDF with no text layer returns no text; say so to the user instead of guessing.',
        promptSnippet: 'Read the text of a PDF file on this computer',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path of the PDF file, relative to the project folder or absolute' },
            max_chars: {
              type: 'number',
              description: `How many characters to return at most (1000 to ${LOCAL_READ.MAX_CHARS}). Default ${LOCAL_READ.DEFAULT_CHARS}.`,
            },
          },
          required: ['path'],
        },
        async execute(_id, params) {
          const result = await LOCAL_READ.readPdfFile(params?.path, {
            cwd,
            maxChars: LOCAL_READ.clampChars(params?.max_chars),
          });
          if (!result.ok) {
            return { content: [{ type: 'text', text: result.error }], details: {}, isError: true };
          }
          const body = result.hasText ? result.text : 'No text was found. The PDF may be a scan (an image of pages).';
          const note = result.truncated ? '\n\n[The text was cut short. Ask for a smaller part or a higher max_chars.]' : '';
          return {
            content: [{ type: 'text', text: `Pages: ${result.readPages} of ${result.pages}\n\n${body}${note}` }],
            details: { pages: result.pages, truncated: Boolean(result.truncated) },
          };
        },
      });
    },
  };

  /* ---------------------------- ask_user tool ---------------------------- */

  const askUserExtension = askUser
    ? {
        name: 'ntapi-ask-user',
        factory(pi) {
          pi.registerTool({
            name: 'ask_user',
            label: 'Ask User',
            description:
              'Ask the user a question and wait for their answer. Use it when a decision is genuinely theirs (which file, which approach, credentials) instead of guessing. To ask several questions at once, pass `questions`: the user sees them together as one card with lettered choices, and answers all of them.',
            promptSnippet: 'Ask the user a question when a decision is theirs',
            parameters: {
              type: 'object',
              properties: {
                question: { type: 'string', description: 'One clear question (use this or questions)' },
                options: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Optional suggested answers for the single question, shown as lettered choices',
                },
                questions: {
                  type: 'array',
                  description: 'Several questions shown together in one card (at most 4)',
                  items: {
                    type: 'object',
                    properties: {
                      question: { type: 'string' },
                      options: {
                        type: 'array',
                        items: {
                          anyOf: [
                            { type: 'string' },
                            {
                              type: 'object',
                              properties: {
                                label: { type: 'string' },
                                recommended: { type: 'boolean', description: 'Mark the option you suggest' },
                              },
                              required: ['label'],
                            },
                          ],
                        },
                      },
                    },
                    required: ['question'],
                  },
                },
              },
              required: [],
            },
            async execute(_id, params) {
              const choice = (o) =>
                typeof o === 'string'
                  ? { label: o.trim(), recommended: false }
                  : { label: String(o?.label || '').trim(), recommended: Boolean(o?.recommended) };
              const batch = Array.isArray(params?.questions)
                ? params.questions
                    .slice(0, 4)
                    .map((q) => ({
                      question: String(q?.question || '').trim(),
                      options: Array.isArray(q?.options) ? q.options.map(choice).filter((c) => c.label).slice(0, 6) : [],
                    }))
                    .filter((q) => q.question)
                : [];
              if (!batch.length && !String(params?.question || '').trim()) {
                return { content: [{ type: 'text', text: 'ask_user needs a question.' }], isError: true };
              }
              const answer = await askUser({
                question: String(params?.question || '').trim(),
                options: Array.isArray(params?.options) ? params.options.map(String).slice(0, 6) : [],
                questions: batch,
              });
              if (answer === null || answer === undefined) {
                return { content: [{ type: 'text', text: 'The user dismissed the question without answering.' }] };
              }
              return { content: [{ type: 'text', text: String(answer) }] };
            },
          });
        },
      }
    : null;

/*
 * Other providers, on the user's terms.
 *
 * A model can already make a picture or read a video with the tools it has —
 * through the free-pi backend. What it could not do is use a provider the user
 * pays for directly: Grok's image models, Gemini's voice. This tool exposes
 * exactly the capabilities switched on in Settings, and asks before spending
 * anything, because every one of these calls costs the user money
 * (2026-11-26).
 */
// Read on every call, not once when the chat opens: a key saved while a chat is
// already open must reach that chat's tools (helpers and ask_model included).
function providerApiKeysNow() {
  return {
    grok: activeGrokKey || '',
    google: activeGoogleKey || '',
    mistral: activeMistralKey || '',
    openrouter: activeOpenRouterKey || '',
    deepseek: activeDeepseekKey || '',
    zai: activeZaiKey || '',
    kilo: activeKiloKey || '',
    coarena: activeCoarenaKey || '',
    zro: activeZroKey || '',
    tokenharbor: activeTokenHarborKey || '',
    tokenrouter: activeTokenRouterKey || '',
    llm7: activeLlm7Key || '',
    nvidia: activeNvidiaKey || '',
    openai: activeOpenaiKey || '',
    pollinations: activePollinationsKey || 'free',
  };
}
// Every provider the user has a key for, so the question is asked once per call
// instead of being pre-answered in Settings. Consent lives in this session only:
// a new chat asks again (2026-11-26).
const providerApiAccess = listAccess({ access: true, keys: providerApiKeysNow() });
let providerApiAllowedAll = false;
// `ask_model`: a plain question to another provider the user has a key for. One
// request, no tools, so the model asked cannot call it back. The budget resets at
// each new user message, so one question spends at most a few calls.
const askProvidersNow = () => askableProviders(listAccess({ access: true, keys: providerApiKeysNow() }));
const askBudget = createAskBudget();
const askModelExtension = {
      name: 'ntapi-ask-model',
      factory(pi) {
        pi.on('before_agent_start', () => askBudget.reset());
        pi.registerTool({
          name: 'ask_model',
          label: 'Ask Another Model',
          description:
            'Ask a model from another provider one plain question and read its answer as text. Ask only a provider with a saved key that you ticked in Settings. ' +
            `Give the provider id and a model id that provider serves. At most ${askBudget.limit} calls per user question. ` +
            'Use it for a second opinion or a specialist model; the model asked has no tools.',
          promptSnippet: 'Ask another provider model a plain question',
          parameters: {
            type: 'object',
            properties: {
              provider: { type: 'string', description: 'Provider id, for example google, deepseek or openrouter' },
              model: { type: 'string', description: 'A model id that this provider serves' },
              prompt: { type: 'string', description: 'The complete question, with any context it needs' },
            },
            required: ['provider', 'model', 'prompt'],
          },
          async execute(_id, params) {
            // Thrown, so the call is marked failed here and in the saved history.
            const fail = (text) => {
              throw new Error(text);
            };
            const spent = askBudget.take();
            if (!spent.ok) {
              return fail(`ถามโมเดลอื่นครบ ${askBudget.limit} ครั้งสำหรับคำถามนี้แล้ว ตอบผู้ใช้ด้วยสิ่งที่มีอยู่`);
            }
            const provider = String(params?.provider || '');
            const api = PROVIDER_APIS[provider];
            // Ticked in Settings: a provider the user unticked is refused, and no
            // ticks at all means none. Read now, so a key saved in this same chat counts.
            const ticked = typeof askModelAllowed === 'function' ? askModelAllowed() : null;
            const all = askProvidersNow();
            const open = Array.isArray(ticked) ? all.filter((id) => ticked.includes(id)) : all;
            if (!open.includes(provider) || !api) {
              return fail(`That provider is not available here: ${provider || 'none given'}. Available: ${open.join(', ') || 'none'}.`);
            }
            const label = api.label || provider;
            const result = await askWithProvider({
              provider,
              baseUrl: api.baseUrl,
              apiKey: providerApiKeysNow()[provider],
              model: params?.model,
              prompt: params?.prompt,
              timeoutMs: ASK_MODEL_TIMEOUT_MS,
            });
            if (!result.ok) return fail(`${label} could not answer: ${result.error}`);
            return {
              content: [{ type: 'text', text: `${label} (${params.model}) answered:\n${result.text}` }],
              details: { ok: true, provider, model: params.model },
            };
          },
        });
      },
};
const providerApiExtension = providerApiAccess.length
  ? {
      name: 'ntapi-provider-apis',
      factory(pi) {
        pi.registerTool({
          name: 'provider_call',
          label: 'Other Provider API',
          description:
            `Use a capability of another provider, with the key the user already saved. Available here: ${describeForTool(providerApiAccess)}. ` +
            'The user is asked to approve each call, and "allow everything" covers every provider in this chat, so ask once for the real task and do not repeat a call that already returned a file.',
          promptSnippet: 'Make an image, speak text or read media with another provider',
          parameters: {
            type: 'object',
            properties: {
              provider: { type: 'string', enum: providerApiAccess.map((entry) => entry.provider) },
              capability: { type: 'string', description: 'One of the capability ids listed for that provider' },
              params: {
                type: 'object',
                description: 'Arguments for that capability, as its description in this tool names them',
              },
            },
            required: ['provider', 'capability', 'params'],
          },
          async execute(_id, params) {
            const chosen = providerApiAccess.find((entry) => entry.provider === params?.provider);
            if (!chosen) {
              return {
                content: [{ type: 'text', text: `That provider is not available here. Available: ${providerApiAccess.map((e) => e.label).join(', ')}.` }],
                details: { ok: false },
              };
            }
            const capability = chosen.capabilities.find((entry) => entry.id === params.capability);
            if (!capability) {
              return {
                content: [
                  {
                    type: 'text',
                    text: `${chosen.label} cannot do "${params.capability}". It can: ${chosen.capabilities.map((c) => c.id).join(', ')}.`,
                  },
                ],
                details: { ok: false },
              };
            }
            if (!providerApiAllowedAll) {
              const answer = askUser
                ? await askUser({
                    question:
                      `ให้ ${chosen.label} ทำ "${capability.summary}" ด้วยคีย์ของคุณไหม\n` +
                      `${capability.cost}\n` +
                      'ยินยอมทั้งหมด = เปิดให้ผู้ให้บริการอื่นทุกเจ้าในแชทนี้ (แชทอื่นจะถามใหม่)',
                    options: [
                      { label: 'ยินยอม', tone: 'ok' },
                      { label: 'ยินยอมทั้งหมด', tone: 'all' },
                      { label: 'ยกเลิก', tone: 'cancel' },
                    ],
                  })
                : 'ยินยอม';
              const said = String(answer || '');
              if (!said || /ยกเลิก|cancel|deny|no\b/i.test(said)) {
                return {
                  content: [{ type: 'text', text: 'The user did not allow this call, so nothing was sent.' }],
                  details: { ok: false, cancelled: true },
                };
              }
              // "Allow everything" is for this chat only: another chat is another
              // question, because the reader may trust one job and not the next.
              if (/ทั้งหมด|all/i.test(said)) providerApiAllowedAll = true;
            }

            const result = await callProvider({
              provider: chosen.provider,
              capability: capability.id,
              params: params?.params || {},
              apiKey: providerApiKeysNow()[chosen.provider],
              cwd,
            });
            if (!result.ok) {
              return { content: [{ type: 'text', text: result.error }], details: { ok: false } };
            }
            const lines = [];
            if (result.files.length) {
              lines.push(`Saved ${result.files.length} file(s):`);
              for (const file of result.files) lines.push(path.relative(cwd, file) || file);
            }
            if (result.text) lines.push(result.text);
            return {
              content: [{ type: 'text', text: lines.join('\n') }],
              details: { ok: true, files: result.files },
            };
          },
        });
      },
    }
  : null;

  // The plan already picked the default (free-pi's tuned model when present,
  // else the first Coarena model). A session must never start on a dead id.
  const browserToolAllowList = browserBridge ? allBrowserToolNames() : [];
  const systemToolAllowList = systemBridge ? Object.keys(SYSTEM_TOOLS) : [];
  const defaultTools = [
    // Every provider gets these: each one uses FreePi when connected and a
    // provider key otherwise (see freePiReady in the tool bodies).
    ...SAFE_TOOLS,
    ...FREE_PI_TOOL_NAMES,
    ...(askProvidersNow().length ? HELPER_TOOL_NAMES : []),
    ...browserToolAllowList,
    ...systemToolAllowList,
    // The checklist is registered in every session; missing from this list it is
    // never declared to the model, so the plan panel above the composer stays hidden.
    'todo',
    // Local read tools: no FreePi backend, so every provider gets them.
    'web_fetch',
    'read_pdf',
    // Other agent chats of this app: declared only when the window gave us the peers.
    ...(agentPeersExtension ? ['agent_list', 'agent_message'] : []),
    // Declared only when the window gave us the reaction callback.
    ...(chatReactionExtension ? ['chat_react'] : []),
    // Only declared when the user switched a provider on; without it the tool
    // would be registered but never offered to the model.
    ...(providerApiExtension ? ['provider_call'] : []),
    ...(askProvidersNow().length ? ['ask_model'] : []),
  ];

  // Only what the user actually chose reaches the SDK; everything else keeps pi's
  // own defaults instead of being pinned by a stale prefs file.
  const compactionSettings = sanitizeCompaction(compaction);
  const settingsManager = sdk.SettingsManager.inMemory(
    {
      defaultProvider: plan.defaultProvider,
      defaultModel: plan.defaultModel,
      defaultTools,
      packages: [],
      quietStartup: true,
      defaultThinkingLevel: thinkingLevel,
      hideThinkingBlock: true,
      enableInstallTelemetry: false,
      // A user who turned auto-compaction off must not have their conversation
      // summarized behind their back. The token numbers move the point where a
      // long session is rewritten, which is why Settings exposes them.
      ...(compactionSettings ? { compaction: compactionSettings } : {}),
      // Fail a stalled turn in this window instead of after pi's five-minute
      // default: silence is otherwise indistinguishable from a frozen app.
      httpIdleTimeoutMs: providerIdleTimeoutMs(),
    },
    { projectTrusted: true }
  );

  // Delegation inside this chat, on the providers ticked for `ask_model`.
  // Always created: a key saved after the chat opened must work without a new tab.
  const helpers = createHelpers({
        sdk,
        cwd,
        agentDir: skillsAgentDir || agentDir,
        settingsManager,
        modelRuntime: () => services.modelRuntime,
        providers: () => {
          const ticked = typeof askModelAllowed === 'function' ? askModelAllowed() : null;
          const all = askProvidersNow();
          return Array.isArray(ticked) ? all.filter((id) => ticked.includes(id)) : all;
        },
        gates: [
          pauseGate.extension.factory,
          binaryGuardExtension.factory,
          // Only what the person said counts as permission, never the helper's task.
          (pi) =>
            pi.on('tool_call', async (event) => {
              if (!chatGuard) return undefined;
              const reason = await chatGuard(event, saidBy(visionSession?.sessionManager));
              return reason ? { block: true, reason } : undefined;
            }),
          (pi) => approvalGate(pi, 'ผู้ช่วย · '),
        ],
        trackFile: trackHelperFile,
        onState: onHelper,
        chosen: () => (typeof helperChosen === 'function' ? helperChosen() : null),
      });

  const sdkTrace = (label, ms) => {
    if (process.env.NTAPI_BOOT_TRACE) console.log(`[boot-sdk] ${label} ${ms}ms`);
  };
  const servicesStarted = Date.now();
  patchRegistrationBurst(sdk.ModelRuntime);
  registrationBurst = true;
  let services;
  try {
    services = await sdk.createAgentSessionServices({
      cwd,
      // Passing the app's own root here is what makes skills resolve from
      // `<DATA_ROOT>/skills` instead of `~/.free-pi/agent/skills`. Credentials and
      // session files are handled explicitly elsewhere, so this only affects
      // resources (skills / prompts / themes / extensions).
      agentDir: skillsAgentDir || agentDir,
      settingsManager,
      resourceLoaderOptions: {
        additionalSkillPaths: Array.isArray(extraSkillPaths) ? extraSkillPaths : [],
        extensionFactories: [
          // First, so a paused agent blocks before any approval dialog is shown.
          pauseGate.extension,
          // Ads and the FreePi-backed tools only exist when FreePi is registered.
          ...(plan.ads ? [ads.extension] : []),
          providerExtension,
          visionExtension,
          ntfyExtension,
          extraToolsExtension,
          downloadsPolicyExtension,
          binaryGuardExtension,
          // Before the approval gate: nobody should be asked about a refused call.
          chatGuardExtension,
          modelHealthExtension,
          userProfileExtension,
          realityPolicyExtension,
          ...(browserBridge ? [browserExtension] : []),
          ...(systemBridge ? [systemExtension] : []),
          todoExtension,
          localReadExtension,
          ...(agentPeersExtension ? [agentPeersExtension] : []),
          ...(chatReactionExtension ? [chatReactionExtension] : []),
          ...(askUserExtension ? [askUserExtension] : []),
          ...(providerApiExtension ? [providerApiExtension] : []),
          ...(askModelExtension ? [askModelExtension] : []),
          ...(helpers ? [helpers.extension] : []),
          // The CLI loads these as built-in extensions; an SDK session must add
          // them explicitly. MCP is opt-in and reads the app's own `mcp.json`
          // (not the SDK's hidden agent dir), so the config is easy to find.
          ...(mcpEnabled && sdk.createMcpExtension
            ? [sdk.createMcpExtension({ loadConfig: loadAppMcpConfig(mcpConfigDir || agentDir) })]
            : []),
          ...(sdk.createCodemodeExtension ? [sdk.createCodemodeExtension({ mode: 'on' })] : []),
          ...(sdk.createToolSearchExtension ? [sdk.createToolSearchExtension()] : []),
        ],
      },
    });
  } finally {
    registrationBurst = false;
  }

  sdkTrace('createAgentSessionServices', Date.now() - servicesStarted);
  const sessionStarted = Date.now();
  const { session } = await sdk.createAgentSessionFromServices({
    services,
    sessionManager,
    tools: defaultTools,
  });
  visionSession = session;

  // A session that never binds its extensions never emits `session_start`, so an
  // extension that keys its state off that event stays switched off — a memory
  // extension then records nothing and looks installed but idle. The TUI and the
  // CLI call this right after building the session; a windowed host has to do it
  // itself. `mode: 'print'` is the honest label: there is no terminal to draw in,
  // and extensions that need one already check `hasUI`.
  sdkTrace('createAgentSessionFromServices', Date.now() - sessionStarted);
  const bindStarted = Date.now();
  try {
    await session.bindExtensions({ mode: 'print' });
  } catch (err) {
    log(`extensions: session_start failed — ${err instanceof Error ? err.message : String(err)}`);
  }

  sdkTrace('bindExtensions', Date.now() - bindStarted);

  // Show a banner ad as soon as the session opens, so the window is never left
  // without one while it waits for the first message.
  if (plan.ads) ads.prefetchLaunchAd().catch(() => {});

  const freePiEntriesFor = (list) =>
    plan.freePi
      ? [
          ...list.map((m) => modelEntry(PROVIDER_NAME, m)),
          ...defense.map((m) => modelEntry(DEFENSE_PROVIDER_NAME, m)),
        ]
      : [];
  let freePiModels = models;
  let freePiEntries = freePiEntriesFor(freePiModels);
  let coarenaEntries = plan.coarena ? coarenaModelEntries(coarenaModels) : [];
  let zroEntries = plan.zro ? zroModelEntries(zroModels) : [];
  let nvidiaEntries = plan.nvidia ? nvidiaModelEntries(nvidiaModels) : [];
  let tokenharborEntries = plan.tokenharbor ? tokenharborModelEntries(tokenharborModels) : [];
  let tokenrouterEntries = plan.tokenrouter ? tokenrouterModelEntries(tokenrouterModels) : [];
  let llm7Entries = plan.llm7 ? llm7ModelEntries(llm7Models) : [];
  let deepseekEntries = plan.deepseek ? deepseekModelEntries(deepseekModels) : [];
  let anthropicEntries = plan.anthropic ? anthropicModelEntries(anthropicModels) : [];
  let googleEntries = plan.google ? googleModelEntries(googleModels) : [];
  let zaiEntries = plan.zai ? zaiModelEntries(zaiModels) : [];
  let openrouterEntries = plan.openrouter ? openrouterModelEntries(openrouterModels) : [];
  let kiloEntries = plan.kilo ? kiloModelEntries(kiloModels) : [];
  let cloudflareEntries = plan.cloudflare ? cloudflareModelEntries(cloudflareModels) : [];
  let mistralEntries = plan.mistral ? mistralModelEntries(mistralModels) : [];
  let openaiEntries = plan.openai ? openaiModelEntries(openaiModels) : [];
  let grokEntries = plan.grok ? grokModelEntries(grokModels) : [];
  let pollinationsEntries = plan.pollinations ? pollinationsModelEntries(pollinationsModels) : [];
  let modelList = [];
  // Beside the catalog cache; without one (tests) the memory lasts this session.
  const brokenFile = catalogCachePath ? path.join(path.dirname(catalogCachePath), 'unusable-models.json') : null;
  const brokenModels = modelUsable.loadBroken(brokenFile);
  const refreshedCatalogs = {};
  let refreshSince = 0;
  let freePiReadError = '';
  let hiddenCounts = {};

  /** A real read of one provider's list, saved like any other. */
  const readNow = (name, key, run, empty = []) =>
    cachedCatalog(name, key, run, empty, CATALOG_TTL_MS, { since: refreshSince || Date.now() });

  /**
   * The dropdown, assembled in one place. A provider that can be swapped while
   * the tab is open edits its own entries and calls this, so adding a provider
   * cannot leave one of the branches behind.
   */
  function rebuildModelList() {
    // Match the provider and id against the catalog behind each row.
    const catalogs = {
        // The current FreePi transport registers text input only.
        [PROVIDER_NAME]: freePiModels.map((model) => ({ ...model, vision: false })),
        [DEFENSE_PROVIDER_NAME]: defense.map((model) => ({ ...model, vision: false })),
        coarena: coarenaModels,
        zro: zroModels,
        nvidia: nvidiaModels,
        tokenharbor: tokenharborModels,
        tokenrouter: tokenrouterModels,
        llm7: llm7Models,
        deepseek: deepseekModels,
        anthropic: anthropicModels,
        google: googleModels,
        zai: zaiModels,
        openrouter: openrouterModels,
        kilo: kiloModels,
        cloudflare: cloudflareModels,
        mistral: mistralModels,
        openai: openaiModels,
        grok: grokModels,
        pollinations: pollinationsModels,
        // The eye in the picker: this one reads pictures too.
        [LOCAL_CHAT_PROVIDER]: [{ id: LOCAL_CHAT_MODEL_ID, vision: true }],
        ...refreshedCatalogs,
      };
    const entries = withModelCapabilities(
      [
        ...freePiEntries,
        ...(localChatPort() ? localChatModelEntries() : []),
        ...coarenaEntries,
        ...zroEntries,
        ...nvidiaEntries,
        ...tokenharborEntries,
        ...tokenrouterEntries,
        ...llm7Entries,
        ...deepseekEntries,
        ...anthropicEntries,
        ...googleEntries,
        ...zaiEntries,
        ...openrouterEntries,
        ...kiloEntries,
        ...cloudflareEntries,
        ...mistralEntries,
        ...openaiEntries,
        ...grokEntries,
        ...pollinationsEntries,
      ],
      catalogs
    );
    modelList = modelUsable.usableEntries(entries, catalogs, brokenModels, [LOCAL_CHAT_PROVIDER]);
    // What was left off the menu, so the refresh button can say so.
    hiddenCounts = {};
    for (const e of entries) hiddenCounts[e.provider] = (hiddenCounts[e.provider] || 0) + 1;
    for (const e of modelList) hiddenCounts[e.provider] -= 1;
    ensureAskToolsActive();
    return modelList;
  }

  /**
   * A provider key saved after this chat opened: the helper and ask_model tools
   * were left out at session creation because no provider had a key yet. Turn
   * them on for the next turn, without waiting for a new chat or a restart.
   */
  function ensureAskToolsActive() {
    try {
      if (!session || !askProvidersNow().length) return;
      const active = session.getActiveToolNames();
      const missing = [...HELPER_TOOL_NAMES, 'ask_model'].filter((name) => !active.includes(name));
      if (missing.length) session.setActiveToolsByName([...active, ...missing]);
    } catch {}
  }
  rebuildModelList();

  /**
   * A resumed session can remember a model this account no longer has (Coarena
   * key removed, catalog change). The UI shows one notice instead of a dead
   * dropdown entry. Recomputed on read so a later switch clears it.
   */
  function currentModelFallback() {
    const messages = Array.isArray(session.messages) ? session.messages : [];
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (!m || m.role !== 'assistant' || !m.provider || !m.model) continue;
      const known = modelList.some((entry) => entry.provider === m.provider && entry.id === m.model);
      if (known) return null;
      const current = session.model;
      return {
        from: { provider: m.provider, id: m.model },
        to: current ? { provider: current.provider, id: current.id, name: current.name } : null,
      };
    }
    return null;
  }

  /**
   * Swap the Coarena key while the tab is open. pi applies provider
   * registration/unregistration immediately, so no restart or new tab is
   * needed; the caller re-sends the model list to the renderer.
   */
  async function applyCoarenaKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(COARENA_PROVIDER);
      } catch {}
    }

    activeCoarenaKey = nextKey ? String(nextKey).trim() : null;
    if (!activeCoarenaKey) {
      coarenaEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    // force: the key may have changed, and the catalog is cheap to refetch.
    const result = await readNow('coarena', activeCoarenaKey, () => fetchCoarenaModels({ force: true }), {
      models: [],
      source: 'none',
    });
    // Every route the new key can reach, labelled free or paid — including what
    // an earlier 402 taught this session about the free tier.
    coarenaModels = tagPlans(retagModels(result.models));
    refreshedCatalogs.coarena = result.error ? fallback(coarenaModels, result.error) : coarenaModels;
    if (piApi && coarenaModels.length) {
      piApi.registerProvider(
        COARENA_PROVIDER,
        coarenaProviderConfig({ apiKey: activeCoarenaKey, models: coarenaModels })
      );
    }
    coarenaEntries = coarenaModelEntries(coarenaModels);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Swap the Zro key while the tab is open. The catalog is static, so this only
   * registers or unregisters the provider.
   */
  async function applyZroKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(ZRO_PROVIDER);
      } catch {}
    }

    activeZroKey = nextKey ? String(nextKey).trim() : null;
    if (!activeZroKey) {
      zroEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('zro', activeZroKey, () => resolveZroModels(activeZroKey));
    zroModels = models;
    if (piApi && models.length) {
      piApi.registerProvider(ZRO_PROVIDER, zroProviderConfig({ apiKey: activeZroKey, models: zroModels }));
    }
    refreshedCatalogs.zro = models;
    zroEntries = zroModelEntries(zroModels);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Swap the NVIDIA key while the tab is open. The catalog is not static: it is
   * re-resolved so a retired free endpoint leaves the dropdown.
   */
  async function applyNvidiaKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(NVIDIA_PROVIDER);
      } catch {}
    }

    activeNvidiaKey = nextKey ? String(nextKey).trim() : null;
    if (!activeNvidiaKey) {
      nvidiaEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('nvidia', activeNvidiaKey, () => resolveNvidiaModels(activeNvidiaKey));
    if (piApi && models.length) {
      piApi.registerProvider(NVIDIA_PROVIDER, nvidiaProviderConfig({ apiKey: activeNvidiaKey, models }));
    }
    refreshedCatalogs.nvidia = models;
    nvidiaEntries = nvidiaModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Swap the Token Harbor key while the tab is open. The free route can rotate,
   * so the catalog is re-resolved just like NVIDIA's.
   */
  async function applyTokenHarborKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(TOKENHARBOR_PROVIDER);
      } catch {}
    }

    activeTokenHarborKey = nextKey ? String(nextKey).trim() : null;
    if (!activeTokenHarborKey) {
      tokenharborEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('tokenharbor', activeTokenHarborKey, () => resolveTokenHarborModels(activeTokenHarborKey));
    if (piApi && models.length) {
      piApi.registerProvider(
        TOKENHARBOR_PROVIDER,
        tokenharborProviderConfig({ apiKey: activeTokenHarborKey, models })
      );
    }
    refreshedCatalogs.tokenharbor = models;
    tokenharborEntries = tokenharborModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Swap the TokenRouter key while the tab is open. Its free routes rotate the
   * same way Token Harbor's do, so the catalog is re-resolved.
   */
  async function applyTokenRouterKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(TOKENROUTER_PROVIDER);
      } catch {}
    }

    activeTokenRouterKey = nextKey ? String(nextKey).trim() : null;
    if (!activeTokenRouterKey) {
      tokenrouterEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('tokenrouter', activeTokenRouterKey, () => resolveTokenRouterModels(activeTokenRouterKey));
    if (piApi && models.length) {
      piApi.registerProvider(
        TOKENROUTER_PROVIDER,
        tokenrouterProviderConfig({ apiKey: activeTokenRouterKey, models })
      );
    }
    refreshedCatalogs.tokenrouter = models;
    tokenrouterEntries = tokenrouterModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Swap the LLM7 token while the tab is open. Its catalog is public and can
   * change at any time, so it is refetched rather than remembered in the tab.
   */
  async function applyLlm7Key(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(LLM7_PROVIDER);
      } catch {}
    }

    activeLlm7Key = nextKey ? String(nextKey).trim() : null;
    if (!activeLlm7Key) {
      llm7Entries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const catalog = await readNow('llm7', activeLlm7Key, () => fetchLlm7Models({ force: true }), {
      models: [],
      source: 'none',
    });
    const models = tagPlans(catalog.models);
    // The catalog is public, so a failed fetch means an empty list rather than a
    // dead key: register only when there is something to register.
    if (piApi && models.length) {
      piApi.registerProvider(
        LLM7_PROVIDER,
        llm7ProviderConfig({ apiKey: activeLlm7Key, models })
      );
    }
    refreshedCatalogs.llm7 = catalog.error ? fallback(models, catalog.error) : models;
    llm7Entries = llm7ModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Swap the DeepSeek key while the tab is open. Two ids and a balance: a key
   * that reaches neither is unregistered rather than left to fail every turn.
   */
  async function applyDeepSeekKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(DEEPSEEK_PROVIDER);
      } catch {}
    }

    activeDeepseekKey = nextKey ? String(nextKey).trim() : null;
    if (!activeDeepseekKey) {
      deepseekEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('deepseek', activeDeepseekKey, () => resolveDeepSeekModels(activeDeepseekKey));
    if (piApi && models.length) {
      piApi.registerProvider(
        DEEPSEEK_PROVIDER,
        deepseekProviderConfig({ apiKey: activeDeepseekKey, models })
      );
    }
    refreshedCatalogs.deepseek = models;
    deepseekEntries = deepseekModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Swap the Claude key while the tab is open. The live `/v1/models` list decides
   * which families are offered, so a retired one leaves the dropdown instead of
   * failing every turn.
   */
  async function applyAnthropicKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(ANTHROPIC_PROVIDER);
      } catch {}
    }

    activeAnthropicKey = nextKey ? String(nextKey).trim() : null;
    if (!activeAnthropicKey) {
      anthropicEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('anthropic', activeAnthropicKey, () => resolveAnthropicModels(activeAnthropicKey));
    if (piApi && models.length) {
      piApi.registerProvider(
        ANTHROPIC_PROVIDER,
        anthropicProviderConfig({ apiKey: activeAnthropicKey, models })
      );
    }
    refreshedCatalogs.anthropic = models;
    anthropicEntries = anthropicModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Swap the Gemini key while the tab is open. The catalog is the API's own
   * model list, filtered to the ids this key can actually generate with.
   */
  async function applyGoogleKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(GOOGLE_PROVIDER);
      } catch {}
    }

    activeGoogleKey = nextKey ? String(nextKey).trim() : null;
    if (!activeGoogleKey) {
      googleEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('google', activeGoogleKey, () => resolveGoogleModels(activeGoogleKey));
    if (piApi && models.length) {
      piApi.registerProvider(
        GOOGLE_PROVIDER,
        googleProviderConfig({ apiKey: activeGoogleKey, models })
      );
    }
    refreshedCatalogs.google = models;
    googleEntries = googleModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Add or drop the machine's own model after its server was started or stopped
   * in Settings. The port is read now, so switching it on shows the row without
   * reopening the tab.
   */
  function applyLocalChat() {
    const port = localChatPort();
    if (piApi) {
      try {
        piApi.unregisterProvider(LOCAL_CHAT_PROVIDER);
      } catch {}
      if (port) piApi.registerProvider(LOCAL_CHAT_PROVIDER, localChatProviderConfig({ port }));
    }
    return { ok: Boolean(port), port, models: rebuildModelList() };
  }

  /** Swap the z.ai key while the tab is open. */
  async function applyZaiKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(ZAI_PROVIDER);
      } catch {}
    }

    activeZaiKey = nextKey ? String(nextKey).trim() : null;
    if (!activeZaiKey) {
      zaiEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('zai', activeZaiKey, () => resolveZaiModels(activeZaiKey));
    if (piApi && models.length) {
      piApi.registerProvider(ZAI_PROVIDER, zaiProviderConfig({ apiKey: activeZaiKey, models }));
    }
    refreshedCatalogs.zai = models;
    zaiEntries = zaiModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /** Swap the OpenRouter key while the tab is open. */
  async function applyOpenRouterKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(OPENROUTER_PROVIDER);
      } catch {}
    }

    activeOpenRouterKey = nextKey ? String(nextKey).trim() : null;
    if (!activeOpenRouterKey) {
      openrouterEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('openrouter', activeOpenRouterKey, () => resolveOpenRouterModels(activeOpenRouterKey));
    if (piApi && models.length) {
      piApi.registerProvider(
        OPENROUTER_PROVIDER,
        openrouterProviderConfig({ apiKey: activeOpenRouterKey, models })
      );
    }
    refreshedCatalogs.openrouter = models;
    openrouterEntries = openrouterModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /** Swap the Kilo key while the tab is open. */
  async function applyKiloKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(KILO_PROVIDER);
      } catch {}
    }

    activeKiloKey = nextKey ? String(nextKey).trim() : null;
    if (!activeKiloKey) {
      kiloEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('kilo', activeKiloKey, () => resolveKiloModels(activeKiloKey));
    if (piApi && models.length) {
      piApi.registerProvider(KILO_PROVIDER, kiloProviderConfig({ apiKey: activeKiloKey, models }));
    }
    refreshedCatalogs.kilo = models;
    kiloEntries = kiloModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Swap the Cloudflare credential while the tab is open. Both halves change
   * together: a token without its account id points at an endpoint that does not
   * exist, so an empty id unregisters the provider.
   */
  async function applyCloudflareKey(nextKey, nextAccountId) {
    if (piApi) {
      try {
        piApi.unregisterProvider(CLOUDFLARE_PROVIDER);
      } catch {}
    }

    activeCloudflareKey = nextKey ? String(nextKey).trim() : null;
    if (nextAccountId !== undefined) {
      activeCloudflareAccount = nextAccountId ? String(nextAccountId).trim() : null;
    }
    if (!activeCloudflareKey || !activeCloudflareAccount) {
      cloudflareEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('cloudflare', `${activeCloudflareKey}@${activeCloudflareAccount || ''}`, () =>
      resolveCloudflareModels(activeCloudflareKey, activeCloudflareAccount)
    );
    if (piApi && models.length) {
      piApi.registerProvider(
        CLOUDFLARE_PROVIDER,
        cloudflareProviderConfig({
          apiKey: activeCloudflareKey,
          accountId: activeCloudflareAccount,
          models,
        })
      );
    }
    refreshedCatalogs.cloudflare = models;
    cloudflareEntries = cloudflareModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Swap the Mistral key while the tab is open. The catalog is re-resolved so
   * a retired id leaves the dropdown.
   */
  async function applyMistralKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(MISTRAL_PROVIDER);
      } catch {}
    }

    activeMistralKey = nextKey ? String(nextKey).trim() : null;
    if (!activeMistralKey) {
      mistralEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('mistral', activeMistralKey, () => resolveMistralModels(activeMistralKey));
    if (piApi && models.length) {
      piApi.registerProvider(
        MISTRAL_PROVIDER,
        mistralProviderConfig({ apiKey: activeMistralKey, models })
      );
    }
    refreshedCatalogs.mistral = models;
    mistralEntries = mistralModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Swap the OpenAI key while the tab is open. The catalog is the hand list
   * intersected with `/v1/models`, so a retired id leaves the dropdown instead
   * of failing every turn.
   */
  async function applyOpenaiKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(OPENAI_PROVIDER);
      } catch {}
    }

    activeOpenaiKey = nextKey ? String(nextKey).trim() : null;
    if (!activeOpenaiKey) {
      openaiEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('openai', activeOpenaiKey, () => resolveOpenaiModels(activeOpenaiKey));
    if (piApi && models.length) {
      piApi.registerProvider(
        OPENAI_PROVIDER,
        openaiProviderConfig({ apiKey: activeOpenaiKey, models })
      );
    }
    refreshedCatalogs.openai = models;
    openaiEntries = openaiModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Swap the Grok key while the tab is open. The catalog is re-resolved so
   * a retired id leaves the dropdown.
   */
  async function applyGrokKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(GROK_PROVIDER);
      } catch {}
    }

    activeGrokKey = nextKey ? String(nextKey).trim() : null;
    if (!activeGrokKey) {
      grokEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('grok', activeGrokKey, () => resolveGrokModels(activeGrokKey));
    if (piApi && models.length) {
      piApi.registerProvider(
        GROK_PROVIDER,
        grokProviderConfig({ apiKey: activeGrokKey, models })
      );
    }
    refreshedCatalogs.grok = models;
    grokEntries = grokModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Swap the Pollinations key while the tab is open. The catalog is re-resolved
   * so a retired id leaves the dropdown.
   */
  async function applyPollinationsKey(nextKey) {
    if (piApi) {
      try {
        piApi.unregisterProvider(POLLINATIONS_PROVIDER);
      } catch {}
    }

    activePollinationsKey = nextKey ? String(nextKey).trim() : null;
    if (!activePollinationsKey) {
      pollinationsEntries = [];
      return { ok: true, models: rebuildModelList() };
    }

    const models = await readNow('pollinations', activePollinationsKey, () => resolvePollinationsModels(activePollinationsKey));
    if (piApi && models.length) {
      piApi.registerProvider(
        POLLINATIONS_PROVIDER,
        pollinationsProviderConfig({ apiKey: activePollinationsKey, models })
      );
    }
    refreshedCatalogs.pollinations = models;
    pollinationsEntries = pollinationsModelEntries(models);
    return { ok: true, models: rebuildModelList() };
  }

  /**
   * Re-register the free-pi provider after the backend says our version header
   * is too old. The header is resolved per call now (see currentClientVersion),
   * so this exists for the case where a *newer* CLI appeared on disk while the
   * app was open, and for re-reading what the backend just published.
   *
   * Gated on `auth` (we have credentials to send), not on the free plan: the
   * client version is a protocol issue, so it must be fixable even when the
   * free-pi catalog row is not currently selected.
   *
   * Returns the version now in use, or null when nothing changed.
   */
  async function refreshClientVersion() {
    if (!auth || !piApi) return null;
    const before = currentClientVersion();
    const next = await upgradedClientVersion({ baseUrl, sent: before });
    if (!next) return before;
    process.env.FREEPI_CLIENT_VERSION = next;
    try {
      piApi.unregisterProvider(PROVIDER_NAME);
    } catch {}
    // Unregistering first means a throw here leaves the app with no free-pi
    // provider at all, while the caller is told the refresh worked (2026-11-27).
    // So the failure is written down and passed on instead of being swallowed.
    try {
      piApi.registerProvider(
        PROVIDER_NAME,
        buildProviderConfig(baseUrl, auth.jwt, sessionId, freePiModels, PROVIDER_NAME)
      );
    } catch (err) {
      log(`registerProvider after unregister failed: ${err?.message || err}`);
      throw err;
    }
    if (defense.length > 0) {
      try {
        piApi.unregisterProvider(DEFENSE_PROVIDER_NAME);
      } catch {}
      piApi.registerProvider(
        DEFENSE_PROVIDER_NAME,
        buildProviderConfig(baseUrl, auth.jwt, sessionId, defense, DEFENSE_PROVIDER_NAME)
      );
    }
    log(`client version ${before} -> ${next} after upgrade_required`);
    return next;
  }

  /**
   * Re-read every configured provider's catalog, ignoring the ten-minute cache.
   *
   * The cache holds one answer per key for ten minutes, so a refresh that only
   * re-ran the resolvers would hand back the same stale lists. Clearing it first
   * is what makes this an update rather than a repaint.
   *
   * One provider failing must not lose the others: each step is caught on its
   * own and reported, and a provider that could not be read keeps the rows it
   * already had.
   */
  /**
   * Re-read FreePi's own catalog and re-register the provider with it.
   *
   * Every other provider had a step here; FreePi did not, so the row the user
   * actually picks stayed the list it was created with and "update model list"
   * changed everything except the thing that changed upstream (2026-12-14).
   *
   * A read that comes back empty keeps the old rows: a bad round trip must not
   * empty the picker.
   */
  async function refreshFreePiCatalog() {
    if (!auth) return 0;
    const catalog = await cachedCatalog(
      'freepi',
      `${baseUrl}|${auth.jwt}`,
      () => cachedFetchCatalog(baseUrl, auth.jwt),
      { model: undefined, models: undefined },
      CATALOG_TTL_MS,
      { since: refreshSince || Date.now() }
    );
    freePiReadError = catalogFailure(catalog);
    // Nothing was read: the one-row stand-in must not replace the real list.
    if (catalog.models === undefined && catalog.model === undefined) return 0;
    const next = tagPlans(catalogModelsFor(catalog.models, catalog.model));
    if (!next.length) return 0;
    if (piApi) {
      try {
        piApi.unregisterProvider(PROVIDER_NAME);
      } catch {}
      piApi.registerProvider(
        PROVIDER_NAME,
        buildProviderConfig(baseUrl, auth.jwt, sessionId, next, PROVIDER_NAME)
      );
    }
    const nextDefense = tagPlans(defenseModelsFor(catalog.models));
    if (piApi) {
      try {
        piApi.unregisterProvider(DEFENSE_PROVIDER_NAME);
      } catch {}
      if (nextDefense.length) {
        piApi.registerProvider(
          DEFENSE_PROVIDER_NAME,
          buildProviderConfig(baseUrl, auth.jwt, sessionId, nextDefense, DEFENSE_PROVIDER_NAME)
        );
      }
    }
    defense = nextDefense;
    freePiModels = next;
    freePiEntries = freePiEntriesFor(next);
    return next.length;
  }

  async function refreshCatalogs({ since = Date.now(), onProgress = null } = {}) {
    // Nothing is cleared: each step reads anew, and a read that fails keeps what
    // was there. free-pi also keeps its own per-token memory of the catalog.
    refreshSince = since;
    catalogByJwt.clear();
    const steps = [
      ['free-pi', auth, () => refreshFreePiCatalog()],
      ['coarena', activeCoarenaKey, () => applyCoarenaKey(activeCoarenaKey)],
      ['zro', activeZroKey, () => applyZroKey(activeZroKey)],
      ['nvidia', activeNvidiaKey, () => applyNvidiaKey(activeNvidiaKey)],
      ['tokenharbor', activeTokenHarborKey, () => applyTokenHarborKey(activeTokenHarborKey)],
      ['tokenrouter', activeTokenRouterKey, () => applyTokenRouterKey(activeTokenRouterKey)],
      ['llm7', activeLlm7Key, () => applyLlm7Key(activeLlm7Key)],
      ['deepseek', activeDeepseekKey, () => applyDeepSeekKey(activeDeepseekKey)],
      ['anthropic', activeAnthropicKey, () => applyAnthropicKey(activeAnthropicKey)],
      ['google', activeGoogleKey, () => applyGoogleKey(activeGoogleKey)],
      ['zai', activeZaiKey, () => applyZaiKey(activeZaiKey)],
      // No key: the row follows the local server in and out of existence.
      ['local-chat', localChatPort(), () => applyLocalChat()],
      ['openrouter', activeOpenRouterKey, () => applyOpenRouterKey(activeOpenRouterKey)],
      ['kilo', activeKiloKey, () => applyKiloKey(activeKiloKey)],
      ['cloudflare', activeCloudflareKey, () => applyCloudflareKey(activeCloudflareKey)],
      ['mistral', activeMistralKey, () => applyMistralKey(activeMistralKey)],
      ['grok', activeGrokKey, () => applyGrokKey(activeGrokKey)],
      ['pollinations', activePollinationsKey, () => applyPollinationsKey(activePollinationsKey)],
      ['openai', activeOpenaiKey, () => applyOpenaiKey(activeOpenaiKey)],
    ];

    // All at once: they are independent, and one slow provider used to hold up
    // every one behind it. `onProgress` says which ones are still reading.
    const active = steps.filter(([, key]) => key);
    const reading = new Set();
    let finished = 0;
    const tell = () => onProgress?.({ total: active.length, done: finished, active: [...reading] });
    tell();
    const results = await Promise.all(
      active.map(async ([name, , run]) => {
        reading.add(name);
        tell();
        try {
          await run();
          // Answered, but not from the provider: say which and why.
          const why = name === 'free-pi' ? freePiReadError : refreshedCatalogs[name]?.stale;
          if (!why) return null;
          const kept = String(why).endsWith(KEPT_LAST);
          return { provider: name, error: String(why).replace(KEPT_LAST, ''), kept };
        } catch (err) {
          return { provider: name, error: err instanceof Error ? err.message : String(err) };
        } finally {
          reading.delete(name);
          finished += 1;
          tell();
        }
      })
    );
    refreshSince = 0;
    const errors = results.filter(Boolean);

    rebuildModelList();
    const counts = {};
    for (const entry of modelList) {
      counts[entry.provider] = (counts[entry.provider] || 0) + 1;
    }
    return { ok: errors.length === 0, counts, hidden: hiddenCounts, errors, models: modelList };
  }

  /** Saved results for the keys saved now: `{ "provider||id": { ok, at, error? } }`. */
  function probeStatus() {
    return probeStore ? probeStore.status((provider) => providerApiKeysNow()[provider] || '') : {};
  }

  /** How many models the check would send to, read without any network call. */
  async function previewModels() {
    if (!services?.modelRuntime) return { models: 0, providers: 0 };
    const models = await services.modelRuntime.getAvailable();
    return { models: models.length, providers: new Set(models.map((m) => m.provider)).size };
  }

  /**
   * One small request to each model the key can call, a few at a time. Each
   * result is saved as it lands, so a check that is stopped keeps what it has.
   */
  async function probeModels({ onProgress = null } = {}) {
    if (!services?.modelRuntime) throw new Error('The models are not ready yet. Try again in a moment.');
    const keys = providerApiKeysNow();
    const models = await services.modelRuntime.getAvailable();
    const rows = await runProbes({
      runtime: services.modelRuntime,
      models,
      keyFor: (p) => keys[p] || '',
      onResult: (row) => probeStore?.record([row]),
      onProgress,
    });
    const ok = rows.filter((row) => row.ok).length;
    return { tested: rows.length, ok, failed: rows.length - ok, status: probeStatus() };
  }

  return {
    session,
    services,
    refreshClientVersion,
    refreshCatalogs,
    previewModels,
    probeModels,
    probeStatus,
    // Getter: a live key swap rebuilds this list inside the same handle.
    get modelList() {
      return modelList;
    },
    auth,
    baseUrl,
    /** Catalog source for this session: live | cache | fallback | none. */
    coarenaSource: coarenaCatalog.source,
    get modelFallback() {
      return currentModelFallback();
    },
    applyCoarenaKey,
    /**
     * Learn the free-tier list from a 402 refusal and re-label the picker. The
     * registered provider is untouched: same ids, different tag.
     */
    applyCoarenaFreeTier(names) {
      const res = setCoarenaFreeTier(names);
      if (!plan.coarena) return { changed: res.changed, models: null };
      coarenaModels = tagPlans(retagModels(coarenaModels));
      coarenaEntries = coarenaModelEntries(coarenaModels);
      return { changed: res.changed, models: rebuildModelList() };
    },
    applyZroKey,
    applyNvidiaKey,
    applyTokenHarborKey,
    applyTokenRouterKey,
    applyLlm7Key,
    applyDeepSeekKey,
    applyAnthropicKey,
    applyGoogleKey,
    applyZaiKey,
    applyLocalChat,
    applyOpenRouterKey,
    applyKiloKey,
    applyCloudflareKey,
    applyMistralKey,
    applyGrokKey,
    applyPollinationsKey,
    applyOpenaiKey,
    /** Fetch and show a fresh banner ad without starting a new turn. */
    rotateAd: () => ads.rotateAd(),

    /** Active tool names, so the UI can show what the agent can reach. */
    toolNames: () => {
      try {
        return session.getActiveToolNames();
      } catch {
        return [];
      }
    },

    /** Token/context accounting for the meter under the composer. */
    stats: () => {
      try {
        const stats = session.getSessionStats();
        return {
          tokens: stats.tokens,
          context: session.getContextUsage?.() || stats.contextUsage || null,
          userMessages: stats.userMessages,
          toolCalls: stats.toolCalls,
        };
      } catch {
        return null;
      }
    },

    /**
     * Step back one user message. Mirrors `/undo` in the CLI: the branch stays in
     * the session file, so redo can walk back onto it.
     */
    async undo() {
      if (session.isStreaming || session.isCompacting) return { ok: false, reason: 'busy' };
      const users = session.getUserMessagesForForking();
      if (!users.length) return { ok: false, reason: 'empty' };
      const last = users[users.length - 1];
      const entry = session.sessionManager.getEntry(last.entryId);
      if (!entry) return { ok: false, reason: 'missing' };
      if (!entry.parentId) {
        // First user message: go back to before it existed.
        session.sessionManager.resetLeaf();
        session.refreshContext();
      } else {
        await session.navigateTree(entry.parentId, { summarize: false });
      }
      return { ok: true, text: last.text, entryId: last.entryId };
    },

    /** Walk forward onto a branch that undo left behind. */
    async redo(entryId) {
      if (session.isStreaming || session.isCompacting) return { ok: false, reason: 'busy' };
      if (!entryId || !session.sessionManager.getEntry(entryId)) return { ok: false, reason: 'missing' };
      await session.navigateTree(entryId, { summarize: false });
      return { ok: true };
    },

    /** `/compact`: summarize the conversation to free context (costs one turn). */
    async compact(customInstructions) {
      if (session.isStreaming || session.isCompacting) return { ok: false, reason: 'busy' };
      const result = await session.compact(customInstructions || undefined);
      return { ok: true, result };
    },

    /** `/export`: write the conversation to an HTML file and return its path. */
    async exportHtml() {
      const file = await session.exportToHtml();
      return { ok: Boolean(file), path: file || null };
    },

    /** `!command`: run a shell command in the workspace; output joins the session. */
    async bash(command, onChunk, options) {
      return session.executeBash(command, onChunk, options || {});
    },

    thinking: () => ({
      supported: Boolean(session.supportsThinking?.()),
      level: session.thinkingLevel,
      levels: (() => {
        try {
          return session.getAvailableThinkingLevels();
        } catch {
          return [];
        }
      })(),
    }),

    setThinking(level) {
      session.setThinkingLevel(level);
      return session.thinkingLevel;
    },

    /**
     * Let a session that is already open see skills that appeared after it
     * started. `/skill` rescans on every open, but `/skill:name` expands against
     * this session's own list — without this, a skill installed a minute ago
     * would be listed by the menu and then sent to the model as literal text.
     *
     * `extendResources` merges the folders and re-reads them; it does not touch
     * extensions, so a running turn is not disturbed. Returns how many skills
     * the session can see now, which nothing depends on but is useful in a log.
     */
    refreshSkills(paths) {
      const skillPaths = (Array.isArray(paths) ? paths : [])
        .filter((dir) => typeof dir === 'string' && dir.trim())
        .map((dir) => ({ path: dir, metadata: { source: 'app', scope: 'user', origin: 'top-level' } }));
      if (!skillPaths.length) return 0;
      try {
        session.resourceLoader.extendResources({ skillPaths });
        return session.resourceLoader.getSkills().skills.length;
      } catch (err) {
        log(`skill reload failed: ${err instanceof Error ? err.message : String(err)}`);
        return 0;
      }
    },

    todoItems: () => todoState.items,

    async setModel(provider, modelId) {
      // getAvailable() is async in pi 1.2 — it resolves to readonly Model<Api>[].
      const available = await services.modelRuntime.getAvailable();
      const model = available.find((m) => m.provider === provider && m.id === modelId);
      if (!model) {
        const known = available.map((m) => `${m.provider}/${m.id}`).slice(0, 12).join(', ');
        throw new Error(`model not found: ${provider}/${modelId}. Available: ${known}`);
      }
      await session.setModel(model);
      return { provider: model.provider, id: model.id, name: model.name };
    },
    /** Freeze the agent after the step in flight; the next tool call waits. */
    pause: () => pauseGate.pause(),
    /** Let a paused agent take its next step. */
    resume: () => pauseGate.resume(),
    paused: () => pauseGate.isPaused(),
    /** The helper picker: the providers a helper may use here, with their models. */
    async helperOptions() {
      if (!helpers) return { providers: [] };
      const available = await services.modelRuntime.getAvailable();
      return {
        providers: helpers
          .providers()
          .map((id) => ({ id, models: available.filter((m) => m.provider === id).map((m) => m.id) }))
          .filter((p) => p.models.length),
      };
    },
    /** Stop goes to the helpers too: they run outside the main turn. */
    abortHelpers: () => helpers?.abortAll(),
    dispose() {
      helpers?.abortAll();
      try {
        session.dispose();
      } catch {}
    },
  };
}

/* ---------------------- browser tools the app answers itself ----------------------
 * These have no browser-bridge command, so they must never be added to
 * BROWSER_TOOLS: that catalogue is what the registration loop forwards to
 * Chrome, and a spec without a real command would fail there.
 */

/** One ref table per tab, from that tab's most recent snapshot. */
const browserRefTables = createRefTables();

const BROWSER_LOCAL_TOOLS = {
  browser_find: { write: false },
};

const BROWSER_LOCAL_TOOL_DOCS = {
  browser_find: {
    description:
      'Search the last snapshot for an element, by the text it shows or by an exact ref. Read-only and cheap: use it when the snapshot was truncated, or when you know what a control says but not where it is.',
    snippet: 'Search the last page snapshot',
    props: {
      tab: { type: 'integer' },
      text: { type: 'string', description: 'Text the element shows' },
      ref: { type: 'string', description: 'An exact ref from the last snapshot' },
      max: { type: 'integer', description: 'Largest number of matches (default 20)' },
    },
  },
};

function browserLocalToolNames() {
  return Object.keys(BROWSER_LOCAL_TOOLS);
}

/**
 * Every browser tool name, bridge-backed and app-side.
 *
 * The session's `tools` option is an allow-list, not an addition: a registered
 * tool that is not named here is never declared to the model. The browser tools
 * were registered but omitted from that list for a while, which is why the agent
 * could not see a browser at all and answered "you didn't include a link".
 */
function allBrowserToolNames() {
  return [...Object.keys(BROWSER_TOOLS), ...browserLocalToolNames()];
}

function browserLocalGuardedTools() {
  return browserLocalToolNames().filter((name) => BROWSER_LOCAL_TOOLS[name].write);
}

/** The app-side specs, shaped like `browserToolSpecs()` but carrying no `cmd`. */
function browserLocalToolSpecs() {
  return browserLocalToolNames().map((name) => {
    const doc = BROWSER_LOCAL_TOOL_DOCS[name] || {};
    return {
      name,
      local: true,
      write: BROWSER_LOCAL_TOOLS[name].write,
      description: doc.description || name,
      promptSnippet: doc.snippet || name,
      parameters: { type: 'object', properties: doc.props || {} },
    };
  });
}

/** A tab's refs stop being valid the moment the page changes again. */
function clearSnapshotTable(tabId) {
  browserRefTables.clear(tabId);
}

/* --------------------------- desktop control tools ---------------------------
 *
 * The agent looks at the user's own desktop and presses one element at a time. The tools are dumb on purpose: whether this is allowed at all is decided
 * in the main process (`systemBridge`), so the same switch covers the model, the
 * audit log and the stop hotkey.
 */
/** Windows and Linux are the two the app ships on; the prompt says which one. */
const DESKTOP_LABEL = process.platform === 'win32' ? 'Windows desktop' : 'Linux desktop';

const SYSTEM_TOOLS = {
  system_windows: {
    cmd: 'windows',
    write: false,
    description:
      `List the windows open on the user's own computer (${DESKTOP_LABEL}). Call this first: system_snapshot needs the app number it returns.`,
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  system_snapshot: {
    cmd: 'snapshot',
    write: false,
    description:
      'Read one open window into refs: role, name, whether it can be clicked or typed into. The ref is what system_act accepts.',
    parameters: {
      type: 'object',
      properties: {
        app: { type: 'number', description: 'Application number from system_windows (default 0).' },
        window: {
          type: 'string',
          description:
            'The handle from system_windows. Prefer it over app when you will come back to this window: app numbers shift whenever a window opens or closes, and the wrong number types into the wrong application.',
        },
        maxNodes: { type: 'number', description: 'How many elements to return (default 250).' },
      },
      additionalProperties: false,
    },
  },
  system_screenshot: {
    cmd: 'screenshot',
    write: false,
    description:
      'A picture of one window from system_windows, so layout and "did that really appear" can be seen instead of guessed. On Windows any window can be photographed, even one that is covered. Leave app and window out to photograph the window in front. On Linux only the NTAPI window unless the session is X11; Wayland refuses and says so.',
    parameters: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['window', 'screen'],
          description:
            '"screen" photographs the whole desktop - the one to ask for when the thing you need to see is not one window, or you do not know which window it is. The desktop may ask the user to allow it, and the answer can be a refusal.',
        },
        app: { type: 'number', description: 'The app number from system_windows, if you are checking that it is this one.' },
        window: {
          type: 'string',
          description:
            'The handle from system_windows. Prefer it over app when you will come back to this window: app numbers shift whenever a window opens or closes, and the wrong number types into the wrong application.',
        },
      },
      additionalProperties: false,
    },
  },
  system_focus: {
    cmd: 'focus',
    write: false,
    description:
      'Bring one window from system_windows to the front. system_keys, system_type and system_click_at do this for you; call it on its own only to look at a window before snapshotting it.',
    parameters: {
      type: 'object',
      properties: {
        app: { type: 'number', description: 'The app number from system_windows.' },
        window: {
          type: 'string',
          description:
            'The handle from system_windows. Prefer it over app when you will come back to this window: app numbers shift whenever a window opens or closes.',
        },
      },
      additionalProperties: false,
    },
  },
  system_launch: {
    cmd: 'launch',
    write: true,
    description:
      'Start a program, open a document, or open a url on the user\'s own computer, then return the window that appeared. Give an absolute path (C:\\Windows\\notepad.exe, a .docx file) or a url.',
    parameters: {
      type: 'object',
      properties: { target: { type: 'string', description: 'An executable, a file path, or a url.' } },
      required: ['target'],
      additionalProperties: false,
    },
  },
  system_keys: {
    cmd: 'keys',
    write: true,
    description:
      'Press a shortcut in one window, after bringing it to the front: ctrl+s, alt+f4, ctrl+shift+t, enter, tab, f5. This is how to drive an app that publishes no buttons. Leave app and window out to use the window in front — the reply names the window it pressed in, and never this application. Ask only for shortcuts you mean; this is the user\'s own keyboard.',
    parameters: {
      type: 'object',
      properties: {
        app: { type: 'number', description: 'The app number from system_windows.' },
        window: {
          type: 'string',
          description:
            'The handle from system_windows. Prefer it over app when you will come back to this window: app numbers shift whenever a window opens or closes, and the wrong number types into the wrong application.',
        },
        keys: { type: 'string', description: 'A combination such as ctrl+s, or a single key such as enter.' },
      },
      required: ['keys'],
      additionalProperties: false,
    },
  },
  system_type: {
    cmd: 'type',
    write: true,
    description:
      'Type text into whatever has focus in one window, character by character. Use it when system_act with settext answers NO_VALUE_PATTERN, or when a field only reacts to real keystrokes. Leave app and window out to type into the window in front (never this application): the result names the window and says whether the text really arrived.',
    parameters: {
      type: 'object',
      properties: {
        app: { type: 'number', description: 'The app number from system_windows.' },
        window: {
          type: 'string',
          description:
            'The handle from system_windows. Prefer it over app when you will come back to this window: app numbers shift whenever a window opens or closes, and the wrong number types into the wrong application.',
        },
        text: { type: 'string', description: 'The text to type.' },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  system_click_at: {
    cmd: 'clickat',
    write: true,
    description:
      'Click a screen position inside one window — for a control that exposes no accessibility action (a canvas, a map, a drawing tool). Take the coordinates from a snapshot node\'s bounds so the click lands on something you have seen. Refuses any point outside the window.',
    parameters: {
      type: 'object',
      properties: {
        app: { type: 'number', description: 'The app number from system_windows.' },
        window: {
          type: 'string',
          description:
            'The handle from system_windows. Prefer it over app when you will come back to this window: app numbers shift whenever a window opens or closes, and the wrong number types into the wrong application.',
        },
        x: { type: 'number', description: 'Screen x, as snapshot bounds report it.' },
        y: { type: 'number', description: 'Screen y, as snapshot bounds report it.' },
        button: { type: 'string', enum: ['left', 'right'] },
      },
      required: ['x', 'y'],
      additionalProperties: false,
    },
  },
  system_scroll: {
    cmd: 'scroll',
    write: true,
    description:
      'Wheel over the middle of a window: positive scrolls down, negative scrolls up. Snapshot again afterwards, since what is on screen has changed.',
    parameters: {
      type: 'object',
      properties: {
        app: { type: 'number', description: 'The app number from system_windows.' },
        window: {
          type: 'string',
          description:
            'The handle from system_windows. Prefer it over app when you will come back to this window: app numbers shift whenever a window opens or closes, and the wrong number types into the wrong application.',
        },
        notches: { type: 'number', description: 'How many wheel notches (default 3).' },
      },
      additionalProperties: false,
    },
  },
  system_act: {
    cmd: 'act',
    write: true,
    description:
      'Act on one element from the last snapshot: click invokes it, settext replaces a field. Snapshot again afterwards.',
    parameters: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'The ref of the element, exactly as the snapshot printed it.' },
        action: { type: 'string', enum: ['click', 'settext'] },
        text: { type: 'string', description: 'The text for settext.' },
      },
      required: ['ref'],
      additionalProperties: false,
    },
  },
  system_drag: {
    cmd: 'drag',
    write: true,
    description:
      'Press the pointer at one screen position, move it to another and release - a slider, a selection box, a file being dropped, a stroke on a canvas. Take both points from snapshot bounds so the drag lands on something you have seen. Snapshot again afterwards: what was under the pointer has changed.',
    parameters: {
      type: 'object',
      properties: {
        app: { type: 'number', description: 'The app number from system_windows.' },
        x: { type: 'number', description: 'Where the press starts, in screen coordinates.' },
        y: { type: 'number', description: 'Where the press starts, in screen coordinates.' },
        toX: { type: 'number', description: 'Where the pointer is released.' },
        toY: { type: 'number', description: 'Where the pointer is released.' },
        button: { type: 'string', enum: ['left', 'right'] },
        steps: { type: 'number', description: 'How many points the pointer travels through (default 8).' },
      },
      required: ['x', 'y', 'toX', 'toY'],
      additionalProperties: false,
    },
  },
};

function systemToolSpecs() {
  return Object.keys(SYSTEM_TOOLS).map((name) => ({ name, ...SYSTEM_TOOLS[name] }));
}

function systemGuardedTools() {
  return Object.keys(SYSTEM_TOOLS).filter((name) => SYSTEM_TOOLS[name].write);
}

/**
 * The picture itself when the model has eyes, the file when it does not.
 *
 * A data URI in a text block would be hundreds of kilobytes of base64 in the
 * transcript and unreadable to a text-only model, so the two cases take different
 * routes — the same rule the browser screenshot already follows.
 */
async function systemScreenshotContent(result, { imagesDir, cwd, canSeeImages }) {
  const meta = `Screenshot of ${result.title || 'the window'} (${result.width}×${result.height}).`;
  // The picture goes to disk either way: a model that can see it wants the
  // image, and one that cannot needs a path to hand to look_at_image.
  let rel = '';
  try {
    const dirAbs = path.isAbsolute(imagesDir) ? imagesDir : path.join(cwd, imagesDir);
    await fs.promises.mkdir(dirAbs, { recursive: true });
    rel = path.join(imagesDir, `desktop-${Math.random().toString(16).slice(2, 8)}.png`);
    // What the app was started in is not always the folder the agent reads,
    // and a relative path is then a path to nothing: say where the file is.
    if (rel && !path.isAbsolute(rel)) rel = path.join(cwd, rel);
    await fs.promises.writeFile(path.isAbsolute(rel) ? rel : path.join(cwd, rel), Buffer.from(result.data || '', 'base64'));
  } catch (err) {
    if (!canSeeImages || !result.data) {
      return {
        content: [{ type: 'text', text: `Could not save the screenshot: ${err.message}` }],
        details: { ok: false },
      };
    }
  }
  if (canSeeImages && result.data) {
    return {
      content: [
        { type: 'image', data: result.data, mimeType: result.mimeType || 'image/png' },
        { type: 'text', text: rel ? `${meta} Saved to ${rel}.` : meta },
      ],
      details: { ok: true, path: rel, width: result.width, height: result.height },
    };
  }
  return {
    content: [
      {
        type: 'text',
        text: `${meta} Saved to ${rel} — this model cannot see images: call look_at_image with this path and a specific question and a vision model will look for you. The desktop tools work for every model; it is only the seeing that needs a hand.`,
      },
    ],
    details: { ok: true, path: rel, width: result.width, height: result.height },
  };
}

/** One line per element, ref first so it is what the eye lands on. */
/**
 * The model this turn is talking to.
 *
 * The tool context does not always carry it: the accessibility tools receive a
 * ctx whose `getModel()` answers nothing, and comparing that silence against
 * "can see images" told a vision model "this model cannot see images" for every
 * screenshot it asked for. The session's own model is the same model, so it
 * answers when the context does not.
 */
function sessionModel(ctx, session) {
  try {
    const live = ctx && typeof ctx.getModel === 'function' ? ctx.getModel() : null;
    if (live) return live;
  } catch {
    /* a ctx that cannot answer is the reason the fallback exists */
  }
  return (session && session.model) || null;
}

/** Whether that model takes image parts. */
function modelSeesImages(model) {
  return Boolean(model && Array.isArray(model.input) && model.input.includes('image'));
}

function formatSystemSnapshot(result) {
  const nodes = (result && result.nodes) || [];
  const lines = nodes.map((node) => {
    const parts = [node.ref, node.role];
    if (node.name) parts.push(JSON.stringify(node.name));
    const marks = [];
    if (node.actions && node.actions.length) marks.push(`click:${node.actions.join('|')}`);
    if (node.editable) marks.push('editable');
    return parts.join(' ') + (marks.length ? `  {${marks.join(', ')}}` : '');
  });
  const bHandle = result && result.handle && String(result.handle) !== '0' ? ` (window ${result.handle})` : '';
  const out = [`${(result && result.appName) || 'app'}${bHandle} — ${nodes.length} element(s)`, ...lines];
  /*
   * A near-empty tree is not an empty window. Chrome keeps web pages out of the
   * desktop accessibility tree, and many Electron apps expose little more than
   * their frame; an agent that only sees "3 elements" used to conclude the window
   * could not be worked and gave up (2026-11-27, a YouTube Studio tab).
   */
  if (nodes.length <= 8) {
    const name = String((result && result.appName) || '');
    if (/chrome|chromium|brave|edge|vivaldi|opera|firefox/i.test(name)) {
      out.push(
        '',
        'Note: a browser keeps the web page itself out of the desktop accessibility tree. For anything inside a web page use the browser_* tools (browser control: browser_find_tab, browser_snapshot, browser_click). For the browser\'s own frame, use system_screenshot with scope "screen" and system_click_at.'
      );
    } else {
      out.push(
        '',
        'Note: this window exposes almost nothing to accessibility. Look at it with system_screenshot (scope "screen" if the window cannot be captured alone) and act by position with system_click_at / system_type.'
      );
    }
  }
  return out.join('\n');
}

function formatSystemWindows(result) {
  const windows = (result && result.windows) || [];
  if (!windows.length) return 'No windows are open.';
  return windows
    .map((win) => {
      const handle = win.handle !== undefined && win.handle !== null && String(win.handle) !== '0' ? ` (window ${win.handle})` : '';
      // Where the window is: system_click_at takes screen coordinates, so the
      // numbers to aim at travel with the row instead of being guessed.
      const b = win.bounds;
      const at = b && Number.isFinite(Number(b.w)) && Number(b.w) > 0
        ? ` [${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}×${Math.round(b.h)}]`
        : '';
      const mini = win.minimised ? ' [minimised - focus it first]' : '';
      return `${win.app} · ${win.appName || 'app'} — ${win.title || '(untitled)'}${handle}${at}${mini}`;
    })
    .join('\n');
}

/**
 * Built-in tools that always ask first: shell/file writes plus the browser
 * commands that change a page. Read-only browser commands never prompt.
 */
const DEFAULT_GUARDED_TOOLS = [
  'bash',
  'edit',
  'write',
  ...browserGuardedTools(),
  ...browserLocalGuardedTools(),
  ...systemGuardedTools(),
];

/* --------------------------- browser control tools ---------------------------
 * The agent drives the user's own Chrome through a companion extension. Read
 * commands (tabs/read/screenshot/wait/scroll) run freely; everything that
 * changes the page goes through the approval dialog, which is why those names
 * are in DEFAULT_GUARDED_TOOLS.
 */

/** One-line docs per browser tool, kept next to the command they map to. */
const BROWSER_TOOL_DOCS = {
  browser_tabs: {
    description:
      "List the tabs open in the active browser engine, or focus one. The engine is either NTAPI's own built-in browser window or the user's Google Chrome through the companion extension they installed. An empty list usually means the extension is not connected when using Chrome mode. Read-only.",
    snippet: 'List or focus the open browser tabs',
    props: { tab: { type: 'integer', description: 'Tab id to focus' }, focus: { type: 'boolean' } },
  },
  browser_find_tab: {
    description:
      'Find the open tab whose URL or title contains `match`, and get its id. Use this instead of scanning browser_tabs when a task names a site ("the TikTok upload page", "facebook"). It returns the ids too, so you can name the tab in the next call.',
    snippet: 'Find the tab whose url or title matches',
    props: {
      match: { type: 'string', description: 'Text to look for in the url or title, e.g. "tiktok"' },
      limit: { type: 'integer', description: 'Largest number of rows to answer with (default all)' },
    },
  },
  browser_read: {
    description:
      'Read the visible text of the current page (or of one element). Read-only. Use this before clicking so you know what is on screen.',
    snippet: 'Read the text of the current page',
    props: {
      tab: { type: 'integer' },
      selector: { type: 'string', description: 'CSS selector to read only part of the page' },
      maxChars: { type: 'integer', description: 'Truncate the text (default 8000)' },
    },
  },
  browser_snapshot: {
    description:
      'Take a structural snapshot of the page: every element you can act on, each with a ref. Read-only, and the thing to do before acting — click, type and fill by `ref` instead of guessing a CSS selector. Returns at most a few hundred elements; use browser_find when it is cut short.',
    snippet: 'Read the page structure and its element refs',
    props: {
      tab: { type: 'integer' },
      maxNodes: { type: 'integer', description: 'Largest number of elements to show (default 300)' },
    },
  },
  browser_find: {
    description:
      'Search the last snapshot for an element, by the text it shows or by an exact ref. Read-only and cheap: use it when the snapshot was truncated, or when you know what a control says but not where it is.',
    snippet: 'Search the last page snapshot',
    props: {
      tab: { type: 'integer' },
      text: { type: 'string', description: 'Text the element shows' },
      ref: { type: 'string', description: 'An exact ref from the last snapshot' },
      max: { type: 'integer', description: 'Largest number of matches (default 20)' },
    },
  },
  browser_screenshot: {
    description:
      'Take a PNG screenshot of the current tab. Works on background tabs. Use when layout matters or the text alone is not enough.',
    snippet: 'Screenshot the current page',
    props: { tab: { type: 'integer' }, fullPage: { type: 'boolean', description: 'Capture the whole page' } },
  },
  browser_wait: {
    description: 'Wait until a selector or a piece of text appears on the page. Read-only.',
    snippet: 'Wait for the page to show something',
    props: {
      tab: { type: 'integer' },
      ref: { type: 'string', description: 'A ref from the last snapshot' },
      selector: { type: 'string' },
      text: { type: 'string' },
      timeoutMs: { type: 'integer', description: 'Default 10000' },
    },
  },
  browser_scroll: {
    description: 'Scroll the page by a number of pixels.',
    snippet: 'Scroll the current page',
    props: {
      tab: { type: 'integer' },
      ref: { type: 'string', description: 'Scroll this element into view first' },
      dy: { type: 'integer', description: 'Pixels to scroll, default 600' },
    },
  },
  browser_open: {
    description:
      "Open a URL in a new tab of the active browser engine, usable straight away. In NTAPI browser mode this opens the app's own browser window with its separate profile; in Chrome extension mode it opens a tab in the user's own Chrome (already signed in). Each call opens a new tab: it never reuses one.",
    snippet: 'Open a URL in the active browser',
    required: ['url'],
    props: {
      url: { type: 'string' },
      foreground: { type: 'boolean', description: 'Bring the tab to the front' },
    },
  },
  browser_upload: {
    description:
      'Attach local files to a file input — the step that uploads a video or an image. ' +
      'Pass absolute paths in `files`; that alone is enough on Facebook and most sites, because a hidden `input type=file` is found and filled without a ref — shadow DOM and iframes included. ' +
      'On pages that only create the input when their upload button is pressed (TikTok), also pass `text` (the button label) or `selector`: the bridge presses it with a real user gesture and answers the file picker itself. ' +
      'Call this directly instead of clicking an upload button with browser_click first. If a click did open a file picker, it is intercepted and held for this call, and browser_upload fills it. ' +
      'Never ask the user to click the upload button for you — this cannot fail for lack of a gesture. ' +
      'A page can never fill its own file input, but this does not need the page to cooperate. ' +
      'The page then continues on its own; keep going with snapshot/click/wait for the rest of the form. Asks the user for approval, since it reads a file from disk.',
    snippet: 'Choose files for a file input',
    required: ['files'],
    props: {
      tab: { type: 'integer' },
      ref: { type: 'string', description: 'The file input, from the snapshot' },
      selector: { type: 'string', description: 'CSS selector, or the upload button to press when there is no input yet' },
      text: { type: 'string', description: 'Visible text of the upload button, for pages that build the input on click' },
      files: {
        type: 'array',
        description: 'Absolute paths of the files to attach (at most 5)',
        items: { type: 'string' },
      },
    },
  },
  browser_goto: {
    description: "Navigate a tab to a URL.",
    snippet: 'Navigate the current tab',
    required: ['url'],
    props: { tab: { type: 'integer' }, url: { type: 'string' } },
  },
  browser_download: {
    description:
      "Save a file the page offers into the chat's downloads folder. Give `url` of the file, or the `ref`, `selector` or `text` of the link or button that starts the download (from browser_snapshot). It runs in the page with the active browser's sign-in, so a file behind a login works when using Chrome. It waits until the browser has the whole file, which can take minutes for a video. The person approves each download first.",
    snippet: 'Download a file the page offers',
    props: {
      tab: { type: 'integer' },
      url: { type: 'string', description: 'Absolute URL of the file, when no link has to be pressed' },
      ref: { type: 'string', description: 'The link or button that starts the download, from the snapshot' },
      selector: { type: 'string', description: 'CSS selector of that link or button' },
      text: { type: 'string', description: 'Visible text of that link or button' },
    },
  },
  browser_click: {
    description:
      'Click an element on the page. Give a `ref` from browser_snapshot, a CSS selector, visible text, or x/y coordinates. `double: true` double-clicks, `button: "right"` right-clicks. Works in a background tab. Asks the user for approval. The result reports whether the page changed; if no change was detected, read the fresh snapshot before clicking again. For upload buttons use browser_upload instead of clicking them.',
    snippet: 'Click something on the page',
    props: {
      tab: { type: 'integer' },
      ref: { type: 'string', description: 'A ref from the last snapshot (preferred)' },
      selector: { type: 'string' },
      text: { type: 'string', description: 'Visible text of the element to click' },
      x: { type: 'number' },
      y: { type: 'number' },
      double: { type: 'boolean', description: 'Double-click' },
      button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button (default left)' },
    },
  },
  browser_hover: {
    description:
      'Move the pointer over an element — what opens a menu or tooltip that only appears on hover. Snapshot again afterwards: the menu items are then in the snapshot and can be clicked.',
    snippet: 'Hover over an element',
    props: {
      tab: { type: 'integer' },
      ref: { type: 'string', description: 'A ref from the last snapshot (preferred)' },
      selector: { type: 'string' },
      text: { type: 'string' },
      x: { type: 'number' },
      y: { type: 'number' },
    },
  },
  browser_drag: {
    description: 'Drag one element onto another (drag-and-drop lists, upload drop zones, kanban cards). Asks for approval.',
    snippet: 'Drag an element onto another',
    props: {
      tab: { type: 'integer' },
      ref: { type: 'string', description: 'What to drag (a ref from the last snapshot)' },
      toRef: { type: 'string', description: 'Where to drop it (a ref from the last snapshot)' },
      selector: { type: 'string' },
      toSelector: { type: 'string' },
    },
  },
  browser_navigate: {
    description: 'Go back, go forward, or reload the tab.',
    snippet: 'Back, forward or reload',
    required: ['action'],
    props: {
      tab: { type: 'integer' },
      action: { type: 'string', enum: ['back', 'forward', 'reload'] },
      hard: { type: 'boolean', description: 'Reload without the cache' },
    },
  },
  browser_console: {
    description:
      'Read what the page logged to its console: errors, warnings and messages, plus uncaught exceptions. Use it to find out why a page or a web app you are building misbehaves. Read-only.',
    snippet: 'Read the page console',
    props: {
      tab: { type: 'integer' },
      onlyErrors: { type: 'boolean' },
      pattern: { type: 'string', description: 'Only lines containing this text' },
      limit: { type: 'integer', description: 'Most recent N (default 50)' },
      clear: { type: 'boolean', description: 'Forget what was read' },
    },
  },
  browser_network: {
    description:
      'List the requests the page made since the agent attached: method, URL, status, and failures. Use it to check an API call went out and what it answered. Read-only.',
    snippet: 'Read the page network requests',
    props: {
      tab: { type: 'integer' },
      pattern: { type: 'string', description: 'Only URLs containing this text' },
      onlyFailed: { type: 'boolean', description: 'Only failed or 4xx/5xx requests' },
      limit: { type: 'integer', description: 'Most recent N (default 50)' },
      clear: { type: 'boolean' },
    },
  },
  browser_type: {
    description: 'Type text into an input, as if the user typed it. Asks for approval.',
    snippet: 'Type into a field',
    required: ['text'],
    props: {
      tab: { type: 'integer' },
      ref: { type: 'string', description: 'A ref from the last snapshot (preferred)' },
      selector: { type: 'string' },
      text: { type: 'string' },
      clear: { type: 'boolean', description: 'Clear the field first' },
      submit: { type: 'boolean', description: 'Press Enter afterwards' },
    },
  },
  browser_fill: {
    description:
      'Fill several form fields at once: text boxes get the value typed, a dropdown (select) gets the option whose label or value matches, a checkbox or radio gets "true"/"false". Asks for approval.',
    snippet: 'Fill several form fields',
    required: ['fields'],
    props: {
      tab: { type: 'integer' },
      fields: {
        type: 'array',
        description: 'Fields to fill',
        items: {
          type: 'object',
          properties: {
            ref: { type: 'string', description: 'A ref from the last snapshot (preferred)' },
            selector: { type: 'string' },
            value: { type: 'string' },
          },
        },
      },
    },
  },
  browser_key: {
    description:
      'Press a key or a shortcut in the page: Enter, Tab, Escape, Backspace, Delete, Space, arrows, Home, End, PageUp, PageDown, F1-F12, a single character, or a combination such as Control+a, Shift+Tab, Control+Enter. Asks for approval.',
    snippet: 'Press a key or shortcut',
    props: {
      tab: { type: 'integer' },
      ref: { type: 'string', description: 'Focus this element first (a ref from the last snapshot)' },
      key: { type: 'string', description: 'e.g. "Enter", "PageDown", "Control+k"' },
      repeat: { type: 'integer', description: 'Press it this many times (default 1)' },
    },
  },
  browser_eval: {
    description:
      'Run JavaScript in the page and return its value. Powerful: it can do anything the page can, so it always asks for approval.',
    snippet: 'Run JavaScript in the page',
    required: ['expression'],
    props: { tab: { type: 'integer' }, expression: { type: 'string' } },
  },
  browser_close: {
    description:
      "Close a tab the agent opened, or several at once when tidying up after a job. Only tabs in the agent's own NTAPI group can be closed; the user's own tabs are refused, because closing them is the user's decision. Asks for approval.",
    snippet: 'Close an agent tab',
    props: {
      tab: { type: 'integer' },
      tabs: {
        type: 'array',
        items: { type: 'integer' },
        description: 'Agent-opened tab ids to close together (at most 8)',
      },
    },
  },
};

/** The tool list as data, so it can be tested without a session. */
function browserToolSpecs() {
  return Object.keys(BROWSER_TOOLS).map((name) => {
    const doc = BROWSER_TOOL_DOCS[name] || {};
    const entry = BROWSER_TOOLS[name];
    return {
      name,
      cmd: entry.cmd,
      write: entry.write,
      description: doc.description || name,
      promptSnippet: doc.snippet || name,
      parameters: {
        type: 'object',
        properties: doc.props || {},
        ...(doc.required ? { required: doc.required } : {}),
      },
    };
  });
}

/** How a browser tool result becomes content for the model. */
function browserResultContent(spec, result, imagesDir, canSeeImages) {
  if (spec.cmd === 'screenshot' && result.data) {
    if (canSeeImages) {
      return [
        { type: 'image', data: result.data, mimeType: result.mimeType || 'image/png' },
        { type: 'text', text: `Screenshot attached. ${result.url || ''}` },
      ];
    }
    return null; // the caller saves the PNG and returns a path instead
  }
  if (spec.cmd === 'tabs') {
    const list = (result.tabs || []).map((t) => `- [${t.id}] ${t.title} - ${t.url}`).join('\n');
    return list || 'No tabs are open in the active browser.';
  }
  if (spec.cmd === 'tabs-real') {
    // Without this branch the rows fell through to the "title - url" default,
    // both empty on a tab list, so browser_find_tab answered "Done" whether it
    // had found the tab or not (2026-12-03).
    const rows = (result.tabs || []).map(
      (t) =>
        `- [${t.id}] ${t.title || '(untitled)'} - ${t.url || ''}` +
        `${t.agent ? ' [agent tab]' : ''}`

    );
    return rows.length ? rows.join('\n') : 'No tab matched. Try browser_tabs to see what is open.';
  }
  if (spec.cmd === 'open') {
    // Without the id the model guessed "1" or "2" and every follow-up call was
    // refused NOT_CLAIMED, which it then reported as "Chrome does not work".
    const head = [result.title, result.url].filter(Boolean).join(' - ');
    const idLine = Number.isInteger(result.tabId)
      ? `Opened in tab ${result.tabId}. Pass tab: ${result.tabId} to the next browser_* call.`
      : 'Opened.';
    return `${head}\n${idLine}`.trim();
  }
  if (spec.cmd === 'read') {
    return `${result.title || ''}\n${result.url || ''}

${result.text || ''}`.trim();
  }
  if (Object.prototype.hasOwnProperty.call(result, 'value')) {
    return `${result.title || ''}\n${result.url || ''}

${JSON.stringify(result.value)}`.trim();
  }
  if (spec.cmd === 'dialog') {
    return result.handled ? `Answered the ${result.type} dialog.` : 'No dialog was open on that tab.';
  }
  if (spec.cmd === 'console') {
    const rows = (result.entries || []).map((e) => `[${e.level}] ${e.text}`);
    return rows.length ? `${rows.length} console line(s):\n${rows.join('\n')}` : 'The console is empty (since the agent attached to this tab).';
  }
  if (spec.cmd === 'network') {
    const rows = (result.requests || []).map(
      (r) => `${r.method || 'GET'} ${r.failed ? `FAILED (${r.error})` : r.status ?? '…'} ${r.url}`
    );
    return rows.length ? `${rows.length} request(s):\n${rows.join('\n')}` : 'No requests recorded (the log starts when the agent attaches to the tab).';
  }
  const head = [result.title, result.url].filter(Boolean).join(' - ');
  let detail = result.clicked !== undefined && spec.cmd === 'click'
    ? `${result.button === 'right' ? 'Right-clicked' : result.clickCount > 1 ? 'Double-clicked' : 'Clicked'} ${result.clicked || 'the element'}`
    : result.hovered !== undefined
      ? `Hovering over ${result.hovered || 'the element'} — snapshot again to see what opened`
    : result.dragged !== undefined
      ? `Dragged ${result.dragged || 'the element'} onto ${result.onto || 'the target'}`
    : result.chosen
      ? `Chose "${result.chosen}"`
    : result.filled
      ? `Filled ${result.filled} field(s)${Array.isArray(result.results) && result.results.length ? `: ${result.results.join(', ')}` : ''}`
      : result.waited
        ? `Found after ${result.waited}ms`
        : 'Done';
  if (spec.cmd === 'click' && result.clicked !== undefined) {
    if (result.fileChooserOpened) {
      detail += '\nA file picker was opened and intercepted. Call browser_upload with files to fill it; do not click the upload button again.';
    } else if (result.urlChanged) {
      detail += '\nVerified: the page navigated after the click.';
    } else if (result.changed) {
      detail += '\nVerified: the page changed after the click.';
    } else if (result.outcome === 'event_dispatched_effect_unverified') {
      detail += '\nNo page change was detected after the click (DOM event dispatched only). Check the fresh snapshot/state before clicking again.';
    } else if (Object.prototype.hasOwnProperty.call(result, 'changed')) {
      detail += '\nNo page change was detected after the click. Read the fresh snapshot before deciding; do not click again just because nothing changed immediately.';
    }
  }
  return `${head}
${detail}`.trim();
}

/**
 * Tools that always take an approval prompt: shell/file writes, plus every MCP
 * tool (`mcp__<server>__<tool>`). An MCP server runs with its own privileges and
 * its tool descriptions can carry instructions, so a call it triggers must be as
 * visible as `bash` — never auto-run.
 */
function isGuardedTool(toolName, guarded = DEFAULT_GUARDED_TOOLS) {
  const name = String(toolName || '');
  return guarded.includes(name) || name.startsWith('mcp__');
}

/** `mcp__server__tool` -> `MCP · server / tool` for the approval dialog. */
function mcpToolLabel(toolName) {
  const name = String(toolName || '');
  const parts = name.split('__');
  if (parts[0] !== 'mcp' || parts.length < 3) return name;
  return `MCP \u00b7 ${parts[1]} / ${parts.slice(2).join('__')}`;
}

/**
 * While session services are being built, each `registerProvider` call makes the
 * SDK start its own full model refresh (one per provider, about 21 at startup),
 * and those passes queue behind each other on the main thread. Services then
 * ends with one awaited refresh of its own, so the per-provider ones add nothing
 * to the final state. Measured on Linux: services 675 ms -> 260 ms, and the model
 * list, providers and available models came out identical.
 *
 * Only the registrations made inside that window skip the refresh. A provider
 * added later from Settings still refreshes as before.
 */
let registrationBurst = false;
let registrationBurstPatched = false;
function patchRegistrationBurst(modelRuntimeClass) {
  if (registrationBurstPatched || !modelRuntimeClass) return;
  const proto = modelRuntimeClass.prototype;
  if (typeof proto.registerProvider !== 'function' || typeof proto.refresh !== 'function') return;
  registrationBurstPatched = true;
  const originalRegister = proto.registerProvider;
  const originalRefresh = proto.refresh;
  proto.registerProvider = function registerProviderInBurst(...args) {
    this.__ntapiRegistering = true;
    try {
      return originalRegister.apply(this, args);
    } finally {
      this.__ntapiRegistering = false;
    }
  };
  proto.refresh = function refreshUnlessInBurst(options = {}) {
    if (registrationBurst && this.__ntapiRegistering) {
      return Promise.resolve({ aborted: false, errors: new Map() });
    }
    return originalRefresh.call(this, options);
  };
}

/**
 * Build the `loadConfig` callback `createMcpExtension` expects, reading the
 * app's own `<dir>/mcp.json` in the standard `mcpServers` shape. A missing file
 * just means no servers; a malformed file becomes a reported error, not a crash.
 */
function loadAppMcpConfig(dir) {
  return () => {
    const file = path.join(dir, 'mcp.json');
    const servers = [];
    const errors = [];
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      if (err && err.code !== 'ENOENT') errors.push(`${file}: ${err.message}`);
      return { servers, errors };
    }
    const map = raw && typeof raw === 'object' ? raw.mcpServers : null;
    if (map && typeof map === 'object' && !Array.isArray(map)) {
      for (const [name, config] of Object.entries(map)) {
        if (!config || typeof config !== 'object' || Array.isArray(config)) continue;
        servers.push({ name, config, source: file, scope: 'global' });
      }
    }
    return { servers, errors };
  };
}

module.exports = {
  createNtapiSession,
  // Tests only: the catalog cache, so a restart's saved answers and the hashed
  // ids they are filed under can be checked without a network or an app.
  catalogCacheForTests: { catalogCache, catalogMisses, cachedCatalog, loadCatalogCache, saveCatalogCache },
  realityPolicyExtension,
  realityPolicyRule,
  REALITY_SECTION,
  adsClientFactory: createAdsClient,
  resolveAuth,
  getAgentDir,
  setAgentDir,
  getCredentialsPath,
  resolveBaseUrl,
  saveJwt,
  CLIENT_VERSION: FALLBACK_CLIENT_VERSION,
  currentClientVersion,
  SAFE_TOOLS,
  PROVIDER_NAME,
  isGuardedTool,
  browserToolSpecs,
  allBrowserToolNames,
  SYSTEM_TOOLS,
  systemToolSpecs,
  systemGuardedTools,
  systemScreenshotContent,
  browserLocalToolSpecs,
  clearSnapshotTable,
  browserResultContent,
  DEFAULT_GUARDED_TOOLS,
  mcpToolLabel,
  loadAppMcpConfig,
};
