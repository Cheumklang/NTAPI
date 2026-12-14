/**
 * Provider presentation helpers for NTAPI.
 *
 * Dependency-free and CSP-safe: loaded as a plain classic script before app.js,
 * it exposes pure functions only and never touches the DOM. It is also loadable
 * from Node so the renderer rules can be tested without Electron (see
 * scripts/selftest-provider-ui.js).
 *
 * Any number of providers can be registered in one session: FreePi
 * (`free-pi`, `free-pi-defense`), Coarena, Zro, NVIDIA, Token Harbor, LLM7.io,
 * DeepSeek, Claude, Gemini, z.ai, OpenRouter and Cloudflare. Ads and the FreePi
 * usage meter belong to FreePi; the keyed providers show their own meter
 * instead.
 */
(function (root) {
  'use strict';

  const FREE_PI_PROVIDERS = new Set(['free-pi', 'free-pi-defense']);
  const COARENA_PROVIDER = 'coarena';
  const ZRO_PROVIDER = 'zro';
  const NVIDIA_PROVIDER = 'nvidia';
  const TOKENHARBOR_PROVIDER = 'tokenharbor';
  const TOKENROUTER_PROVIDER = 'tokenrouter';
  const LLM7_PROVIDER = 'llm7';
  const DEEPSEEK_PROVIDER = 'deepseek';
  const ANTHROPIC_PROVIDER = 'anthropic';
  const GOOGLE_PROVIDER = 'google';
  const ZAI_PROVIDER = 'zai';
  const OPENROUTER_PROVIDER = 'openrouter';
  const KILO_PROVIDER = 'kilo';
  const CLOUDFLARE_PROVIDER = 'cloudflare';
  const MISTRAL_PROVIDER = 'mistral';
  const GROK_PROVIDER = 'grok';
  const POLLINATIONS_PROVIDER = 'pollinations';
  const OPENAI_PROVIDER = 'openai';
  const SEPARATOR = ' \u00b7 ';

  /** Bundled marks, resolved relative to the renderer page. */
  const PROVIDER_LOGOS = {
    'free-pi': 'assets/providers/freepi.svg',
    'free-pi-defense': 'assets/providers/freepi.svg',
    coarena: 'assets/providers/coarena.svg',
    zro: 'assets/providers/zro.svg',
    nvidia: 'assets/providers/nvidia.svg',
    tokenharbor: 'assets/providers/tokenharbor.svg',
    tokenrouter: 'assets/providers/tokenrouter.svg',
    llm7: 'assets/providers/llm7.png',
    deepseek: 'assets/providers/deepseek.svg',
    anthropic: 'assets/providers/anthropic.svg',
    google: 'assets/providers/gemini.webp',
    zai: 'assets/providers/zai.svg',
    openrouter: 'assets/providers/openrouter.jpeg',
    kilo: 'assets/providers/kilo.png',
    cloudflare: 'assets/providers/cloudflare.svg',
    mistral: 'assets/providers/mistral.webp',
    grok: 'assets/providers/grok.webp',
    pollinations: 'assets/providers/pollinations.png',
    openai: 'assets/providers/openai.png',
  };

  /** Human-facing provider name; unknown providers pass through unchanged. */
  function providerLabel(provider) {
    // The free lane is FreePi's service (freepi.ai), not part of this app, so
    // it carries the provider's own name. The id stays `free-pi`.
    if (FREE_PI_PROVIDERS.has(provider)) return 'FreePi';
    if (provider === COARENA_PROVIDER) return 'Coarena';
    if (provider === ZRO_PROVIDER) return 'Zro';
    if (provider === NVIDIA_PROVIDER) return 'NVIDIA';
    if (provider === TOKENHARBOR_PROVIDER) return 'Token Harbor';
    if (provider === TOKENROUTER_PROVIDER) return 'TokenRouter';
    if (provider === LLM7_PROVIDER) return 'LLM7.io';
    if (provider === DEEPSEEK_PROVIDER) return 'DeepSeek';
    if (provider === ANTHROPIC_PROVIDER) return 'Claude';
    if (provider === GOOGLE_PROVIDER) return 'Gemini';
    if (provider === ZAI_PROVIDER) return 'z.ai';
    if (provider === OPENROUTER_PROVIDER) return 'OpenRouter';
    if (provider === KILO_PROVIDER) return 'Kilo';
    if (provider === CLOUDFLARE_PROVIDER) return 'Cloudflare';
    if (provider === MISTRAL_PROVIDER) return 'Mistral';
    if (provider === GROK_PROVIDER) return 'Grok';
    if (provider === POLLINATIONS_PROVIDER) return 'Pollinations';
    if (provider === OPENAI_PROVIDER) return 'ChatGPT';
    return String(provider || '');
  }

  /** True for the FreePi provider ids (the ones that carry ads and usage). */
  function isFreePiProvider(provider) {
    return FREE_PI_PROVIDERS.has(provider);
  }

  /** Bundled logo for a provider, relative to index.html; '' when unknown. */
  function providerLogoPath(provider) {
    return PROVIDER_LOGOS[provider] || '';
  }

  /** One letter for an unknown provider, so a group never renders logo-less. */
  function providerInitial(provider) {
    const label = providerLabel(provider);
    return label ? label.slice(0, 1).toUpperCase() : '?';
  }

  /**
   * Group a flat catalog by the name the user sees: one FreePi section for both
   * `free-pi` ids, then Coarena, then Zro. Order follows the catalog, so the
   * default provider stays on top.
   *
   * Each group also carries `sections`, the same models split into the free
   * routes and the ones that spend money. A group with only one kind of route
   * gets a single section, so the caller can render both cases the same way.
   */
  /** Stable A-Z order for model names; ties fall back to the id. */
  // One collator for every comparison: `localeCompare` with options builds a new
  // ICU collator per call, and sorting a 1,000-model catalog that way cost ~50ms
  // on every chat switch.
  const NAME_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  const ID_COLLATOR = new Intl.Collator();
  function byModelName(a, b) {
    const an = String(a?.name || a?.id || '');
    const bn = String(b?.name || b?.id || '');
    return NAME_COLLATOR.compare(an, bn) || ID_COLLATOR.compare(String(a?.id || ''), String(b?.id || ''));
  }

  function groupModelsByProvider(models) {
    const groups = [];
    const byLabel = new Map();
    for (const model of Array.isArray(models) ? models : []) {
      if (!model || !model.id) continue;
      const label = providerLabel(model.provider) || 'Models';
      let group = byLabel.get(label);
      if (!group) {
        group = { label, provider: model.provider, logo: providerLogoPath(model.provider), models: [] };
        byLabel.set(label, group);
        groups.push(group);
      }
      if (!group.logo) group.logo = providerLogoPath(model.provider);
      group.models.push(model);
    }
    // Providers A-Z, and the models inside each provider A-Z, so a long
    // dropdown is scannable instead of following whatever order the catalog
    // returned.
    for (const group of groups) {
      group.models.sort(byModelName);
      group.sections = planSections(group.models);
    }
    groups.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
    return groups;
  }

  /** 'free' | 'paid' for a catalog entry; an entry with no tag counts as free. */
  function modelPlan(model) {
    return model?.plan === 'paid' || model?.plan === 'unknown' ? model.plan : 'free';
  }

  /**
   * Free routes first, then the ones that cost. Empty sections are dropped, so
   * a group that is entirely free yields one section and one heading.
   */
  function planSections(models) {
    const list = Array.isArray(models) ? models : [];
    const free = list.filter((m) => modelPlan(m) === 'free');
    const paid = list.filter((m) => modelPlan(m) === 'paid');
    const unknown = list.filter((m) => modelPlan(m) === 'unknown');
    const sections = [];
    if (free.length) sections.push({ plan: 'free', models: free });
    if (paid.length) sections.push({ plan: 'paid', models: paid });
    if (unknown.length) sections.push({ plan: 'unknown', models: unknown });
    return sections;
  }

  /** One line for a model dropdown option: `Coarena · Claude Fable 5`. */
  function modelOptionLabel(model) {
    const provider = providerLabel(model?.provider);
    const name = model?.name || model?.id || '';
    if (!provider) return String(name);
    return name ? `${provider}${SEPARATOR}${name}` : provider;
  }

  /** Which provider-specific chrome is visible for the active model. */
  function providerChrome(model) {
    const provider = model?.provider;
    if (isFreePiProvider(provider)) return { showAds: true, meter: null };
    if (provider === COARENA_PROVIDER) return { showAds: false, meter: 'coarena' };
    if (provider === ZRO_PROVIDER) return { showAds: false, meter: 'zro' };
    if (provider === NVIDIA_PROVIDER) return { showAds: false, meter: 'nvidia' };
    if (provider === TOKENHARBOR_PROVIDER) return { showAds: false, meter: 'tokenharbor' };
    if (provider === TOKENROUTER_PROVIDER) return { showAds: false, meter: 'tokenrouter' };
    if (provider === LLM7_PROVIDER) return { showAds: false, meter: 'llm7' };
    if (provider === DEEPSEEK_PROVIDER) return { showAds: false, meter: 'deepseek' };
    if (provider === ANTHROPIC_PROVIDER) return { showAds: false, meter: 'anthropic' };
    if (provider === GOOGLE_PROVIDER) return { showAds: false, meter: 'google' };
    if (provider === ZAI_PROVIDER) return { showAds: false, meter: 'zai' };
    if (provider === OPENROUTER_PROVIDER) return { showAds: false, meter: 'openrouter' };
    if (provider === KILO_PROVIDER) return { showAds: false, meter: 'kilo' };
    if (provider === CLOUDFLARE_PROVIDER) return { showAds: false, meter: 'cloudflare' };
    if (provider === MISTRAL_PROVIDER) return { showAds: false, meter: 'mistral' };
    if (provider === GROK_PROVIDER) return { showAds: false, meter: 'grok' };
    if (provider === POLLINATIONS_PROVIDER) return { showAds: false, meter: 'pollinations' };
    if (provider === OPENAI_PROVIDER) return { showAds: false, meter: 'openai' };
    return { showAds: false, meter: null };
  }

  /** Compact limits line: `30/min · 2 at once · 4 today`. */
  function coarenaMeterText(info) {
    if (!info) return '';
    const limits = info.limits || {};
    const usage = info.usageToday || {};
    const parts = [];
    if (Number.isFinite(limits.requestsPerMinute)) parts.push(`${limits.requestsPerMinute}/min`);
    if (Number.isFinite(limits.concurrency)) parts.push(`${limits.concurrency} at once`);
    if (Number.isFinite(usage.requests)) parts.push(`${usage.requests} today`);
    return parts.join(SEPARATOR);
  }

  /**
   * Coarena's daily USD allowance as a used/limit pair, or null when the key
   * reports no daily budget. This is what lets the sidebar show a near-limit bar
   * instead of only the raw limits line.
   */
  function coarenaBudget(info) {
    const limit = info?.limits?.usdPerDay;
    if (!Number.isFinite(limit) || limit <= 0) return null;
    const used = Number.isFinite(info?.usageToday?.costUsd) ? info.usageToday.costUsd : 0;
    const pct = Math.max(0, Math.min(100, Math.round((used / limit) * 100)));
    return {
      limit,
      used,
      pct,
      requests: Number.isFinite(info?.usageToday?.requests) ? info.usageToday.requests : null,
      resetsAt: info?.usageToday?.resetsAt || null,
    };
  }

  /**
   * Turn a leading `@skill` into the `/skill:name` command pi expands.
   *
   * pi only expands the command at the start of a prompt, so a mention later in
   * the sentence stays literal. The name must be a whole word and match an
   * installed skill: `@src/app.js` is a file, `@cavemanx` is not `caveman`.
   */
  function resolveSkillMention(text, skills) {
    const value = String(text || '');
    const match = /^@([A-Za-z0-9._-]+)(?=$|\s)/.exec(value);
    if (!match) return value;
    const wanted = match[1].toLowerCase();
    const skill = (Array.isArray(skills) ? skills : []).find(
      (entry) => String(entry?.name || '').toLowerCase() === wanted
    );
    if (!skill) return value;
    return `/skill:${skill.name}${value.slice(match[0].length)}`;
  }

  const IMAGE_PATH_RE = /(?:[A-Za-z]:[\\/]|\/)?[^\s"'<>|]+?\.(?:png|jpe?g|webp|gif)\b/gi;

  /**
   * Image paths mentioned in a message, in order, at most three.
   *
   * Deliberately conservative: only tokens that end in a known image extension,
   * no URLs or data URIs, no trailing punctuation. The caller still validates
   * each path against the workspace before reading it.
   */
  function extractImagePaths(text) {
    const out = [];
    const seen = new Set();
    for (const match of String(text || '').matchAll(IMAGE_PATH_RE)) {
      const candidate = match[0].replace(/^[('"`]+/, '').replace(/[).,;:'"`!?]+$/, '');
      if (!candidate) continue;
      if (/^https?:/i.test(candidate) || candidate.includes('://') || /^data:/i.test(candidate)) continue;
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      out.push(candidate);
      if (out.length === 3) break;
    }
    return out;
  }

  /**
   * One ntfy message as the panel shows it.
   *
   * "สรุป" is a character budget, not a paragraph count: the window flattens the
   * text, cuts it at the number the reader chose and marks the cut, so what is
   * on screen is always a prefix of what arrived. "ทั้งหมด" hands the message
   * back untouched — there is nothing to configure, which is why the panel
   * disables the number instead of leaving it looking meaningful.
   */
  function ntfySummary(message, { mode = 'summary', limit = 200 } = {}) {
    const text = String(message ?? '');
    if (mode !== 'summary') return text;
    const flat = text.replace(/\s+/g, ' ').trim();
    const max = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.floor(Number(limit)) : 200;
    if (flat.length <= max) return flat;
    return `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
  }

  root.FPProvider = {
    providerLabel,
    isFreePiProvider,
    providerLogoPath,
    providerInitial,
    groupModelsByProvider,
    modelPlan,
    planSections,
    modelOptionLabel,
    providerChrome,
    coarenaMeterText,
    coarenaBudget,
    byModelName,
    resolveSkillMention,
    extractImagePaths,
    ntfySummary,
  };
})(typeof window !== 'undefined' ? window : globalThis);
