'use strict';

const api = window.ntapi;
const MD = window.FPMarkdown;
const FPProvider = window.FPProvider;

const el = (id) => document.getElementById(id);
const transcript = el('transcript');
const jumpToBottom = el('jumpToBottom');
const input = el('input');
const sendBtn = el('sendBtn');
const stopBtn = el('stopBtn');
const pauseBtn = el('pauseBtn');
const statusHint = el('statusHint');
const noticeEl = el('notice');
const modelSelect = el('modelSelect');
const modelPicker = el('modelPicker');
const modelPickerBtn = el('modelPickerBtn');
const modelPickerMark = el('modelPickerMark');
const modelPickerProvider = el('modelPickerProvider');
const modelPickerName = el('modelPickerName');
const modelPickerPlan = el('modelPickerPlan');
const modelPickerFreeTier = el('modelPickerFreeTier');
const modelMenu = el('modelMenu');
const modelSearch = el('modelSearch');
const modelRefresh = el('modelRefresh');
const modelRefreshNote = el('modelRefreshNote');
const modelFreeOnly = el('modelFreeOnly');
const modelFreeOnlyLabel = el('modelFreeOnlyLabel');
const modelUsableOnly = el('modelUsableOnly');
const modelList = el('modelList');
const modelMenuEmpty = el('modelMenuEmpty');
const sessionTitle = el('sessionTitle');
const emptyState = el('emptyState');
/**
 * The placeholder that fills the reading area until the first transcript paints.
 * It lives beside `#transcript`, not inside it, because that element is rebuilt
 * wholesale on every tab switch.
 */
const txSkeleton = el('txSkeleton');
function hideSkeleton() {
  if (txSkeleton) txSkeleton.hidden = true;
}
// If the first paint never comes (no tab, a load that failed), the placeholder must
// not sit there forever pretending to still be loading.
setTimeout(hideSkeleton, 2500);
const attachBar = el('attachments');
const adSlot = el('adSlot');
const slashMenu = el('slashMenu');
const loginOverlay = el('loginOverlay');
const loginCodeEl = el('loginCode');
const loginStatus = el('loginStatus');
const loginStatusText = el('loginStatusText');
const loginError = el('loginError');
const loginOpen = el('loginOpen');
const loginCopy = el('loginCopy');
const loginCancel = el('loginCancel');
const loginTerminal = el('loginTerminal');

/** free-pi allows 4 running sessions per account; restoring more just breaks sends. */
const MAX_RESTORED_TABS = 4;

/* ------------------------------- i18n -------------------------------- */

const STRINGS = {
  en: {
    // Browser control (chip next to the language button).
    errorPrefix: 'Error',
    errorBannerClose: 'Click to dismiss this error',
    errorRetry: 'Retry',
    errorRetryHint: 'Run the last request again — no need to retype it',
    errorRetryBusy: 'Still working — press Retry when this turn finishes.',
    errorRetryFailed: 'Could not restart that turn.',
    turnUnfinished: 'The previous turn was cut off before it finished — press Retry to carry on from here.',
    updateOverlayTitle: 'Updating NTAPI…',
    updateOverlayLine: 'The program closes itself to install the update, then opens again on its own.',
    updateOverlayHint: 'You do not need to start it again. Leave this window; it goes away by itself.',
    updatedToast: 'Updated to v{v} — everything is where you left it.',
    browserTitle: 'Browser control',
    browserWaiting: 'Waiting for the extension',
    browserConnected: 'Ready',
    browserExtension: 'Extension (install once)',
    browserOpenFolder: 'Open folder',
    browserCopyExtensions: 'Copy',
    browserChipWaiting: 'Browser control: waiting for extension',
    browserChipOn: 'Browser control: ready',
    browserCopied: 'Copied',
    reactedWith: 'NTAPI reacted to this message',
    browserNotInstalled: 'Extension folder is missing from this build.',
    browserDebugBarNote: 'While the AI works, Chrome shows a yellow bar. Do not close it.',
    browserEngineLabel: 'Browser engine',
    browserEngineInternal: 'NTAPI browser',
    browserEngineExtension: 'Chrome extension',
    browserWindowLabel: 'NTAPI browser window',
    browserOpenBrowser: 'Open browser',
    browserOpenFailed: 'Could not open the browser window.',
    browserChipInternalOn: 'Browser control: NTAPI browser ready',
    browserInternalReady: 'NTAPI browser is ready — pages open in this app’s own window.',
    browserInternalNote: 'No extension needed. It uses its own profile, so it is not signed in to the sites you use in Chrome.',
    pause: 'Pause',
    play: 'Play',
    activityFailed: 'failed',
    workspace: 'Workspace',
    savedSessions: 'Saved sessions',
    new: '+ New',
    status: 'Status',
    credits: 'Daily quota',
    bonus: 'Bonus credits',
    lane: 'Lane',
    resets: 'Resets',
    refreshStatus: 'Refresh status',
    attach: 'Attach',
    stop: 'Stop',
    send: 'Send',
    idle: 'Idle',
    working: 'Working…',
    restoring: 'Restoring last session…',
    placeholderIdle: 'Ask NTAPI to build, fix, or explain… (Enter to send, Shift+Enter for newline)',
    placeholderBusy: 'Agent is working — Enter sends into the turn, Ctrl+Enter queues',
    placeholderCompacting: 'Compacting this conversation — hold on, it cannot be sent to yet',
    compactingWait: 'Compacting the conversation — a message can be sent when it finishes',
    compactingEst: 'Compacting ~{pct}% · {secs}s (estimate)',
    workingBadge: 'Working',
    doneHint: '✓ Finished',
    stoppedHint: '■ Stopped',
    failedHint: '⚠ Ended with an error',
    doneRowHint: 'Finished — not opened yet',
    steerSent: 'Sent into the running turn.',
    holdCountdown: 'Sending in {n}s · {what}',
    holdWhatSteer: 'into the running turn',
    holdWhatQueue: 'queued',
    holdEdit: 'Edit',
    holdCancel: 'Cancel',
    holdDropped: 'Dropped.',
    undoSendPartial: 'Stopped the answer, but the message could not be removed from this chat.',
    undoCountdown: 'Editable for {n}s',
    guideSkip: 'Skip',
    guideNext: 'Next',
    guideDone: 'Got it',
    guideSettingsTitle: 'Start here: Settings',
    guideSettingsText: 'The key that lets NTAPI talk to an AI model lives in Settings. Click the gear.',
    guideProvidersTitle: 'Add a key for one service',
    guideProvidersText: 'Under “Providers”, paste a key into the card of the service you use — or sign in to FreePi, which costs nothing. Then close this window.',
    guideModelTitle: 'Pick a model',
    guideModelText: 'Only models whose key you added appear here. Tick “Free only” to hide the paid ones.',
    guideSendTitle: 'Type, then press Enter',
    guideSendText: 'Ask in plain words — “explain this folder”, “fix this error”. Shift+Enter starts a new line.',
    jumpToBottom: 'Newest',
    untitled: 'Untitled session',
    rename: 'Rename',
    noSessions: 'No saved sessions yet.',
    searchChats: 'Search chats',
    noSessionMatches: 'No chat matches that search.',
    exportChat: 'Export as Markdown…',
    exportSaved: 'Saved to {path}',
    currentBadge: 'current',
    sessionMenuHint: 'Right-click to rename or delete',
    settings: 'Settings',
    settingsSub: 'Where this app keeps its files. Everything lives in one folder you can copy or back up.',
    appearanceTab: 'Appearance',
    chatBackground: 'Chat background',
    autoCompactHead: 'Context',
    autoCompactLabel: 'Compact automatically when a chat gets full',
    autoCompactHint:
      'When a conversation comes close to what the model can hold, the app pauses, summarises the older part, and carries on with the same task instead of stopping. Turning this off means a long job can end at the limit.',
    askModelHead: 'Ask other models',
    askModelHint:
      'Pick the providers the chat’s model may ask, or hand a task to as a helper that can read and edit files here. Only providers with a saved key are ever called.',
    chatBackgroundHint:
      'Pick a picture and it is copied into this app\u2019s own folder, then drawn behind the chat. Nothing is uploaded anywhere.',
    chooseImage: 'Choose image…',
    removeBackground: 'Remove background',
    backgroundSet: 'The chat background is set.',
    backgroundRemoved: 'The chat background is gone.',
    backgroundTooBig: 'That picture is over 20 MB — pick a smaller one.',
    backgroundUnsupported: 'That file is not an image this app can draw.',
    backgroundFailed: 'The picture could not be read.',
    adFrom: 'Ad from FREEPI.AI',
    provider: 'Provider',
    coarenaSection: 'Coarena',
    coarenaKeyLabel: 'API key',
    coarenaSave: 'Save',
    coarenaRemove: 'Remove',
    coarenaRemoveTitle: 'Remove the Coarena key?',
    coarenaRemoveSub:
      'Coarena models disappear from the model list. A running turn keeps its current model until it finishes.',
    coarenaConfigured: 'Configured',
    coarenaUnreadable: 'This key was saved on another machine and cannot be read here — enter it again.',
    keysUnreadable:
      'These saved keys cannot be unlocked on this machine: {names}. The providers stay hidden until you enter the key again in Settings → Providers.',
    coarenaNotConfigured: 'No key yet — Coarena models stay hidden.',
    coarenaEncrypted: 'encrypted',
    coarenaPlaintext: 'stored without encryption',
    coarenaLimits: 'Limits',
    coarenaGetKey: 'Get a key at coarena.ai',
    coarenaBuy: 'Buy credits at coarena.ai',
    coarenaSaved: 'Coarena key saved.',
    coarenaUnverified: 'Coarena could not be reached — the key was saved unverified.',
    coarenaSaveFailed: 'Could not save the key:',
    coarenaRemoved: 'Coarena key removed.',
    coarenaModelSwitched: 'The saved model is unavailable — switched to',
    zroSection: 'Zro',
    zroKeyLabel: 'API key',
    zroSave: 'Save',
    zroRemove: 'Remove',
    zroRemoveTitle: 'Remove the Zro key?',
    zroRemoveSub:
      'Zro models disappear from the model list. A running turn keeps its current model until it finishes.',
    zroConfigured: 'Configured',
    zroUnreadable: 'This key was saved on another machine and cannot be read here — enter it again.',
    zroNotConfigured: 'No key yet — Zro models stay hidden.',
    zroGetKey: 'Get a key at zro.moonmath.ai',
    zroBuy: 'Buy credits at zro.moonmath.ai',
    zroSaved: 'Zro key saved.',
    zroUnverified: 'Zro could not be reached — the key was saved unverified.',
    zroSaveFailed: 'Could not save the key:',
    zroRemoved: 'Zro key removed.',
    nvidiaSection: 'NVIDIA',
    nvidiaKeyLabel: 'API key',
    nvidiaSave: 'Save',
    nvidiaRemove: 'Remove',
    nvidiaRemoveTitle: 'Remove the NVIDIA key?',
    nvidiaRemoveSub:
      'NVIDIA models disappear from the model list. A running turn keeps its current model until it finishes.',
    nvidiaConfigured: 'Configured',
    nvidiaUnreadable: 'This key was saved on another machine and cannot be read here — enter it again.',
    nvidiaNotConfigured: 'No key yet — NVIDIA models stay hidden.',
    nvidiaGetKey: 'Get a key at build.nvidia.com',
    nvidiaBuy: 'Buy credits at build.nvidia.com',
    nvidiaSaved: 'NVIDIA key saved.',
    nvidiaUnverified: 'NVIDIA could not be reached — the key was saved unverified.',
    nvidiaModelMissing: 'The key works, but NVIDIA no longer serves a DeepSeek Flash model.',
    nvidiaSaveFailed: 'Could not save the key:',
    nvidiaRemoved: 'NVIDIA key removed.',
    nvidiaFreeTier: 'Free tier',
    nvidiaLimits: '40/min · 10,000/day',
    tokenharborSection: 'Token Harbor',
    tokenharborKeyLabel: 'API key',
    tokenharborSave: 'Save',
    tokenharborRemove: 'Remove',
    tokenharborRemoveTitle: 'Remove the Token Harbor key?',
    tokenharborRemoveSub:
      'Token Harbor models disappear from the model list. A running turn keeps its current model until it finishes.',
    tokenharborConfigured: 'Configured',
    tokenharborUnreadable: 'This key was saved on another machine and cannot be read here — enter it again.',
    tokenharborNotConfigured: 'No key yet — Token Harbor models stay hidden.',
    tokenharborGetKey: 'Get a key at tokenharbor.ai',
    tokenharborBuy: 'Buy credits at tokenharbor.ai',
    tokenharborSaved: 'Token Harbor key saved.',
    tokenharborUnverified: 'Token Harbor could not be reached — the key was saved unverified.',
    tokenharborModelMissing:
      'The key works, but free models are switched off in the Token Harbor dashboard.',
    tokenharborSaveFailed: 'Could not save the key:',
    tokenharborRemoved: 'Token Harbor key removed.',
    tokenharborFreeTier: 'Free tier',
    tokenharborLimits: 'weekly allowance',
    tokenrouterSection: 'TokenRouter',
    tokenrouterKeyLabel: 'API key',
    tokenrouterSave: 'Save',
    tokenrouterRemove: 'Remove',
    tokenrouterRemoveTitle: 'Remove the TokenRouter key?',
    tokenrouterRemoveSub:
      'TokenRouter models disappear from the model list. A running turn keeps its current model until it finishes.',
    tokenrouterConfigured: 'Configured',
    tokenrouterUnreadable: 'This key was saved on another machine and cannot be read here \u2014 enter it again.',
    tokenrouterNotConfigured: 'No key yet \u2014 TokenRouter models stay hidden.',
    tokenrouterGetKey: 'Get a key at tokenrouter.com',
    tokenrouterBuy: 'Top up at tokenrouter.com',
    tokenrouterSaved: 'TokenRouter key saved.',
    tokenrouterUnverified: 'TokenRouter could not be reached \u2014 the key was saved unverified.',
    tokenrouterSaveFailed: 'Could not save the key:',
    tokenrouterRemoved: 'TokenRouter key removed.',
    tokenrouterFreeTier: 'Free routes',
    tokenrouterLimits: 'free routes cost nothing',
    llm7Section: 'LLM7.io',
    llm7KeyLabel: 'API key',
    llm7Save: 'Save',
    llm7Remove: 'Remove',
    llm7RemoveTitle: 'Remove the LLM7.io token?',
    llm7RemoveSub:
      'LLM7.io models disappear from the model list. A running turn keeps its current model until it finishes.',
    llm7Configured: 'Configured',
    llm7Unreadable: 'This token was saved on another machine and cannot be read here — enter it again.',
    llm7NotConfigured: 'No token yet — LLM7.io models stay hidden.',
    llm7GetKey: 'Get a token at dash.llm7.io',
    llm7Buy: 'Top up credits at dash.llm7.io',
    llm7Saved: 'LLM7.io token saved.',
    llm7Unverified: 'LLM7.io could not confirm the token — it was saved as unverified.',
    llm7SaveFailed: 'Could not save the token:',
    llm7Removed: 'LLM7.io token removed.',
    llm7FreeTier: 'Free turbo models',
    llm7Limits: '100K tokens/day · 60/min',
    deepseekSection: 'DeepSeek',
    deepseekKeyLabel: 'API key',
    deepseekSave: 'Save',
    deepseekRemove: 'Remove',
    deepseekRemoveTitle: 'Remove the DeepSeek key?',
    deepseekRemoveSub:
      'DeepSeek models leave the dropdown. A turn already running finishes; the chat stays on DeepSeek until you switch.',
    deepseekConfigured: 'Configured',
    deepseekUnreadable: 'This key was saved on another machine and cannot be read here — enter it again.',
    deepseekNotConfigured: 'No key yet — DeepSeek models stay hidden.',
    deepseekGetKey: 'Get a key at platform.deepseek.com',
    deepseekBuy: 'Top up the balance at platform.deepseek.com',
    deepseekSaved: 'DeepSeek key saved.',
    deepseekUnverified: 'DeepSeek could not be reached — the key was saved unverified.',
    deepseekSaveFailed: 'Could not save the key:',
    deepseekRemoved: 'DeepSeek key removed.',
    deepseekMeterLabel: 'Pay per token',
    deepseekLimits: 'peak $0.30 in / $1.20 out per 1M',
    openaiSection: 'ChatGPT',
    openaiKeyLabel: 'API key',
    openaiSave: 'Save',
    openaiRemove: 'Remove',
    openaiRemoveTitle: 'Remove the ChatGPT key?',
    openaiRemoveSub:
      'ChatGPT models leave the dropdown. A turn already running finishes; the chat stays on ChatGPT until you switch.',
    openaiConfigured: 'Configured',
    openaiUnreadable: 'This key was saved on another machine and cannot be read here — enter it again.',
    openaiNotConfigured: 'No key yet — ChatGPT models stay hidden.',
    openaiGetKey: 'Get a key at platform.openai.com',
    openaiBuy: 'Top up at platform.openai.com',
    openaiSaved: 'ChatGPT key saved.',
    openaiUnverified: 'OpenAI could not be reached — the key was saved unverified.',
    openaiSaveFailed: 'Could not save the key:',
    openaiRemoved: 'ChatGPT key removed.',
    openaiMeterLabel: 'Pay per token',
    openaiLimits: 'price varies by model',
    openaiPrice: '{in} in / {out} out per 1M',
    anthropicSection: 'Claude',
    anthropicSave: 'Save',
    anthropicRemove: 'Remove',
    anthropicRemoveTitle: 'Remove the Claude key?',
    anthropicRemoveSub:
      'Claude models leave the dropdown. A turn already running finishes; the chat stays on Claude until you switch.',
    anthropicConfigured: 'Configured',
    anthropicUnreadable: 'This key was saved on another machine and cannot be read here — enter it again.',
    anthropicNotConfigured: 'No key yet — Claude models stay hidden.',
    anthropicGetKey: 'Get a key at platform.claude.com',
    anthropicBuy: 'Top up the balance at platform.claude.com',
    anthropicSaved: 'Claude key saved.',
    anthropicUnverified: 'Anthropic could not be reached — the key was saved unverified.',
    anthropicSaveFailed: 'Could not save the key:',
    anthropicRemoved: 'Claude key removed.',
    anthropicMeterLabel: 'Pay per token',
    anthropicPrice: '{in} in / {out} out per 1M',
    anthropicLimits: 'Claude Opus 4.5 $5 in / $25 out per 1M',
    grokMeterLabel: 'Pay per token',
    grokPrice: '{in} in / {out} out per 1M',
    grokLimits: 'Grok 4.1 $3 in / $15 out per 1M',
    googleSection: 'Gemini',
    googleSave: 'Save',
    googleRemove: 'Remove',
    googleRemoveTitle: 'Remove the Gemini key?',
    googleRemoveSub:
      'Gemini models leave the dropdown. A turn already running finishes; the chat stays on Gemini until you switch.',
    googleConfigured: 'Configured',
    googleUnreadable: 'This key was saved on another machine and cannot be read here — enter it again.',
    googleNotConfigured: 'No key yet — Gemini models stay hidden.',
    googleGetKey: 'Get a key at aistudio.google.com',
    googleBuy: 'Manage billing at aistudio.google.com',
    googleSaved: 'Gemini key saved.',
    googleUnverified: 'Gemini could not be reached — the key was saved unverified.',
    googleSaveFailed: 'Could not save the key:',
    googleRemoved: 'Gemini key removed.',
    zaiSection: 'z.ai',
    zaiSave: 'Save',
    zaiRemove: 'Remove',
    zaiRemoveTitle: 'Remove the z.ai key?',
    zaiRemoveSub: 'z.ai models leave the list. A model already running keeps going until the turn ends.',
    zaiConfigured: 'Configured',
    zaiUnreadable: 'This key was saved on another machine and cannot be read here — enter it again.',
    zaiNotConfigured: 'No key yet — z.ai models stay hidden.',
    zaiGetKey: 'Get a key at z.ai',
    zaiBuy: 'Top up at z.ai',
    zaiSaved: 'z.ai key saved.',
    zaiUnverified: 'z.ai could not be reached — the key was saved unverified.',
    zaiSaveFailed: 'Could not save the key:',
    zaiRemoved: 'z.ai key removed.',
    openrouterSection: 'OpenRouter',
    openrouterSave: 'Save',
    openrouterRemove: 'Remove',
    openrouterRemoveTitle: 'Remove the OpenRouter key?',
    openrouterRemoveSub: 'OpenRouter models leave the list. A model already running keeps going until the turn ends.',
    openrouterConfigured: 'Configured',
    openrouterUnreadable: 'This key was saved on another machine and cannot be read here — enter it again.',
    openrouterNotConfigured: 'No key yet — OpenRouter models stay hidden.',
    openrouterGetKey: 'Get a key at openrouter.ai',
    openrouterBuy: 'Top up at openrouter.ai',
    openrouterSaved: 'OpenRouter key saved.',
    openrouterUnverified: 'OpenRouter could not be reached — the key was saved unverified.',
    openrouterSaveFailed: 'Could not save the key:',
    openrouterRemoved: 'OpenRouter key removed.',
    kiloSection: 'Kilo',
    kiloSave: 'Save',
    kiloRemove: 'Remove',
    kiloRemoveTitle: 'Remove the Kilo key?',
    kiloRemoveSub: 'Kilo models leave the list. A model already running keeps going until the turn ends.',
    kiloConfigured: 'Configured',
    kiloUnreadable: 'This key was saved on another machine and cannot be read here — enter it again.',
    kiloNotConfigured: 'No key yet — Kilo models stay hidden.',
    kiloGetKey: 'Get a key at app.kilo.ai',
    kiloBuy: 'Top up at app.kilo.ai',
    kiloSaved: 'Kilo key saved.',
    kiloUnverified: 'Kilo could not be reached — the key was saved unverified.',
    kiloSaveFailed: 'Could not save the key:',
    kiloRemoved: 'Kilo key removed.',
    cloudflareSection: 'Cloudflare',
    cloudflareKeyLabel: 'API token',
    cloudflareAccountLabel: 'Account ID',
    cloudflareSave: 'Save',
    cloudflareRemove: 'Remove',
    cloudflareRemoveTitle: 'Remove the Cloudflare credential?',
    cloudflareRemoveSub: 'Both the account id and the token are deleted, and Cloudflare models leave the list.',
    cloudflareConfigured: 'Configured',
    cloudflareUnreadable: 'This credential was saved on another machine and cannot be read here — enter it again.',
    cloudflareNotConfigured: 'No credential yet — Cloudflare models stay hidden.',
    cloudflareAccountMissing: 'Enter both the account id and the token — Workers AI needs both.',
    cloudflareKeyMissing: 'Enter a Cloudflare API token first.',
    cloudflareGetKey: 'Get a token at dash.cloudflare.com',
    cloudflareBuy: 'Top up at dash.cloudflare.com',
    cloudflareSaved: 'Cloudflare credential saved.',
    cloudflareUnverified: 'Cloudflare could not be reached — the credential was saved unverified.',
    cloudflareSaveFailed: 'Could not save the credential:',
    cloudflareRemoved: 'Cloudflare credential removed.',
    mistralSection: 'Mistral',
    mistralKeyLabel: 'API key',
    mistralSave: 'Save',
    mistralRemove: 'Remove',
    mistralRemoveTitle: 'Remove the Mistral key?',
    mistralRemoveSub: 'Mistral models leave the list.',
    mistralConfigured: 'Configured',
    mistralUnreadable: 'This key was saved on another machine and cannot be read here — enter it again.',
    mistralNotConfigured: 'No key yet — Mistral models stay hidden.',
    mistralGetKey: 'Get a key at console.mistral.ai',
    mistralSaved: 'Mistral key saved.',
    mistralUnverified: 'Mistral could not be reached — the key was saved unverified.',
    mistralSaveFailed: 'Could not save the key:',
    mistralRemoved: 'Mistral key removed.',
    grokSection: 'Grok',
    grokKeyLabel: 'API key',
    grokSave: 'Save',
    grokRemove: 'Remove',
    grokRemoveTitle: 'Remove the Grok key?',
    grokRemoveSub: 'Grok models leave the list.',
    grokConfigured: 'Configured',
    grokUnreadable: 'This key was saved on another machine and cannot be read here — enter it again.',
    grokNotConfigured: 'No key yet — Grok models stay hidden.',
    grokGetKey: 'Get a key at console.x.ai',
    grokSaved: 'Grok key saved.',
    grokUnverified: 'Grok could not be reached — the key was saved unverified.',
    grokSaveFailed: 'Could not save the key:',
    grokSaveRestricted: 'Key saved, but xAI refused to list models for it:',
    grokRemoved: 'Grok key removed.',
    pollinationsSection: 'Pollinations',
    pollinationsKeyLabel: 'API key',
    pollinationsSave: 'Save',
    pollinationsRemove: 'Remove',
    pollinationsRemoveTitle: 'Remove the Pollinations key?',
    pollinationsRemoveSub: 'Pollinations models leave the list.',
    pollinationsConfigured: 'Configured',
    pollinationsUnreadable: 'This key was saved on another machine and cannot be read here — enter it again.',
    pollinationsNotConfigured: 'No key yet — Pollinations models stay hidden.',
    pollinationsGetKey: 'Get a key at pollinations.ai',
    pollinationsSaved: 'Pollinations key saved.',
    pollinationsUnverified: 'Pollinations could not be reached — the key was saved unverified.',
    pollinationsSaveFailed: 'Could not save the key:',
    pollinationsRemoved: 'Pollinations key removed.',
    providerTileHasKey: 'key saved',
    llamacppSection: 'llama.cpp',
    llamacppLocalNote:
      'Runs on your own computer: pictures stay here, and it is also chat model “This machine” in the picker.',
    modelCollapseAll: 'Collapse all',
    llamacppInstall: 'Install',
    llamacppRemove: 'Remove model',
    llamacppRemoveTitle: 'Remove the local model?',
    llamacppRemoveSub:
      'The model weights and the llama.cpp binaries are deleted from this computer. Looking at pictures on this machine stops working until you install them again.',
    llamacppRemoveAction: 'Remove',
    llamacppCancel: 'Cancel',
    llamacppEnabledLabel: 'Use the model on this machine (chat + pictures)',
    llamacppOff: 'Off — nothing runs on this machine until you switch it back on',
    llamacppNotInstalled: 'Not installed · 5.8 GB on first use',
    llamacppDownloading: 'Downloading {what} — {pct}%',
    llamacppStarting: 'Starting the local model…',
    llamacppReady: 'Ready — starts when a picture needs looking at',
    llamacppRunning: 'Running on this machine (port {port})',
    llamacppFailed: 'Not running: {error}',
    llamacppCost:
      'A free way to look at pictures: the local model describes them on this GPU, and only its words join the conversation.',
    llamacppInstallNote:
      'One 5.8 GB download. Runs beside the chat, needs a Vulkan-capable GPU, and stops when the window closes.',
    visionTitle: 'Where a picture goes when the agent looks at one',
    visionLabel: 'Pictures:',
    visionModel: 'This model',
    visionLocal: 'This machine',
    visionOff: 'Off',
    visionHintModel: 'The picture joins the chat: about 1,300 tokens each, and it leaves this machine',
    visionHintLocal:
      'Described by the local model: no tokens for the picture, nothing leaves this machine, ~10 s and the GPU is busy',
    visionHintLocalMissing: 'Not installed yet — Settings → Providers → llama.cpp',
    visionHintLocalOff: 'The local model is switched off — Settings → Providers → llama.cpp',
    visionHintOff: 'Pictures are not looked at at all',
    googleMeterLabel: 'Pay per token',
    googlePrice: '{in} in / {out} out per 1M',
    googleLimits: 'Gemini 2.5 Pro $1.25 in / $10 out per 1M',
    googleFreeTier: 'Free daily quota',
    mcpSection: 'MCP',
    mcpHead: 'MCP servers',
    mcpIntro:
      'MCP servers add tools to the agent. A server runs with your privileges and its tool descriptions are untrusted input, so every MCP tool asks for approval first.',
    mcpEnable: 'Enable MCP servers',
    mcpSave: 'Save',
    mcpSaving: 'Saving…',
    mcpSaved: 'Saved — applies to new sessions',
    mcpSaveFailed: 'Could not save',
    copySystemInfo: 'Copy system info',
    systemInfoCopied: 'Copied',
    systemInfoFailed: 'Could not copy',
    crashNotice: 'Something went wrong. Copy the system info and include it in a bug report.',
    crashRetry: 'Retry',
    mcpLlm7Warn:
      "On LLM7.io's free tier, function calling may be unavailable and each tool drains the daily token budget — prefer another provider for MCP work.",
    dataRootLabel: 'App data folder',
    outputFolders: 'Output folders',
    systemPaths: 'System locations',
    workspaceSection: 'Workspace',
    providersSection: 'Providers',
    appearanceSection: 'Appearance & Behavior',
    advancedSection: 'Advanced',
    folderSettings: 'Folder Settings',
    apiKeys: 'API Keys',
    accountsKeys: 'Accounts & API keys',
    providersIntro: 'One card per company. Each key is only used by the service named on its card.',
    freepiSection: 'FreePi',
    freepiGetKey: 'Sign in at freepi.ai',
    resetOtherSession: 'Clear stuck session',
    resetSessionDone: 'Cleared the other session — start a new chat now.',
    resetSessionNone: 'No other session was running.',
    resetSessionFailed: 'Could not clear the stuck session — check your connection and try again.',
    resetSessionSignedOut: 'Sign in to free-pi first — Settings → Sign in…',
    accountSettings: 'Account',
    ntapiSection: 'NTAPI',
    ntapiHint: 'Uses your NTAPI account (GitHub sign-in) instead of an API key.',
    dataLocations: 'Data Locations',
    resetAll: 'Reset All Settings',
    accountSection: 'Your account',
    accountKind: 'Signed in as',
    accountCredits: 'Credits today',
    accountLane: 'Lane',
    accountFile: 'Login token',
    accountTokenMissing: 'No token yet — created when you sign in.',
    accountTokenNote:
      'Stays on this computer and is shared with the terminal CLI. It never travels with the app folder.',
    accountError: 'Could not read account',
    acctNone: 'Not signed in',
    acctGuest: 'Guest (limited free credits)',
    acctMember: 'Your own account',
    signIn: 'Sign in…',
    refreshAccount: 'Refresh',
    signedIn: 'Signed in — opening your chat…',
    loginTitle: 'Sign in to FreePi',
    loginSub: 'Use your GitHub account. The browser opens automatically — confirm the code below.',
    loginStepOpen: 'Open the GitHub sign-in page',
    loginOpen: 'Open GitHub',
    loginOpenHint: 'Click “Open GitHub” to continue.',
    loginStepCode: 'Confirm this code',
    loginCopy: 'Copy',
    loginCopied: 'Copied',
    loginWaiting: 'Waiting for you to approve in the browser…',
    loginOpened: 'Browser opened — waiting for approval…',
    loginSuccess: 'Signed in — opening your chat…',
    loginRetry: 'Try again',
    loginError: 'Sign-in failed. Try again.',
    loginTerminal: 'Use terminal instead',
    signOut: 'Sign out',
    signInOpened:
      'A terminal window opened. Sign in with GitHub (type /login if it does not start by itself), then type /exit to close the window. Back here, press Sign in again to refresh.',
    signOutConfirm: 'Sign out on this computer? The next start will create a new guest session.',
    defaultTag: 'default',
    chooseFolder: 'Choose…',
    openFolder: 'Open',
    resetDefaults: 'Reset to defaults',
    close: 'Close',
    sessionsFolder: 'Chat history',
    skillsFolder: 'Skills',
    prefsFile: 'App settings file',
    scopeFor: 'Chat history for',
    noWorkspaceHint: 'Choose a workspace folder first — these settings are relative to it.',
    noWorkspaceChat: 'No workspace selected yet, so there is no chat history to show.',
    open: 'Open',
    deleteFromDisk: 'Delete from disk…',
    deleteTitle: 'Delete this session?',
    deleteSubFolder:
      'Deletes the conversation AND the chat’s own folder with all {count} file(s) in it, permanently. It cannot be undone.',
    deleteSub: 'This removes the conversation from disk. It cannot be undone.',
    clearTitle: 'Clear this chat?',
    clearSub:
      'Deletes every message and attached image in this chat from disk. The chat name and model are kept, and the new chat starts with no context — the same cost as a new chat. Skills, generated images and downloaded files are not touched.',
    clearMeta: 'The chat reopens empty in the same folder.',
    clearNoFile: 'No history file yet — only the open messages will be cleared.',
    clearAction: 'Clear chat',
    clearDone: 'Chat cleared — messages and attached images were deleted.',
    clearKeptName: 'Chat cleared. The name and model were kept.',
    deleteFailed: 'Could not delete: {error}',
    deletedFromDisk: 'Deleted this chat from disk.',
    attachPathFailed: 'Could not read the path of “{name}”. Use the Attach button instead.',
    modelSwitchFailed: 'Could not switch model: {error}',
    unknownError: 'unknown cause',
    noticeReasoningOverflow:
      'The model spent its whole output limit on reasoning and never answered. Retry, or pick a model that does not think first.',
    noticeEmptyReply:
      'The provider sent back no answer for this turn, so the work never started. Send the message again, or pick another model.',
    noticeCompactingForRoom:
      'Context was nearly full — compacted the history first, so the model has room to answer.',
    noticeThinkingLoop:
      'The model fell into a loop of repeating the same reasoning — stopped it and told it to move on.',
    noticeThinkingLoopGaveUp:
      'The model kept looping in its reasoning, so this turn was stopped. Send it again or pick another model.',
    noticeClearUnlink: 'Chat closed, but its history file could not be deleted: {error}',
    noticeClearFolder: 'Chat cleared, but its folder could not be deleted: {error}',
    clearSubFolder:
      'Deletes every message in this chat AND the chat’s own folder with all {count} file(s) in it, permanently. It cannot be undone. Files saved outside that folder are not touched.',
    chatFoldersHead: 'Chat folders',
    chatFoldersLabel: 'Give each new chat its own folder (in this workspace)',
    chatFoldersHint:
      'Chats then work apart from each other. /clear deletes the chat’s folder and everything in it, permanently. Off by default for code projects.',
    noticeClearOutsideStore:
      'Chat closed, but its history file is outside the app session store and was left on disk.',
    pinChat: 'Pin chat',
    unpinChat: 'Unpin chat',
    chatColor: 'Chat colour',
    colorNone: 'No colour',
    color_red: 'Red',
    color_orange: 'Orange',
    color_yellow: 'Yellow',
    color_green: 'Green',
    color_blue: 'Blue',
    color_purple: 'Purple',
    color_pink: 'Pink',
    pinNeedsFile: 'This chat has no history file yet — send a message first.',
    chooseWorkspace: 'Choose a workspace folder first.',
    readyHint: 'Ready — press + to start a session',
    chooseToBegin: 'Choose a workspace folder to begin',
    emptyTitle: 'What are we building?',
    emptySub: 'Pick a folder on the left, then describe a task. NTAPI runs the agent here — no terminal.',
    emptyPickFolder: 'Choose a folder',
    emptyNewChat: 'New chat',
    emptySettings: 'Settings',
    emptyWhere: 'Generated files and downloads go in the folder you pick.',
    dropFiles: 'Drop files to attach',
    removeFromQueue: 'Remove from queue',
    queueEdit: 'Edit',
    queueSave: 'Save',
    queueCancelEdit: 'Cancel',
    queueAttach: 'Attach to queued message',
    queueAttachTitle: 'Attach files to this queued message',
    queueRemoveImage: 'Remove this file',
    queueReorder: 'Drag to reorder',
    queuePosition: 'Position {n} in the queue',
    queueEditingNote: 'Editing — not sent yet',
    newSession: 'New session',
    noOutput: '(no output)',
    openFile: 'Open',
    revealFile: 'Show in folder',
    viewFile: 'View',
    playFile: 'Play',
    fileOpenFailed: 'Could not open that file — check that the path is still correct.',
    copyPath: 'Copy path',
    pathMissing: 'Nothing is at that path any more.',
    fileActions: 'Press for play, open or show in folder',
    copied: 'Copied',
    copyOutput: 'Copy output',
    toolRunning: 'running…',
    toolFailed: 'failed',
    toolDone: 'done',
    askRowTitle: 'Asking another model',
    askWaiting: 'waiting for the answer',
    askAnswered: 'answered',
    askFailed: 'no answer',
    helperRowTitle: 'Helper',
    helperRunning: 'working',
    helperDone: 'finished',
    helperFailed: 'did not finish',
    helperSent: 'task handed over',
    helperWaitTitle: 'Waiting for the helper',
    helperDo_read: 'reading',
    helperDo_grep: 'searching',
    helperDo_find: 'finding files',
    helperDo_ls: 'listing a folder',
    helperDo_write: 'writing',
    helperDo_edit: 'editing',
    helperDo_bash: 'running',
    helperDo_think: 'thinking',
    helperNowDoing: '{what}',
    helperLast: 'last: {what}',
    helperSteps: '{n} steps',
    helperSeconds: '{n}s',
    helperOff: 'off',
    helperMenuTitle: 'Choose a helper (kept until you change it)',
    probeUsableOnly: 'Usable only',
    probeUsableOnlyTitle: 'Show only models that answered the last check',
    probeOk: 'Works',
    probeFail: "Doesn't work",
    probeOkTip: 'Answered on {date}',
    probeFailTip: 'Refused on {date}: {error}',
    probeTimeout: 'no answer in time',
    probeCardSummary: 'Usable: {ok} of {checked} checked · {listed} listed',
    probeCardNotChecked: '{listed} models listed · not checked yet',
    probeNoList: 'No model list yet. Update the model list first.',
    probeCardLoading: 'Reading the model list…',
    probeTileTitle: 'Usable {ok} of {listed} models',
    fetchAll: 'Fetch everything',
    fetchAllTitle: "Read every provider's latest model list, then check which models work with your keys. Runs in the background.",
    fetchAllRunning: 'Working in the background…',
    fetchAllConfirmTitle: 'Fetch everything?',
    fetchAllConfirmSub: 'Read the latest lists from every provider, then send one small request to each model (about {n} models from {p} providers). This uses each key’s quota or credit and can take a long time.',
    fetchAllConfirmMeta: 'Runs in the background. You can close this page and keep chatting.',
    fetchAllStart: 'Start',
    fetchAllTitleLists: 'Reading the latest lists',
    fetchAllTitleChecks: 'Checking which models work',
    fetchAllWhoLists: 'Reading now: {names}',
    fetchAllWhoChecks: 'Checking now: {names}',
    fetchAllWhoWait: 'Starting…',
    fetchAllDoneTitle: 'Finished',
    fetchAllDoneCount: '{ok} of {tested} work',
    fetchAllDoneWho: 'Lists are up to date. Results are kept for these keys.',
    fetchAllListErrors: 'Could not read: {names}',
    fetchAllErrorTitle: 'Stopped with an error',
    fetchAllNotice: 'Lists fetched. Checked {tested} models: {ok} work, {failed} do not.',
    helperClear: 'No helper',
    helperTask: 'Task',
    helperNone: 'No provider to use. Add an API key in Settings and tick the provider under “Ask another model”.',
    toolNoResult: 'result unknown',
    toolsUsed: '{n} tools used',
    toolsUsedOne: '1 tool used',
    narrationMany: '{n} working notes',
    narrationOne: '1 working note',
    skillsNone: 'no skills found on this machine',
    skillsNoneWhere: 'a folder holding SKILL.md is searched in: {paths}',
    skillsNoneMatch: 'no skill matches this search',
    skillsPinned: '★ Pinned',
    skillsAll: 'Skills',
    skillsPin: 'Pin this skill',
    skillsUnpin: 'Unpin this skill',
    skillsEditNote: 'Edit your description',
    skillsNotePlaceholder: 'Your own words for this skill (searchable)',
    skillsNoteSave: 'Save',
    skillsNoteCancel: 'Cancel',
    skillsNoteReset: 'Reset',
    skillsOwnWords: 'Skill description',
    skillsHint: '↑↓ move · Enter use · ☆ pin · ✎ edit your description',
  actThinking: 'Thinking',
  actTools: 'Using tools',
  actNotes: 'Writing',
  actToolName: '{name}',
  phaseWait: 'waiting for the model',
  phaseThink: 'thinking',
  phaseWrite: 'writing',
  phaseTool: 'running {name}',
  phaseRetry: 'retrying',
  phaseIdle: 'ready',
    toolsFailed: '{n} failed',
    cancel: 'Cancel',
    delete: 'Delete',
    queuedOne: 'Queued: 1',
    queuedMany: 'Queued: {n}',
    queueHeldFailed: 'Not sent — the last turn ended on an error, so this queue is held.',
    queueHeldStopped: 'Not sent — you stopped the last turn, so this queue is held.',
    queueHeldSend: 'Send anyway',
    queueHeldSendTitle: 'Send the queued messages now, on top of the unfinished turn',
    pctUsed: '{n}% used',
    spent: '{n} of {total} used',
    allowOnce: 'Allow',
    allowAlways: 'Always allow',
    approvalAlwaysDone: 'Approved from now on. The approval switch in the sidebar asks again.',
    approvalNoMemory: 'Asks every time. "Always allow" remembers until you change the switch in the sidebar.',
    sysTitle: 'Desktop control',
    sysTipOff: 'Desktop control is off. Click to open it.',
    sysTipOn: 'Desktop control is on — click to stop · Ctrl+Alt+Esc stops it at once',
    sysOff: 'Off',
    sysOn: 'On',
    sysEnable: 'Turn on control',
    sysDisable: 'Off',
    sysWarn:
      'The agent can see your open windows and press buttons in them — the same reach you have. Turn it off when you are done.',
    sysHotkeyHint: 'Stops instantly:',
    sysConfirmTitle: 'Turn on desktop control?',
    sysConfirmBody:
      'The agent will read your open windows and press buttons in them — anything you could do yourself. The stop key shown in the panel ends it instantly.',
    sysStopped: 'Desktop control stopped.',
    sysStoppedHotkey: 'Desktop control stopped by the hotkey.',
    sysHotkeyDown:
      'This desktop refused the global hotkey — the agent keeps control until you press Stop here.',
    sysInstallStop: 'Set up a stop key in GNOME',
    ntfyChatClosed: 'A command arrived for a chat that could not be opened.',
    sysInstallStopHint: 'Adds Ctrl+Alt+End to GNOME’s keyboard shortcuts. It stops the agent from anywhere, even when this window is hidden.',
    sysInstallStopDone: 'Done — Ctrl+Alt+End now stops desktop control.',
    sysUnsupported: 'Desktop control is not available on this computer yet.',
    deny: 'Deny',
    approvalTitle: 'Allow this command?',
    errorPickModel: 'Choose another model',
    profileSection: 'Your profile',
    accountSection: 'Users & lock',
    accountProfileHead: 'This profile',
    accountProfileHint: 'Chats, settings, profile picture and API keys in this profile belong only to this person. Rename the profile here. The name the app uses for you is set in Your profile. Switching users returns to the lock screen.',
    accountLockBtn: 'Lock / switch user',
    accountPasswordHead: 'Change password',
    accountSetPasswordHead: 'Set a password',
    accountPasswordHintNoPw: 'This profile has no password yet. Set one to protect this profile and encrypt its saved API keys.',
    accountSetPasswordBtn: 'Set password',
    accountRemovePwBtn: 'Remove password',
    accountRemovePwConfirm: 'Remove the password from this profile? Anyone using this computer will be able to open it.',
    accountPwRemoved: 'Password removed',
    accountCurrentPw: 'Current password',
    accountNewPw: 'New password',
    accountConfirmPw: 'Confirm new password',
    accountChangePwBtn: 'Change password',
    accountPasswordHint: 'Your password encrypts this profile’s saved API keys. Changing it re-encrypts them; a forgotten password cannot recover this profile.',
    accountPwWrong: 'Current password is wrong',
    accountPwWeak: 'New password must be at least 4 characters',
    accountPwMismatch: 'The new passwords do not match',
    accountPwChanged: 'Password changed',
    accountPwFailed: 'Could not change the password',
    accountPwRekeyFailed: 'Could not re-encrypt saved API keys; password was not changed',
    accountLockFailed: 'Could not lock the screen',
    accountRenameBtn: 'Rename',
    accountRenameSave: 'Save',
    accountRenameCancel: 'Cancel',
    accountRenamed: 'Profile name changed',
    accountRenameInvalid: 'Enter a name of 1 to 32 characters',
    accountRenameTaken: 'Another profile already uses this name',
    accountRenameFailed: 'Could not rename the profile',
    profileDeleteBtn: 'Delete profile',
    profileDeletePwLabel: 'Password',
    profileDeleteTitle: 'Delete this profile?',
    profileDeleteSub: 'Chats, files and API keys in this profile are removed from this computer for good. This cannot be undone. Chat copies saved in your project folders stay there.',
    profileDeleteMeta: 'After deleting, the app goes back to the lock screen.',
    profileDeleteAction: 'Delete profile',
    profileDeleteFailed: 'Could not delete the profile.',
    profileDeleteNeedPw: 'Enter this profile’s password first.',
    profileDeleteWrongPw: 'The password is wrong.',
    profileDeleteDone: 'Profile deleted. Going back to the lock screen…',
    accountNoAccount: 'No local user is signed in',
    profilePictureHead: 'Profile picture',
    profilePicturePick: 'Choose a picture',
    profilePictureRemove: 'Remove',
    profilePictureHint: 'Shown on the lock screen and next to your messages. It stays on this computer and is not sent to any model.',
    profilePictureFailed: 'That picture could not be opened.',
    cropTitle: 'Position your picture',
    cropZoomLabel: 'Zoom',
    cropHint: 'Drag to move. Use the slider or the mouse wheel to zoom.',
    cropOk: 'Use picture',
    profileNameHead: 'What should we call you?',
    profileGreetLabel: 'Greet me by name',
    profileToneHead: 'How should answers sound?',
    toneDefault: 'Default',
    toneCasual: 'Casual',
    tonePolite: 'Polite',
    toneConcise: 'Short and direct',
    toneDetailed: 'Detailed, step by step',
    profileUseHead: 'What do you use the app for?',
    useAny: 'A bit of everything',
    useCode: 'Writing software',
    useDocs: 'Documents and writing',
    useStudy: 'Studying',
    useBusiness: 'Business or online shop',
    useContent: 'Creating content',
    profileStartersLabel: 'Show example questions in a new chat',
    profileSentHint: 'Your name and these choices are sent to the model provider along with your messages.',
    greetName: 'Hello, {name}',
    askAny1: 'What can you help me with?',
    askAny2: 'Help me plan my day',
    askAny3: 'Summarise a file for me',
    askCode1: 'Explain the code in this folder',
    askCode2: 'Find and fix a bug',
    askCode3: 'Build me a simple web page',
    askDocs1: 'Draft a polite email',
    askDocs2: 'Summarise this document',
    askDocs3: 'Check my writing for mistakes',
    askStudy1: 'Explain a topic simply',
    askStudy2: 'Quiz me on what I just read',
    askStudy3: 'Make me a study plan',
    askBusiness1: 'Write a product description',
    askBusiness2: 'Draft a reply to a customer',
    askBusiness3: 'Help me work out a price',
    askContent1: 'Give me ten video ideas',
    askContent2: 'Write a short clip script',
    askContent3: 'Write a caption for my post',
    recommendedBadge: 'Recommended',
    recommendedTip: 'Tested to work with the app on a free account',
    outsideTitle: 'Let this chat use another folder?',
    outsideSub: 'The AI is about to leave this chat’s folder.',
    outsideOnce: 'Allow',
    outsideAll: 'Allow all',
    outsideHint: '“Allow all” lasts until this chat is closed · Esc = cancel',
    approvalSub: 'The agent wants to run',
    approvalSub2: 'in this folder.',
    signOutTitle: 'Sign out on this computer?',
    signOutSub:
      'The saved login token will be deleted from this computer. The next start will ask you to sign in again.',
    signOutMeta: 'This does not delete your chats or files.',
    waitingForYou: 'Waiting for you — nothing runs until you choose',
    thinkingShow: 'Show thinking',
    thinkingHide: 'Hide thinking',
    noticeCountdown: '{n}s',
    themeToLight: 'Switch to light theme',
    themeToDark: 'Switch to dark theme',
    imageViewerLabel: 'Picture',
    imageViewerClose: 'Close picture',
    you: 'You',
    assistant: 'NTAPI',
    system: 'System',
    aboutSection: 'About',
    aboutApp: 'NTAPI',
    aboutVersion: 'Version',
    aboutDeveloper: 'Developer',
    aboutNameEn: 'Name (English)',
    aboutNameTh: 'Name (Thai)',
    aboutNickname: 'Nickname',
    aboutEmail: 'Email',
    aboutBug: 'Report a bug',
    aboutBugDesc: 'Found a bug? Send an email — I read every report.',
    aboutDonation: 'Buy me a coffee',
    aboutQrDesc: 'Scan the QR code to support a coffee',
    aboutLicence: 'Third-party licences',
    aboutLegalText: 'NTAPI has no affiliation with and is not endorsed by any model provider. It is free to use with your own keys · it bundles third-party software under their licences. Some provider sign-in links carry the developer\'s referral code — signing up that way never changes your price, quota or rights.',
    aboutSecurityOpen: 'Security policy',
    aboutNoticesOpen: 'Third-party software licences',
    aboutTermsOpen: 'Terms of use',
    aboutPrivacyOpen: 'Privacy notice',
    aboutLicenceOpen: 'Program licence',
    termsTitle: 'Before you start',
    termsIntro: 'NTAPI runs on your own API keys and keeps your chats on this machine. Two short documents explain the rest — please read them once.',
    termsPointKeys: 'Your keys and your chats stay on this computer; the program keeps no copy on a server.',
    termsPointProviders: 'Answers come straight from the AI provider you choose, under that provider\'s own terms.',
    termsPointPrivacy: 'The only automatic call is a random ID used to count how many people are online.',
    termsReadTerms: 'Terms of use',
    termsReadPrivacy: 'Privacy notice',
    termsAgreeHint: 'Choosing “Accept and start” means you accept the terms of use.',
    termsAccept: 'Accept and start',
    termsDecline: 'Decline and close',
    tokTitle: 'Tokens',
    tokNone: 'no data yet',
    tokCalls: '{n} calls',
    tokTotal: 'Used in this session',
    tokSent: 'Sent to the AI',
    tokSentNew: 'New tokens',
    tokSentCache: 'Tokens from cache',
    tokReceived: 'AI replied',
    tokSentPlus: 'Sent + replied',
    tokCost: 'Cost',
    tokUnit: 'tokens',
    tokUnitCache: 'tokens · cache',
    tokUnitMoney: 'USD',
    tokUnitBaht: 'baht',
    deepseekPrice: 'peak {in} in / {out} out per 1M',
    tokGroupSession: 'Session total',
    tokGroupSent: 'What was sent',
    tokCompare: 'Last two turns',
    tokTurnCol: 'Turn',
    tokTotalCol: 'New + replied',
    tokDeltaCol: 'vs prev',
    tokTurnPrev: 'Previous turn',
    tokTurnNow: 'Current turn',
    tokFree: 'Free',
    tokNoPrice: 'unknown price',
    updatesSection: 'Updates',
    updateCurrent: 'Current version',
    checkUpdates: 'Check for updates',
    updateIdle: 'Updates are checked automatically every 6 hours.',
    updateChecking: 'Checking for updates…',
    updateLatest: 'You are on the latest version.',
    updateAvailable: 'Version {v} is available.',
    updateSizeFull: 'installer {s}',
    updateDownloadingBytes: '{got} of {total} ({p}%)',
    updateReadySize: '{s} downloaded',
    forcedUpdateSize: 'The whole installer is {s}.',
    updateDownload: 'Download update',
    updateDownloading: 'Downloading... {p}%',
    updateReady: 'Version {v} is ready.',
    updateInstall: 'Install & restart',
    updateInstalling: 'Installing... the app will close and reopen on its own.',
    notifyDone: 'Session finished',
    updateDev: 'Auto-update works in the installed build only.',
    updateError: 'Update check failed: {e}',
    forcedUpdateTitle: 'Update required',
    forcedUpdateLine:
      'This build is {n} releases behind. The small-update files that would make this a quick download have been cleaned up, so the next step is the full installer.',
    forcedUpdateLinePlain:
      'This build is too far behind for a small update, so the next step is the full installer.',
    forcedUpdateStart: 'Download the update',
    forcedUpdateQuit: 'Quit NTAPI',
    updateThanksTitle: 'Updated',
    updateThanksLine:
      'Everything is where you left it. If NTAPI is useful to you, a coffee is always welcome.',
    sponsorSoundOn: 'Play ad sound',
    sponsorSoundOff: 'Mute ad',
    providerModels: 'models',
    providerModelsLabel: 'models',
    providerErrorLabel: 'error',
    providerRefresh: 'Refresh',
    providerRefreshTitle: 'Test connection and refresh model list',
    providerRefreshBusy: 'Refreshing…',
    providerSaved: 'Saved.',
    providerRefreshed: 'Catalog refreshed.',
    providerRefreshFailed: 'Refresh failed',
  },
  th: {
    // Browser control (chip next to the language button).
    errorPrefix: 'ข้อผิดพลาด',
    errorBannerClose: 'กดเพื่อปิดข้อความนี้',
    errorRetry: 'ลองอีกครั้ง',
    errorRetryHint: 'ส่งคำขอล่าสุดซ้ำให้ ไม่ต้องพิมพ์ใหม่',
    errorRetryBusy: 'ยังทำงานอยู่ — กดลองอีกครั้งเมื่อเทิร์นนี้จบ',
    errorRetryFailed: 'เริ่มเทิร์นเดิมซ้ำไม่สำเร็จ',
    turnUnfinished: 'เทิร์นก่อนหน้าถูกตัดกลางคัน ยังไม่จบ — กด "ลองอีกครั้ง" เพื่อทำต่อจากจุดเดิมได้เลย',
    sponsorSoundOn: 'เปิดเสียงโฆษณา',
    sponsorSoundOff: 'ปิดเสียงโฆษณา',
    updateOverlayTitle: 'กำลังอัปเดต NTAPI…',
    updateOverlayLine: 'โปรแกรมจะปิดตัวเองเพื่อติดตั้งอัปเดต แล้วเปิดกลับมาเอง',
    updateOverlayHint: 'ไม่ต้องกดเปิดใหม่ ปล่อยไว้ได้เลย หน้าต่างนี้จะหายไปเอง',
    updatedToast: 'อัปเดตเป็น v{v} แล้ว — ทุกอย่างอยู่ที่เดิม',
    browserTitle: 'ควบคุมเบราว์เซอร์',
    browserWaiting: 'รอส่วนขยาย',
    browserConnected: 'พร้อมใช้งาน',
    browserExtension: 'ส่วนขยาย (ติดตั้งครั้งเดียว)',
    browserOpenFolder: 'เปิดโฟลเดอร์',
    browserCopyExtensions: 'คัดลอก',
    browserChipWaiting: 'ควบคุมเบราว์เซอร์: รอส่วนขยาย',
    browserChipOn: 'ควบคุมเบราว์เซอร์: พร้อมใช้งาน',
    browserCopied: 'คัดลอกแล้ว',
    reactedWith: 'NTAPI ใส่รีแอคชันในข้อความนี้',
    browserNotInstalled: 'ไม่พบโฟลเดอร์ส่วนขยายในบิลด์นี้',
    browserDebugBarNote: 'ระหว่างที่ AI ทำงาน Chrome จะขึ้นแถบสีเหลือง อย่าปิดแถบนั้น',
    browserEngineLabel: 'เบราว์เซอร์ที่ใช้',
    browserEngineInternal: 'เบราว์เซอร์ NTAPI',
    browserEngineExtension: 'ส่วนขยาย Chrome',
    browserWindowLabel: 'หน้าต่างเบราว์เซอร์ NTAPI',
    browserOpenBrowser: 'เปิดเบราว์เซอร์',
    browserOpenFailed: 'เปิดหน้าต่างเบราว์เซอร์ไม่สำเร็จ',
    browserChipInternalOn: 'ควบคุมเบราว์เซอร์: เบราว์เซอร์ NTAPI พร้อมใช้งาน',
    browserInternalReady: 'เบราว์เซอร์ NTAPI พร้อมใช้งาน — หน้าเว็บจะเปิดในหน้าต่างของโปรแกรมนี้',
    browserInternalNote: 'ไม่ต้องติดตั้งส่วนขยาย ใช้โปรไฟล์แยก จึงยังไม่ได้ล็อกอินเว็บที่คุณใช้ใน Chrome',
    pause: 'พัก',
    play: 'ทำต่อ',
    activityFailed: 'ล้มเหลว',
    workspace: 'โฟลเดอร์งาน',
    savedSessions: 'แชทที่บันทึกไว้',
    new: '+ ใหม่',
    status: 'สถานะ',
    credits: 'โควตาวันนี้',
    bonus: 'เครดิตโบนัส',
    lane: 'เลน',
    resets: 'รีเซ็ตใน',
    refreshStatus: 'อัปเดตสถานะ',
    attach: 'แนบไฟล์',
    stop: 'หยุด',
    send: 'ส่ง',
    idle: 'พร้อมใช้งาน',
    working: 'กำลังทำงาน…',
    restoring: 'กำลังกลับไปยังแชทล่าสุด…',
    placeholderIdle: 'พิมพ์ให้ NTAPI สร้าง แก้ หรืออธิบาย… (Enter ส่ง, Shift+Enter ขึ้นบรรทัดใหม่)',
    placeholderBusy: 'AI กำลังทำงาน — Enter ส่งเข้าเทิร์น, Ctrl+Enter เข้าคิว',
    placeholderCompacting: 'กำลังย่อบทสนทนา — รอสักครู่ ยังส่งข้อความไม่ได้',
    compactingWait: 'กำลังย่อบทสนทนาอยู่ — ส่งข้อความได้เมื่อย่อเสร็จแล้ว',
    compactingEst: 'กำลังย่อบทสนทนา ~{pct}% · {secs} วินาที (ประมาณการ)',
    workingBadge: 'กำลังทำงาน',
    doneHint: '✓ เสร็จแล้ว',
    stoppedHint: '■ หยุดแล้ว',
    failedHint: '⚠ จบด้วยข้อผิดพลาด',
    doneRowHint: 'เสร็จแล้ว — ยังไม่ได้เปิดดู',
    steerSent: 'ส่งเข้าเทิร์นที่กำลังทำงานแล้ว',
    holdCountdown: 'จะส่งในอีก {n} วิ · {what}',
    holdWhatSteer: 'ส่งเข้าเทิร์นที่กำลังทำ',
    holdWhatQueue: 'เข้าคิว',
    holdEdit: 'แก้ไข',
    holdCancel: 'ยกเลิก',
    holdDropped: 'ยกเลิกแล้ว',
    undoSendPartial: 'หยุดคำตอบแล้ว แต่ลบข้อความออกจากแชทนี้ไม่ได้',
    undoCountdown: 'แก้ไขได้อีก {n} วิ',
    guideSkip: 'ข้าม',
    guideNext: 'ถัดไป',
    guideDone: 'เข้าใจแล้ว',
    guideSettingsTitle: 'เริ่มที่ปุ่มตั้งค่า',
    guideSettingsText: 'คีย์ที่ให้ NTAPI คุยกับ AI อยู่ที่หน้าตั้งค่า — กดปุ่มนี้ก่อน',
    guideProvidersTitle: 'ใส่คีย์สักเจ้าเดียว',
    guideProvidersText: 'ไปที่หัวข้อ “ผู้ให้บริการ” แล้ววางคีย์ลงในการ์ดของเจ้าที่ใช้ หรือล็อกอิน FreePi ที่ใช้ฟรีก็ได้ เสร็จแล้วปิดหน้าต่างนี้',
    guideModelTitle: 'เลือกโมเดล',
    guideModelText: 'จะเห็นเฉพาะโมเดลที่มีคีย์อยู่แล้ว — ติ๊ก “เฉพาะฟรี” ถ้าไม่อยากเห็นตัวเสียเงิน',
    guideSendTitle: 'พิมพ์แล้วกด Enter',
    guideSendText: 'ถามด้วยภาษาธรรมดา เช่น “อธิบายโฟลเดอร์นี้ให้หน่อย” · Shift+Enter ขึ้นบรรทัดใหม่',
    jumpToBottom: 'ล่าสุด',
    untitled: 'แชทไม่มีชื่อ',
    rename: 'เปลี่ยนชื่อ',
    noSessions: 'ยังไม่มีแชทที่บันทึกไว้',
    searchChats: 'ค้นหาแชท',
    noSessionMatches: 'ไม่พบแชทที่ตรงกับคำค้น',
    exportChat: 'ส่งออกเป็น Markdown…',
    exportSaved: 'บันทึกไว้ที่ {path}',
    currentBadge: 'ปัจจุบัน',
    sessionMenuHint: 'คลิกขวาเพื่อเปลี่ยนชื่อหรือลบ',
    settings: 'ตั้งค่า',
    settingsSub: 'ที่เก็บไฟล์ของแอปนี้ — ทุกอย่างอยู่ในโฟลเดอร์เดียว ก๊อปหรือแบ็กอัปได้ทั้งก้อน',
    appearanceTab: 'หน้าตาแอป',
    chatBackground: 'พื้นหลังแชท',
    autoCompactHead: 'บริบท',
    autoCompactLabel: 'ย่อบทสนทนาอัตโนมัติเมื่อใกล้เต็ม',
    autoCompactHint:
      'เมื่อแชทใกล้เต็มความจำของโมเดล แอปจะหยุดพัก สรุปส่วนเก่าให้สั้นลง แล้วทำงานที่ค้างไว้ต่อให้เอง — ปิดสวิตช์นี้ งานยาว ๆ อาจหยุดกลางทางเพราะไม่มีที่เหลือ',
    askModelHead: 'ถามโมเดลเจ้าอื่น',
    askModelHint:
      'เลือกเจ้าที่โมเดลในแชทถามได้ หรือมอบงานให้เป็นผู้ช่วย (อ่านและแก้ไฟล์ในโฟลเดอร์งานได้) — เรียกเฉพาะเจ้าที่บันทึกคีย์ไว้เท่านั้น',
    chatBackgroundHint:
      'เลือกรูปแล้วโปรแกรมจะก๊อปเก็บไว้ในโฟลเดอร์ของตัวเอง แล้ววาดเป็นพื้นหลังหลังแชท — ไม่มีการอัปโหลดไปที่ไหน',
    chooseImage: 'เลือกรูป…',
    removeBackground: 'ลบพื้นหลัง',
    backgroundSet: 'ตั้งพื้นหลังแชทแล้ว',
    backgroundRemoved: 'ลบพื้นหลังแชทแล้ว',
    backgroundTooBig: 'รูปใหญ่เกิน 20 MB — เลือกรูปที่เล็กลง',
    backgroundUnsupported: 'ไฟล์นี้ไม่ใช่รูปที่โปรแกรมวาดได้',
    backgroundFailed: 'อ่านรูปไม่ได้',
    adFrom: 'โฆษณาจาก FREEPI.AI',
    provider: 'ผู้ให้บริการ',
    coarenaSection: 'Coarena',
    coarenaKeyLabel: 'คีย์ API',
    coarenaSave: 'บันทึก',
    coarenaRemove: 'ลบออก',
    coarenaRemoveTitle: 'ลบคีย์ Coarena?',
    coarenaRemoveSub:
      'โมเดล Coarena จะหายจากรายการ โมเดลที่กำลังทำงานอยู่จะใช้ต่อจนจบเทิร์น',
    coarenaConfigured: 'ตั้งค่าแล้ว',
    coarenaUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    keysUnreadable:
      'ปลดล็อกคีย์ที่บันทึกไว้ไม่ได้บนเครื่องนี้: {names} — ผู้ให้บริการจะยังไม่ขึ้นจนกว่าจะกรอกคีย์ใหม่ที่ ตั้งค่า → ผู้ให้บริการ',
    coarenaNotConfigured: 'ยังไม่มีคีย์ — โมเดล Coarena จะไม่แสดง',
    coarenaEncrypted: 'เข้ารหัสแล้ว',
    coarenaPlaintext: 'บันทึกโดยไม่เข้ารหัส',
    coarenaLimits: 'ขีดจำกัด',
    coarenaGetKey: 'ขอคีย์ที่ coarena.ai',
    coarenaBuy: 'ซื้อเครดิตที่ coarena.ai',
    coarenaSaved: 'บันทึกคีย์ Coarena แล้ว',
    coarenaUnverified: 'ติดต่อ Coarena ไม่ได้ — บันทึกคีย์แบบยังไม่ยืนยัน',
    coarenaSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    coarenaRemoved: 'ลบคีย์ Coarena แล้ว',
    coarenaModelSwitched: 'โมเดลที่บันทึกไว้ใช้ไม่ได้แล้ว — เปลี่ยนเป็น',
    zroSection: 'Zro',
    zroKeyLabel: 'คีย์ API',
    zroSave: 'บันทึก',
    zroRemove: 'ลบออก',
    zroRemoveTitle: 'ลบคีย์ Zro?',
    zroRemoveSub: 'โมเดล Zro จะหายจากรายการ โมเดลที่กำลังทำงานอยู่จะใช้ต่อจนจบเทิร์น',
    zroConfigured: 'ตั้งค่าแล้ว',
    zroUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    zroNotConfigured: 'ยังไม่มีคีย์ — โมเดล Zro จะไม่แสดง',
    zroGetKey: 'ขอคีย์ที่ zro.moonmath.ai',
    zroBuy: 'ซื้อเครดิตที่ zro.moonmath.ai',
    zroSaved: 'บันทึกคีย์ Zro แล้ว',
    zroUnverified: 'ติดต่อ Zro ไม่ได้ — บันทึกคีย์แบบยังไม่ยืนยัน',
    zroSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    zroRemoved: 'ลบคีย์ Zro แล้ว',
    nvidiaSection: 'NVIDIA',
    nvidiaKeyLabel: 'คีย์ API',
    nvidiaSave: 'บันทึก',
    nvidiaRemove: 'ลบออก',
    nvidiaRemoveTitle: 'ลบคีย์ NVIDIA?',
    nvidiaRemoveSub: 'โมเดล NVIDIA จะหายจากรายการ โมเดลที่กำลังทำงานอยู่จะใช้ต่อจนจบเทิร์น',
    nvidiaConfigured: 'ตั้งค่าแล้ว',
    nvidiaUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    nvidiaNotConfigured: 'ยังไม่มีคีย์ — โมเดล NVIDIA จะไม่แสดง',
    nvidiaGetKey: 'ขอคีย์ที่ build.nvidia.com',
    nvidiaBuy: 'ซื้อเครดิตที่ build.nvidia.com',
    nvidiaSaved: 'บันทึกคีย์ NVIDIA แล้ว',
    nvidiaUnverified: 'ติดต่อ NVIDIA ไม่ได้ — บันทึกคีย์แบบยังไม่ยืนยัน',
    nvidiaModelMissing: 'คีย์ใช้ได้ แต่ NVIDIA ไม่มีโมเดล DeepSeek Flash ให้บริการแล้ว',
    nvidiaSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    nvidiaRemoved: 'ลบคีย์ NVIDIA แล้ว',
    nvidiaFreeTier: 'โควตาฟรี',
    nvidiaLimits: '40/นาที · 10,000/วัน',
    tokenharborSection: 'Token Harbor',
    tokenharborKeyLabel: 'คีย์ API',
    tokenharborSave: 'บันทึก',
    tokenharborRemove: 'ลบออก',
    tokenharborRemoveTitle: 'ลบคีย์ Token Harbor?',
    tokenharborRemoveSub: 'โมเดล Token Harbor จะหายจากรายการ โมเดลที่กำลังทำงานอยู่จะใช้ต่อจนจบเทิร์น',
    tokenharborConfigured: 'ตั้งค่าแล้ว',
    tokenharborUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    tokenharborNotConfigured: 'ยังไม่มีคีย์ — โมเดล Token Harbor จะไม่แสดง',
    tokenharborGetKey: 'ขอคีย์ที่ tokenharbor.ai',
    tokenharborBuy: 'ซื้อเครดิตที่ tokenharbor.ai',
    tokenharborSaved: 'บันทึกคีย์ Token Harbor แล้ว',
    tokenharborUnverified: 'ติดต่อ Token Harbor ไม่ได้ — บันทึกคีย์แบบยังไม่ยืนยัน',
    tokenharborModelMissing: 'คีย์ใช้ได้ แต่ยังไม่ได้เปิด free models ในหน้า dashboard ของ Token Harbor',
    tokenharborSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    tokenharborRemoved: 'ลบคีย์ Token Harbor แล้ว',
    tokenharborFreeTier: 'โควตาฟรี',
    tokenharborLimits: 'โควตารายสัปดาห์',
    tokenrouterSection: 'TokenRouter',
    tokenrouterKeyLabel: 'คีย์ API',
    tokenrouterSave: 'บันทึก',
    tokenrouterRemove: 'ลบออก',
    tokenrouterRemoveTitle: 'ลบคีย์ TokenRouter?',
    tokenrouterRemoveSub: 'โมเดล TokenRouter จะหายจากรายการ โมเดลที่กำลังทำงานอยู่จะใช้ต่อจนจบเทิร์น',
    tokenrouterConfigured: 'ตั้งค่าแล้ว',
    tokenrouterUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    tokenrouterNotConfigured: 'ยังไม่มีคีย์ — โมเดล TokenRouter จะไม่แสดง',
    tokenrouterGetKey: 'ขอคีย์ที่ tokenrouter.com',
    tokenrouterBuy: 'เติมเครดิตที่ tokenrouter.com',
    tokenrouterSaved: 'บันทึกคีย์ TokenRouter แล้ว',
    tokenrouterUnverified: 'ติดต่อ TokenRouter ไม่ได้ — บันทึกคีย์แบบยังไม่ยืนยัน',
    tokenrouterSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    tokenrouterRemoved: 'ลบคีย์ TokenRouter แล้ว',
    tokenrouterFreeTier: 'รุ่นฟรี',
    tokenrouterLimits: 'รุ่นฟรีไม่คิดเงิน',
    llm7Section: 'LLM7.io',
    llm7KeyLabel: 'คีย์ API',
    llm7Save: 'บันทึก',
    llm7Remove: 'ลบออก',
    llm7RemoveTitle: 'ลบโทเคน LLM7.io?',
    llm7RemoveSub: 'โมเดล LLM7.io จะหายจากรายการ โมเดลที่กำลังทำงานอยู่จะใช้ต่อจนจบเทิร์น',
    llm7Configured: 'ตั้งค่าแล้ว',
    llm7Unreadable: 'โทเคนนี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    llm7NotConfigured: 'ยังไม่มีโทเคน — โมเดล LLM7.io จะไม่แสดง',
    llm7GetKey: 'ขอโทเคนที่ dash.llm7.io',
    llm7Buy: 'เติมเครดิตที่ dash.llm7.io',
    llm7Saved: 'บันทึกโทเคน LLM7.io แล้ว',
    llm7Unverified: 'LLM7.io ยืนยันโทเคนไม่ได้ — บันทึกไว้แบบยังไม่ยืนยัน',
    llm7SaveFailed: 'บันทึกโทเคนไม่สำเร็จ:',
    llm7Removed: 'ลบโทเคน LLM7.io แล้ว',
    llm7FreeTier: 'โมเดลฟรี (turbo)',
    llm7Limits: '100K โทเคน/วัน · 60/นาที',
    deepseekSection: 'DeepSeek',
    deepseekKeyLabel: 'คีย์ API',
    deepseekSave: 'บันทึก',
    deepseekRemove: 'ลบออก',
    deepseekRemoveTitle: 'ลบคีย์ DeepSeek?',
    deepseekRemoveSub:
      'โมเดล DeepSeek จะหายจากรายการ เทิร์นที่กำลังทำอยู่จะจบก่อน และแชทนี้จะอยู่กับ DeepSeek จนกว่าคุณจะเปลี่ยนเอง',
    deepseekConfigured: 'ตั้งค่าแล้ว',
    deepseekUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    deepseekNotConfigured: 'ยังไม่มีคีย์ — โมเดล DeepSeek จะไม่แสดง',
    deepseekGetKey: 'ขอคีย์ที่ platform.deepseek.com',
    deepseekBuy: 'เติมเครดิตที่ platform.deepseek.com',
    deepseekSaved: 'บันทึกคีย์ DeepSeek แล้ว',
    deepseekUnverified: 'ติดต่อ DeepSeek ไม่ได้ — บันทึกคีย์แบบยังไม่ยืนยัน',
    deepseekSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    deepseekRemoved: 'ลบคีย์ DeepSeek แล้ว',
    deepseekMeterLabel: 'จ่ายตามโทเคน',
    deepseekLimits: 'ราคา peak $0.30 เข้า / $1.20 ออก ต่อ 1M',
    openaiSection: 'ChatGPT',
    openaiKeyLabel: 'คีย์ API',
    openaiSave: 'บันทึก',
    openaiRemove: 'ลบออก',
    openaiRemoveTitle: 'ลบคีย์ ChatGPT?',
    openaiRemoveSub:
      'โมเดล ChatGPT จะหายจากรายการ เทิร์นที่กำลังทำอยู่จะจบก่อน และแชทนี้จะอยู่กับ ChatGPT จนกว่าคุณจะเปลี่ยนเอง',
    openaiConfigured: 'ตั้งค่าแล้ว',
    openaiUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    openaiNotConfigured: 'ยังไม่มีคีย์ — โมเดล ChatGPT จะไม่แสดง',
    openaiGetKey: 'ขอคีย์ที่ platform.openai.com',
    openaiBuy: 'เติมเครดิตที่ platform.openai.com',
    openaiSaved: 'บันทึกคีย์ ChatGPT แล้ว',
    openaiUnverified: 'ติดต่อ OpenAI ไม่ได้ — บันทึกคีย์แบบยังไม่ยืนยัน',
    openaiSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    openaiRemoved: 'ลบคีย์ ChatGPT แล้ว',
    openaiMeterLabel: 'จ่ายตามโทเคน',
    openaiLimits: 'ราคาต่างกันตามโมเดล',
    openaiPrice: '{in} เข้า / {out} ออก ต่อ 1M',
    anthropicSection: 'Claude',
    anthropicSave: 'บันทึก',
    anthropicRemove: 'ลบออก',
    anthropicRemoveTitle: 'ลบคีย์ Claude?',
    anthropicRemoveSub:
      'โมเดล Claude จะหายจากรายการ เทิร์นที่กำลังทำอยู่จะจบก่อน และแชทนี้จะอยู่กับ Claude จนกว่าคุณจะเปลี่ยนเอง',
    anthropicConfigured: 'ตั้งค่าแล้ว',
    anthropicUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    anthropicNotConfigured: 'ยังไม่มีคีย์ — โมเดล Claude จะไม่แสดง',
    anthropicGetKey: 'ขอคีย์ที่ platform.claude.com',
    anthropicBuy: 'เติมเครดิตที่ platform.claude.com',
    anthropicSaved: 'บันทึกคีย์ Claude แล้ว',
    anthropicUnverified: 'ติดต่อ Anthropic ไม่ได้ — บันทึกคีย์แบบยังไม่ยืนยัน',
    anthropicSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    anthropicRemoved: 'ลบคีย์ Claude แล้ว',
    anthropicMeterLabel: 'จ่ายตามโทเคน',
    anthropicPrice: '{in} เข้า / {out} ออก ต่อ 1M',
    anthropicLimits: 'Claude Opus 4.5 $5 เข้า / $25 ออก ต่อ 1M',
    grokMeterLabel: 'จ่ายตามโทเคน',
    grokPrice: '{in} เข้า / {out} ออก ต่อ 1M',
    grokLimits: 'Grok 4.1 $3 เข้า / $15 ออก ต่อ 1M',
    googleSection: 'Gemini',
    googleSave: 'บันทึก',
    googleRemove: 'ลบออก',
    googleRemoveTitle: 'ลบคีย์ Gemini?',
    googleRemoveSub:
      'โมเดล Gemini จะหายจากรายการ เทิร์นที่กำลังทำอยู่จะจบก่อน และแชทนี้จะอยู่กับ Gemini จนกว่าคุณจะเปลี่ยนเอง',
    googleConfigured: 'ตั้งค่าแล้ว',
    googleUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    googleNotConfigured: 'ยังไม่มีคีย์ — โมเดล Gemini จะไม่แสดง',
    googleGetKey: 'ขอคีย์ที่ aistudio.google.com',
    googleBuy: 'จัดการการชำระเงินที่ aistudio.google.com',
    googleSaved: 'บันทึกคีย์ Gemini แล้ว',
    googleUnverified: 'ติดต่อ Gemini ไม่ได้ — บันทึกคีย์แบบยังไม่ยืนยัน',
    googleSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    googleRemoved: 'ลบคีย์ Gemini แล้ว',
    zaiSection: 'z.ai',
    zaiSave: 'บันทึก',
    zaiRemove: 'ลบออก',
    zaiRemoveTitle: 'ลบคีย์ z.ai?',
    zaiRemoveSub: 'โมเดล z.ai จะหายจากรายการ โมเดลที่กำลังทำงานอยู่จะใช้ต่อจนจบเทิร์น',
    zaiConfigured: 'ตั้งค่าแล้ว',
    zaiUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    zaiNotConfigured: 'ยังไม่มีคีย์ — โมเดล z.ai จะไม่แสดง',
    zaiGetKey: 'ขอคีย์ที่ z.ai',
    zaiBuy: 'เติมเงินที่ z.ai',
    zaiSaved: 'บันทึกคีย์ z.ai แล้ว',
    zaiUnverified: 'ติดต่อ z.ai ไม่ได้ — บันทึกคีย์ไว้โดยยังไม่ตรวจ',
    zaiSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    zaiRemoved: 'ลบคีย์ z.ai แล้ว',
    openrouterSection: 'OpenRouter',
    openrouterSave: 'บันทึก',
    openrouterRemove: 'ลบออก',
    openrouterRemoveTitle: 'ลบคีย์ OpenRouter?',
    openrouterRemoveSub: 'โมเดล OpenRouter จะหายจากรายการ โมเดลที่กำลังทำงานอยู่จะใช้ต่อจนจบเทิร์น',
    openrouterConfigured: 'ตั้งค่าแล้ว',
    openrouterUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    openrouterNotConfigured: 'ยังไม่มีคีย์ — โมเดล OpenRouter จะไม่แสดง',
    openrouterGetKey: 'ขอคีย์ที่ openrouter.ai',
    openrouterBuy: 'เติมเงินที่ openrouter.ai',
    openrouterSaved: 'บันทึกคีย์ OpenRouter แล้ว',
    openrouterUnverified: 'ติดต่อ OpenRouter ไม่ได้ — บันทึกคีย์ไว้โดยยังไม่ตรวจ',
    openrouterSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    openrouterRemoved: 'ลบคีย์ OpenRouter แล้ว',
    kiloSection: 'Kilo',
    kiloSave: 'บันทึก',
    kiloRemove: 'ลบออก',
    kiloRemoveTitle: 'ลบคีย์ Kilo?',
    kiloRemoveSub: 'โมเดล Kilo จะหายจากรายการ โมเดลที่กำลังทำงานอยู่จะใช้ต่อจนจบเทิร์น',
    kiloConfigured: 'ตั้งค่าแล้ว',
    kiloUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    kiloNotConfigured: 'ยังไม่มีคีย์ — โมเดล Kilo จะไม่แสดง',
    kiloGetKey: 'ขอคีย์ที่ app.kilo.ai',
    kiloBuy: 'เติมเงินที่ app.kilo.ai',
    kiloSaved: 'บันทึกคีย์ Kilo แล้ว',
    kiloUnverified: 'ติดต่อ Kilo ไม่ได้ — บันทึกคีย์ไว้โดยยังไม่ตรวจ',
    kiloSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    kiloRemoved: 'ลบคีย์ Kilo แล้ว',
    cloudflareSection: 'Cloudflare',
    cloudflareKeyLabel: 'โทเคน API',
    cloudflareAccountLabel: 'ID บัญชี',
    cloudflareSave: 'บันทึก',
    cloudflareRemove: 'ลบออก',
    cloudflareRemoveTitle: 'ลบข้อมูล Cloudflare?',
    cloudflareRemoveSub: 'ลบทั้ง Account ID และ token แล้วโมเดล Cloudflare จะหายจากรายการ',
    cloudflareConfigured: 'ตั้งค่าแล้ว',
    cloudflareUnreadable: 'ข้อมูลนี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    cloudflareNotConfigured: 'ยังไม่มีข้อมูล — โมเดล Cloudflare จะไม่แสดง',
    cloudflareAccountMissing: 'ต้องกรอกทั้ง Account ID และ token — Workers AI ใช้ทั้งคู่',
    cloudflareKeyMissing: 'กรอกโทเคน API ก่อน',
    cloudflareGetKey: 'ขอ token ที่ dash.cloudflare.com',
    cloudflareBuy: 'เติมเงินที่ dash.cloudflare.com',
    cloudflareSaved: 'บันทึกข้อมูล Cloudflare แล้ว',
    cloudflareUnverified: 'ติดต่อ Cloudflare ไม่ได้ — บันทึกไว้โดยยังไม่ตรวจ',
    cloudflareSaveFailed: 'บันทึกข้อมูลไม่สำเร็จ:',
    cloudflareRemoved: 'ลบข้อมูล Cloudflare แล้ว',
    mistralSection: 'Mistral',
    mistralKeyLabel: 'คีย์ API',
    mistralSave: 'บันทึก',
    mistralRemove: 'ลบออก',
    mistralRemoveTitle: 'ลบคีย์ Mistral?',
    mistralRemoveSub: 'โมเดล Mistral จะหายจากรายการ',
    mistralConfigured: 'ตั้งค่าแล้ว',
    mistralUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    mistralNotConfigured: 'ยังไม่มีคีย์ — โมเดล Mistral จะไม่แสดง',
    mistralGetKey: 'ขอคีย์ที่ console.mistral.ai',
    mistralSaved: 'บันทึกคีย์ Mistral แล้ว',
    mistralUnverified: 'ติดต่อ Mistral ไม่ได้ — บันทึกไว้โดยยังไม่ตรวจ',
    mistralSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    mistralRemoved: 'ลบคีย์ Mistral แล้ว',
    grokSection: 'Grok',
    grokKeyLabel: 'คีย์ API',
    grokSave: 'บันทึก',
    grokRemove: 'ลบออก',
    grokRemoveTitle: 'ลบคีย์ Grok?',
    grokRemoveSub: 'โมเดล Grok จะหายจากรายการ',
    grokConfigured: 'ตั้งค่าแล้ว',
    grokUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    grokNotConfigured: 'ยังไม่มีคีย์ — โมเดล Grok จะไม่แสดง',
    grokGetKey: 'ขอคีย์ที่ console.x.ai',
    grokSaved: 'บันทึกคีย์ Grok แล้ว',
    grokUnverified: 'ติดต่อ Grok ไม่ได้ — บันทึกไว้โดยยังไม่ตรวจ',
    grokSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    grokSaveRestricted: 'บันทึกคีย์แล้ว แต่ xAI ไม่ยอมให้อ่านรายการโมเดล:',
    grokRemoved: 'ลบคีย์ Grok แล้ว',
    pollinationsSection: 'Pollinations',
    pollinationsKeyLabel: 'คีย์ API',
    pollinationsSave: 'บันทึก',
    pollinationsRemove: 'ลบออก',
    pollinationsRemoveTitle: 'ลบคีย์ Pollinations?',
    pollinationsRemoveSub: 'โมเดล Pollinations จะหายจากรายการ',
    pollinationsConfigured: 'ตั้งค่าแล้ว',
    pollinationsUnreadable: 'คีย์นี้ถูกบันทึกไว้บนเครื่องอื่นและอ่านไม่ได้ที่นี่ — กรอกใหม่',
    pollinationsNotConfigured: 'ยังไม่มีคีย์ — โมเดล Pollinations จะไม่แสดง',
    pollinationsGetKey: 'ขอคีย์ที่ pollinations.ai',
    pollinationsSaved: 'บันทึกคีย์ Pollinations แล้ว',
    pollinationsUnverified: 'ติดต่อ Pollinations ไม่ได้ — บันทึกไว้โดยยังไม่ตรวจ',
    pollinationsSaveFailed: 'บันทึกคีย์ไม่สำเร็จ:',
    pollinationsRemoved: 'ลบคีย์ Pollinations แล้ว',
    providerTileHasKey: 'มีคีย์แล้ว',
    llamacppSection: 'llama.cpp',
    llamacppLocalNote: 'ทำงานบนเครื่องคุณเอง ภาพไม่ต้องส่งออก และใช้แชทได้ด้วย (โมเดล “This machine” ในรายการ)',
    modelCollapseAll: 'ย่อทั้งหมด',
    llamacppInstall: 'ติดตั้ง',
    llamacppRemove: 'ลบโมเดล',
    llamacppRemoveTitle: 'ลบโมเดลบนเครื่องนี้?',
    llamacppRemoveSub:
      'ไฟล์น้ำหนักโมเดลและไบนารี llama.cpp จะถูกลบออกจากเครื่องนี้ — ดูรูปด้วยโมเดลบนเครื่องจะใช้ไม่ได้จนกว่าจะติดตั้งใหม่',
    llamacppRemoveAction: 'ลบ',
    llamacppCancel: 'ยกเลิก',
    llamacppEnabledLabel: 'ใช้โมเดลบนเครื่องนี้ (แชท + อ่านภาพ)',
    llamacppOff: 'ปิดอยู่ — ยังไม่ทำงานบนเครื่องนี้ จนกว่าจะเปิดสวิตช์กลับ',
    visionHintLocalOff: 'สวิตช์โมเดลในเครื่องปิดอยู่ — ตั้งค่า → ผู้ให้บริการ → llama.cpp',
    llamacppNotInstalled: 'ยังไม่ได้ติดตั้ง · 5.8 GB ครั้งแรก',
    llamacppDownloading: 'กำลังโหลด {what} — {pct}%',
    llamacppStarting: 'กำลังเริ่มโมเดลในเครื่อง…',
    llamacppReady: 'พร้อมแล้ว — จะเริ่มเองเมื่อมีภาพให้ดู',
    llamacppRunning: 'กำลังทำงานบนเครื่องนี้ (พอร์ต {port})',
    llamacppFailed: 'ไม่ทำงาน: {error}',
    llamacppCost:
      'ทางดูภาพแบบไม่เสียเงิน: โมเดลในเครื่องบรรยายภาพด้วย GPU นี้ แล้วมีแค่คำบรรยายที่เข้าบทสนทนา',
    llamacppInstallNote:
      'ดาวน์โหลดครั้งเดียว 5.8 GB ทำงานคู่กับแชท ต้องมี GPU ที่รองรับ Vulkan และหยุดเองเมื่อปิดหน้าต่าง',
    visionTitle: 'ภาพจะไปที่ไหนเมื่อ AI ดูภาพ',
    visionLabel: 'ดูภาพ:',
    visionModel: 'โมเดลนี้',
    visionLocal: 'ในเครื่องนี้',
    visionOff: 'ปิด',
    visionHintModel: 'ภาพเข้าบทสนทนา: ~1,300 โทเคนต่อภาพ และภาพออกจากเครื่องนี้',
    visionHintLocal:
      'โมเดลในเครื่องบรรยายให้: ไม่กินโทเคนสำหรับภาพ ภาพไม่ออกจากเครื่อง ~10 วิ และ GPU ไม่ว่างระหว่างนั้น',
    visionHintLocalMissing: 'ยังไม่ได้ติดตั้ง — ตั้งค่า → ผู้ให้บริการ → llama.cpp',
    visionHintOff: 'ไม่ดูภาพเลย',
    googleMeterLabel: 'จ่ายตามโทเคน',
    googlePrice: '{in} เข้า / {out} ออก ต่อ 1M',
    googleLimits: 'Gemini 2.5 Pro $1.25 เข้า / $10 ออก ต่อ 1M',
    googleFreeTier: 'โควต้าฟรีรายวัน',
    mcpSection: 'MCP',
    mcpHead: 'เซิร์ฟเวอร์ MCP',
    mcpIntro:
      'MCP เพิ่มเครื่องมือให้ AI เซิร์ฟเวอร์ทำงานด้วยสิทธิ์ของคุณ และคำอธิบายเครื่องมือเป็นข้อมูลที่ไม่น่าไว้ใจ จึงต้องอนุมัติทุกครั้งก่อนเรียก MCP tool',
    mcpEnable: 'เปิดใช้เซิร์ฟเวอร์ MCP',
    mcpSave: 'บันทึก',
    mcpSaving: 'กำลังบันทึก…',
    mcpSaved: 'บันทึกแล้ว — มีผลกับ session ใหม่',
    mcpSaveFailed: 'บันทึกไม่สำเร็จ',
    copySystemInfo: 'คัดลอกข้อมูลระบบ',
    systemInfoCopied: 'คัดลอกแล้ว',
    systemInfoFailed: 'คัดลอกไม่สำเร็จ',
    crashNotice: 'เกิดข้อผิดพลาดบางอย่าง คัดลอกข้อมูลระบบแล้วแนบไปในรายงานบั๊กได้เลย',
    crashRetry: 'ลองอีกครั้ง',
    mcpLlm7Warn:
      'บน LLM7.io โควตาฟรีอาจเรียก tool ไม่ได้ และทุก tool จะกินโทเคนรายวัน — ควรใช้ค่ายอื่นสำหรับงาน MCP',
    dataRootLabel: 'โฟลเดอร์ข้อมูลของแอป',
    outputFolders: 'โฟลเดอร์ปลายทาง',
    systemPaths: 'ตำแหน่งของระบบ',
    workspaceSection: 'โฟลเดอร์งาน',
    providersSection: 'ผู้ให้บริการ',
    appearanceSection: 'รูปลักษณ์และพฤติกรรม',
    advancedSection: 'ขั้นสูง',
    folderSettings: 'ตั้งค่าโฟลเดอร์',
    apiKeys: 'คีย์ API',
    accountsKeys: 'บัญชีและคีย์ API',
    providersIntro: 'หนึ่งการ์ดต่อหนึ่งบริษัท คีย์แต่ละอันใช้กับบริการบนการ์ดนั้นเท่านั้น',
    freepiSection: 'FreePi',
    freepiGetKey: 'สมัคร/เข้าสู่ระบบที่ freepi.ai',
    accountSettings: 'บัญชี',
    ntapiSection: 'NTAPI',
    ntapiHint: 'ใช้บัญชี NTAPI (เข้าสู่ระบบด้วย GitHub) แทน API key',
    dataLocations: 'ตำแหน่งข้อมูล',
    resetAll: 'รีเซ็ตทั้งหมด',
    accountSection: 'บัญชีของคุณ',
    accountKind: 'ล็อกอินเป็น',
    accountCredits: 'โควตาวันนี้',
    accountLane: 'เลน',
    accountFile: 'ไฟล์ล็อกอิน',
    accountTokenMissing: 'ยังไม่มีไฟล์ — จะสร้างขึ้นเมื่อล็อกอิน',
    accountTokenNote:
      'เก็บไว้ในเครื่องนี้เท่านั้น และใช้ร่วมกับ terminal CLI — ไม่ติดไปกับโฟลเดอร์แอป',
    accountError: 'อ่านบัญชีไม่ได้',
    acctNone: 'ยังไม่ได้ล็อกอิน',
    acctGuest: 'ผู้เยี่ยมชม (credits จำกัด)',
    acctMember: 'บัญชีของคุณเอง',
    signIn: 'เข้าสู่ระบบ…',
    refreshAccount: 'รีเฟรช',
    resetOtherSession: 'ปิดเซสชันที่ค้าง',
    resetSessionDone: 'ปิดเซสชันอื่นที่ค้างแล้ว — เปิดแชทใหม่ได้เลย',
    resetSessionNone: 'ไม่มีเซสชันอื่นค้างอยู่',
    resetSessionFailed: 'ปิดเซสชันค้างไม่สำเร็จ — เช็คการเชื่อมต่อแล้วลองใหม่',
    resetSessionSignedOut: 'เข้าสู่ระบบ free-pi ก่อน — การตั้งค่า → เข้าสู่ระบบ…',
    signedIn: 'ล็อกอินแล้ว — กำลังเปิดแชทให้…',
    loginTitle: 'เข้าสู่ระบบ FreePi',
    loginSub: 'ใช้บัญชี GitHub ของคุณ — เบราว์เซอร์จะเปิดขึ้นอัตโนมัติ ยืนยันรหัสด้านล่าง',
    loginStepOpen: 'เปิดหน้าเข้าสู่ระบบ GitHub',
    loginOpen: 'เปิด GitHub',
    loginOpenHint: 'กด “เปิด GitHub” เพื่อดำเนินการต่อ',
    loginStepCode: 'ยืนยันรหัสนี้',
    loginCopy: 'คัดลอก',
    loginCopied: 'คัดลอกแล้ว',
    loginWaiting: 'กำลังรอการยืนยันในเบราว์เซอร์…',
    loginOpened: 'เปิดเบราว์เซอร์แล้ว — กำลังรอการยืนยัน…',
    loginSuccess: 'เข้าสู่ระบบแล้ว — กำลังเปิดแชท…',
    loginRetry: 'ลองใหม่',
    loginError: 'เข้าสู่ระบบไม่สำเร็จ ลองใหม่อีกครั้ง',
    loginTerminal: 'ใช้ terminal แทน',
    signOut: 'ออกจากระบบ',
    signInOpened:
      'เปิดหน้าต่าง terminal แล้ว ล็อกอิน GitHub (ถ้าไม่ขึ้นเองให้พิมพ์ /login) เสร็จแล้วพิมพ์ /exit เพื่อปิดหน้าต่าง กลับมากดปุ่มนี้อีกครั้งเพื่อรีเฟรช',
    signOutConfirm: 'ออกจากระบบบนเครื่องนี้? ครั้งถัดไปจะสร้าง guest session ใหม่',
    defaultTag: 'ค่าเริ่มต้น',
    chooseFolder: 'เลือกโฟลเดอร์…',
    openFolder: 'เปิด',
    resetDefaults: 'คืนค่าเริ่มต้น',
    close: 'ปิด',
    sessionsFolder: 'ประวัติแชท',
    skillsFolder: 'ทักษะ (Skills)',
    prefsFile: 'ไฟล์ตั้งค่าแอป',
    scopeFor: 'ประวัติแชทของ',
    noWorkspaceHint: 'เลือกโฟลเดอร์งานก่อน — ตั้งค่าเหล่านี้จะอ้างอิงจากโฟลเดอร์นั้น',
    noWorkspaceChat: 'ยังไม่ได้เลือกโฟลเดอร์งาน จึงยังไม่มีประวัติแชทให้แสดง',
    open: 'เปิด',
    deleteFromDisk: 'ลบออกจากเครื่อง…',
    deleteTitle: 'ลบแชทนี้?',
    deleteSubFolder: 'ลบแชทนี้ และลบโฟลเดอร์ของแชทพร้อมไฟล์ข้างใน {count} ไฟล์ออกถาวร กู้คืนไม่ได้',
    deleteSub: 'แชทนี้จะถูกลบออกจากเครื่องถาวร กู้คืนไม่ได้',
    clearTitle: 'ล้างแชทนี้?',
    clearSub:
      'ลบข้อความและรูปที่แนบในแชทนี้ออกจากดิสก์ — ชื่อแชทและ model ยังอยู่ แชทใหม่เริ่มด้วยบริบทว่างเหมือนกดแชทใหม่ (ไม่เปลือง token เพิ่ม) ไม่แตะ skills, รูปที่ AI สร้าง หรือไฟล์ที่ดาวน์โหลด',
    clearMeta: 'แชทจะเปิดใหม่แบบว่างในโฟลเดอร์เดิม',
    clearNoFile: 'ยังไม่มีไฟล์ประวัติ — จะล้างเฉพาะข้อความที่เปิดอยู่',
    clearAction: 'ล้างแชท',
    clearDone: 'ล้างแชทแล้ว — ลบข้อความและรูปที่แนบเรียบร้อย',
    clearKeptName: 'ล้างแชทแล้ว — เก็บชื่อและ model เดิมไว้ให้',
    deleteFailed: 'ลบไม่ได้: {error}',
    deletedFromDisk: 'ลบแชทนี้ออกจากเครื่องแล้ว',
    attachPathFailed: 'อ่านที่อยู่ไฟล์ “{name}” ไม่ได้ — ใช้ปุ่มแนบไฟล์แทน',
    modelSwitchFailed: 'สลับ model ไม่ได้: {error}',
    unknownError: 'ไม่ทราบสาเหตุ',
    noticeReasoningOverflow:
      'model ใช้เพดานผลลัพธ์หมดไปกับการคิดแล้วไม่ได้ตอบเลย — ลองส่งอีกครั้ง หรือเปลี่ยนไปใช้ model ที่ไม่ใช่สายคิดก่อนตอบ',
    noticeEmptyReply:
      'ผู้ให้บริการไม่ได้ส่งคำตอบกลับมาในรอบนี้ งานจึงยังไม่เริ่ม — ส่งข้อความอีกครั้ง หรือเปลี่ยนไปใช้ model อื่น',
    noticeCompactingForRoom:
      'บริบทเกือบเต็ม — บีบประวัติให้ก่อน เพื่อให้ model มีที่พอสำหรับคำตอบ',
    noticeThinkingLoop:
      'model คิดวนซ้ำประโยคเดิม — หยุดให้แล้วและสั่งให้ทำงานขั้นถัดไปต่อ',
    noticeThinkingLoopGaveUp:
      'model ยังคิดวนซ้ำอีกรอบ — หยุดงานนี้แล้ว ส่งอีกครั้งหรือเปลี่ยนไปใช้ model อื่น',
    noticeClearUnlink: 'ปิดแชทแล้ว แต่ลบไฟล์ประวัติไม่ได้: {error}',
    noticeClearFolder: 'ล้างแชทแล้ว แต่ลบโฟลเดอร์ของแชทไม่ได้: {error}',
    clearSubFolder:
      'ลบข้อความในแชทนี้ และลบโฟลเดอร์ของแชทพร้อมไฟล์ข้างใน {count} ไฟล์ออกถาวร กู้คืนไม่ได้ · ไฟล์ที่บันทึกไว้นอกโฟลเดอร์นี้ไม่ถูกแตะ',
    chatFoldersHead: 'โฟลเดอร์ของแชท',
    chatFoldersLabel: 'แยกโฟลเดอร์ให้แชทใหม่แต่ละอัน (เฉพาะโฟลเดอร์งานนี้)',
    chatFoldersHint:
      'แต่ละแชทจะทำงานแยกกัน · /clear จะลบโฟลเดอร์ของแชทและทุกไฟล์ข้างในถาวร · โฟลเดอร์โปรเจกต์โค้ดปิดไว้เป็นค่าเริ่มต้น',
    noticeClearOutsideStore:
      'ปิดแชทแล้ว แต่ไฟล์ประวัติอยู่นอกโฟลเดอร์ของแอป จึงยังค้างอยู่ในเครื่อง',
    pinChat: 'ปักหมุดแชท',
    unpinChat: 'เอาหมุดออก',
    chatColor: 'สีของแชท',
    colorNone: 'ไม่ใช้สี',
    color_red: 'แดง',
    color_orange: 'ส้ม',
    color_yellow: 'เหลือง',
    color_green: 'เขียว',
    color_blue: 'ฟ้า',
    color_purple: 'ม่วง',
    color_pink: 'ชมพู',
    pinNeedsFile: 'แชทนี้ยังไม่มีไฟล์ประวัติ — ส่งข้อความก่อนแล้วค่อยปักหมุด',
    chooseWorkspace: 'เลือกโฟลเดอร์ทำงานก่อนครับ',
    readyHint: 'พร้อมแล้ว — กด + เพื่อเริ่มเซสชัน',
    chooseToBegin: 'เลือกโฟลเดอร์ทำงานเพื่อเริ่มต้น',
    emptyTitle: 'จะสร้างอะไรกันดี?',
    emptySub: 'เลือกโฟลเดอร์ทางซ้าย แล้วบอกงานที่ต้องการ — NTAPI ทำงานให้ที่นี่ ไม่ต้องใช้ terminal',
    emptyPickFolder: 'เลือกโฟลเดอร์',
    emptyNewChat: 'แชทใหม่',
    emptySettings: 'ตั้งค่า',
    emptyWhere: 'ไฟล์ที่สร้างและดาวน์โหลดจะอยู่ในโฟลเดอร์ที่เลือก',
    dropFiles: 'วางไฟล์เพื่อแนบ',
    removeFromQueue: 'เอาออกจากคิว',
    queueEdit: 'แก้ไข',
    queueSave: 'บันทึก',
    queueCancelEdit: 'ยกเลิก',
    queueAttach: 'แนบไฟล์ในคิว',
    queueAttachTitle: 'แนบไฟล์ให้ข้อความที่อยู่ในคิวนี้',
    queueRemoveImage: 'เอาไฟล์นี้ออก',
    queueReorder: 'ลากเพื่อสลับลำดับ',
    queuePosition: 'ลำดับที่ {n} ในคิว',
    queueEditingNote: 'กำลังแก้ — ยังไม่ส่ง',
    newSession: 'เซสชันใหม่',
    noOutput: '(ไม่มีผลลัพธ์)',
    openFile: 'เปิด',
    revealFile: 'แสดงในโฟลเดอร์',
    viewFile: 'ดู',
    playFile: 'เล่น',
    fileOpenFailed: 'เปิดไฟล์นี้ไม่ได้ — เช็คว่า path ในข้อความยังถูกอยู่ไหมคับ',
    copyPath: 'คัดลอกที่อยู่',
    pathMissing: 'ไม่มีไฟล์หรือโฟลเดอร์นี้แล้วคับ',
    fileActions: 'กดเพื่อเล่น เปิด หรือแสดงในโฟลเดอร์',
    copied: 'คัดลอกแล้ว',
    copyOutput: 'คัดลอกผลลัพธ์',
    toolRunning: 'กำลังรัน…',
    toolFailed: 'ล้มเหลว',
    toolDone: 'เสร็จ',
    askRowTitle: 'ถามโมเดลอื่น',
    askWaiting: 'กำลังรอคำตอบ',
    askAnswered: 'ตอบแล้ว',
    askFailed: 'ถามไม่สำเร็จ',
    helperRowTitle: 'ผู้ช่วย',
    helperRunning: 'กำลังทำ',
    helperDone: 'ทำเสร็จแล้ว',
    helperFailed: 'ทำไม่สำเร็จ',
    helperSent: 'มอบงานแล้ว',
    helperWaitTitle: 'รอผู้ช่วย',
    helperDo_read: 'อ่าน',
    helperDo_grep: 'ค้นหา',
    helperDo_find: 'หาไฟล์',
    helperDo_ls: 'ดูโฟลเดอร์',
    helperDo_write: 'เขียน',
    helperDo_edit: 'แก้',
    helperDo_bash: 'รันคำสั่ง',
    helperDo_think: 'คิด',
    helperNowDoing: 'กำลัง{what}',
    helperLast: 'ล่าสุด: {what}',
    helperSteps: 'ทำไปแล้ว {n} ขั้น',
    helperSeconds: '{n} วินาที',
    helperOff: 'ปิด',
    helperMenuTitle: 'เลือกผู้ช่วย (จำไว้จนกว่าจะเปลี่ยน)',
    probeUsableOnly: 'ใช้ได้จริง',
    probeUsableOnlyTitle: 'แสดงเฉพาะโมเดลที่ตอบในการตรวจครั้งล่าสุด',
    probeOk: 'ใช้ได้',
    probeFail: 'ใช้ไม่ได้',
    probeOkTip: 'ตอบกลับเมื่อ {date}',
    probeFailTip: 'ถูกปฏิเสธเมื่อ {date}: {error}',
    probeTimeout: 'ไม่ตอบภายในเวลาที่กำหนด',
    probeCardSummary: 'ใช้ได้ {ok} จาก {checked} รุ่นที่ตรวจ · มีในรายการ {listed} รุ่น',
    probeCardNotChecked: 'มีในรายการ {listed} รุ่น · ยังไม่ได้ตรวจ',
    probeNoList: 'ยังไม่มีรายการรุ่น กดอัปเดตรายการก่อน',
    probeCardLoading: 'กำลังอ่านรายการรุ่น…',
    probeTileTitle: 'ใช้ได้ {ok} จาก {listed} รุ่น',
    fetchAll: 'ดึงรายการทั้งหมด',
    fetchAllTitle: 'ดึงรายการรุ่นล่าสุดจากทุกผู้ให้บริการ แล้วตรวจว่ารุ่นไหนใช้ได้กับคีย์ที่ใส่ไว้ ทำงานเบื้องหลังได้',
    fetchAllRunning: 'กำลังทำงานเบื้องหลัง…',
    fetchAllConfirmTitle: 'ดึงรายการทั้งหมดไหม?',
    fetchAllConfirmSub: 'ดึงรายการรุ่นล่าสุดจากทุกผู้ให้บริการ แล้วส่งคำขอเล็ก ๆ หนึ่งครั้งไปยังแต่ละรุ่น (ราว {n} รุ่น จาก {p} ผู้ให้บริการ) ซึ่งใช้โควตาหรือเครดิตของคีย์ และอาจใช้เวลานาน',
    fetchAllConfirmMeta: 'ทำงานเบื้องหลัง ปิดหน้านี้แล้วคุยกับผู้ช่วยต่อได้',
    fetchAllStart: 'เริ่ม',
    fetchAllTitleLists: 'กำลังดึงรายการรุ่นล่าสุด',
    fetchAllTitleChecks: 'กำลังตรวจว่ารุ่นไหนใช้ได้',
    fetchAllWhoLists: 'กำลังดึงจาก: {names}',
    fetchAllWhoChecks: 'กำลังตรวจ: {names}',
    fetchAllWhoWait: 'กำลังเริ่ม…',
    fetchAllDoneTitle: 'เสร็จแล้ว',
    fetchAllDoneCount: 'ใช้ได้ {ok} จาก {tested} รุ่น',
    fetchAllDoneWho: 'รายการเป็นปัจจุบันแล้ว ผลเก็บไว้สำหรับคีย์เหล่านี้',
    fetchAllListErrors: 'อ่านรายการไม่ได้: {names}',
    fetchAllErrorTitle: 'หยุดเพราะเกิดข้อผิดพลาด',
    fetchAllNotice: 'ดึงรายการแล้ว ตรวจ {tested} รุ่น: ใช้ได้ {ok} · ใช้ไม่ได้ {failed}',
    helperClear: 'ไม่ใช้ผู้ช่วย',
    helperTask: 'งาน',
    helperNone: 'ยังไม่มีผู้ให้บริการให้ใช้ ใส่คีย์ API ในตั้งค่า แล้วติ๊กในหัวข้อ “ถามโมเดลเจ้าอื่น”',
    toolNoResult: 'ไม่ทราบผลลัพธ์',
    toolsUsed: 'ใช้เครื่องมือ {n} ครั้ง',
    toolsUsedOne: 'ใช้เครื่องมือ 1 ครั้ง',
    narrationMany: 'บันทึกการทำงาน {n} ช่วง',
    narrationOne: 'บันทึกการทำงาน 1 ช่วง',
    skillsNone: 'ไม่พบสกิลในเครื่องนี้',
    skillsNoneWhere: 'โฟลเดอร์ที่มี SKILL.md ถูกค้นหาใน: {paths}',
    skillsNoneMatch: 'ไม่มีสกิลที่ตรงกับคำค้นนี้',
    skillsPinned: '★ ปักหมุด',
    skillsAll: 'สกิล',
    skillsPin: 'ปักหมุดสกิลนี้',
    skillsUnpin: 'เอาดาวออก',
    skillsEditNote: 'แก้คำอธิบายของคุณ',
    skillsNotePlaceholder: 'คำของคุณสำหรับสกิลนี้ (ใช้ค้นหาได้)',
    skillsNoteSave: 'บันทึก',
    skillsNoteCancel: 'ยกเลิก',
    skillsNoteReset: 'คืนค่าเดิม',
    skillsOwnWords: 'คำอธิบายของสกิล',
    skillsHint: '↑↓ เลือก · Enter ใช้ · ☆ ปักหมุด · ✎ แก้คำอธิบาย',
  actThinking: 'กำลังคิด',
  actTools: 'กำลังใช้เครื่องมือ',
  actNotes: 'กำลังเขียน',
  actToolName: '{name}',
  phaseWait: 'รอคำตอบจากโมเดล',
  phaseThink: 'กำลังคิด',
  phaseWrite: 'กำลังเขียนคำตอบ',
  phaseTool: 'กำลังรัน {name}',
  phaseRetry: 'กำลังลองใหม่',
  phaseIdle: 'พร้อมใช้งาน',
    toolsFailed: 'ล้มเหลว {n}',
    cancel: 'ยกเลิก',
    delete: 'ลบ',
    queuedOne: 'ในคิว: 1',
    queuedMany: 'ในคิว: {n}',
    queueHeldFailed: 'ยังไม่ส่ง — เทิร์นก่อนหน้าจบด้วยข้อผิดพลาด คิวจึงหยุดรออยู่',
    queueHeldStopped: 'ยังไม่ส่ง — คุณสั่งหยุดเทิร์นก่อนหน้า คิวจึงหยุดรออยู่',
    queueHeldSend: 'ส่งเลย',
    queueHeldSendTitle: 'ส่งข้อความในคิวตอนนี้ ทั้งที่เทิร์นก่อนหน้ายังไม่จบ',
    pctUsed: 'ใช้ไป {n}%',
    spent: 'ใช้ไป {n} จาก {total}',
    allowOnce: 'อนุญาต',
    allowAlways: 'อนุมัติเสมอ',
    approvalAlwaysDone: 'อนุมัติทุกครั้งไปแล้ว — เปิดให้ถามอีกครั้งได้ที่สวิตช์การอนุมัติในแถบข้าง',
    approvalNoMemory: 'ถามทุกครั้ง · "อนุมัติเสมอ" จะจำไว้จนกว่าจะเปลี่ยนสวิตช์ในแถบข้าง',
    sysTitle: 'ควบคุมเครื่อง',
    sysTipOff: 'ควบคุมเครื่องปิดอยู่ — คลิกเพื่อเปิด',
    sysTipOn: 'เปิดควบคุมเครื่องอยู่ — คลิกเพื่อหยุด · หยุดทันที: Ctrl+Alt+Esc',
    sysOff: 'ปิดอยู่',
    sysOn: 'เปิดอยู่',
    sysEnable: 'เปิดใช้งาน',
    sysDisable: 'ปิด',
    sysWarn: 'AI จะเห็นหน้าต่างที่เปิดอยู่ และกดปุ่มในนั้นได้เท่ากับที่คุณทำได้ — ใช้เสร็จแล้วปิดด้วย',
    sysHotkeyHint: 'หยุดทันทีด้วย:',
    sysConfirmTitle: 'เปิดให้ AI ควบคุมเครื่อง?',
    sysConfirmBody:
      'AI จะอ่านหน้าต่างที่เปิดอยู่และกดปุ่มในนั้นได้ เท่ากับที่คุณทำได้เอง กดปุ่มหยุดที่แสดงในแผงนี้เพื่อหยุดได้ทันที',
    sysStopped: 'ปิดการควบคุมเครื่องแล้ว',
    sysStoppedHotkey: 'หยุดการควบคุมเครื่องด้วย hotkey แล้ว',
    sysHotkeyDown: 'ระบบนี้ไม่ให้ผูก hotkey ทั้งจอ — AI จะยังคุมอยู่จนกว่าจะกด “หยุดทันที” ที่นี่',
    sysInstallStop: 'ตั้งปุ่มหยุดฉุกเฉินใน GNOME',
    ntfyChatClosed: 'มีคำสั่งเข้ามาสำหรับแชทที่เปิดไม่ได้',
    sysInstallStopHint: 'เพิ่ม Ctrl+Alt+End ในคีย์ลัดของ GNOME กดได้จากทุกที่ แม้หน้าต่างนี้ถูกซ่อนอยู่',
    sysInstallStopDone: 'เรียบร้อย — กด Ctrl+Alt+End เพื่อหยุดการควบคุมเครื่องได้ทันที',
    sysUnsupported: 'เครื่องนี้ยังใช้การควบคุมเครื่องไม่ได้',
    deny: 'ปฏิเสธ',
    approvalTitle: 'อนุญาตให้รันคำสั่งนี้ไหม?',
    errorPickModel: 'เลือกโมเดลอื่น',
    profileSection: 'โปรไฟล์ของคุณ',
    accountSection: 'ผู้ใช้และการล็อก',
    accountProfileHead: 'โปรไฟล์นี้',
    accountProfileHint: 'แชท การตั้งค่า รูปโปรไฟล์ และคีย์ API ในโปรไฟล์นี้เป็นของคนนี้คนเดียว เปลี่ยนชื่อโปรไฟล์ได้ที่นี่ ส่วนชื่อที่ให้แอปเรียกคุณแก้ได้ที่ โปรไฟล์ของคุณ การสลับผู้ใช้จะกลับไปที่หน้าล็อกหน้าจอ',
    accountLockBtn: 'ล็อกหน้าจอ / เปลี่ยนผู้ใช้',
    accountPasswordHead: 'เปลี่ยนรหัสผ่าน',
    accountSetPasswordHead: 'ตั้งรหัสผ่าน',
    accountPasswordHintNoPw: 'โปรไฟล์นี้ยังไม่ใช้รหัสผ่าน ตั้งรหัสผ่านเพื่อป้องกันโปรไฟล์นี้และเข้ารหัสคีย์ API ที่บันทึกไว้',
    accountSetPasswordBtn: 'ตั้งรหัสผ่าน',
    accountRemovePwBtn: 'ยกเลิกรหัสผ่าน',
    accountRemovePwConfirm: 'ยกเลิกรหัสผ่านของโปรไฟล์นี้? ใครที่ใช้เครื่องนี้จะเปิดโปรไฟล์นี้ได้ทันที',
    accountPwRemoved: 'ยกเลิกรหัสผ่านแล้ว',
    accountCurrentPw: 'รหัสผ่านปัจจุบัน',
    accountNewPw: 'รหัสผ่านใหม่',
    accountConfirmPw: 'ยืนยันรหัสผ่านใหม่',
    accountChangePwBtn: 'เปลี่ยนรหัสผ่าน',
    accountPasswordHint: 'รหัสผ่านใช้เข้ารหัสคีย์ API ที่บันทึกไว้ในโปรไฟล์นี้ เมื่อเปลี่ยนจะเข้ารหัสใหม่ให้ และหากลืมรหัสผ่านจะกู้โปรไฟล์นี้ไม่ได้',
    accountPwWrong: 'รหัสผ่านปัจจุบันไม่ถูกต้อง',
    accountPwWeak: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร',
    accountPwMismatch: 'รหัสผ่านใหม่สองช่องไม่ตรงกัน',
    accountPwChanged: 'เปลี่ยนรหัสผ่านแล้ว',
    accountPwFailed: 'เปลี่ยนรหัสผ่านไม่สำเร็จ',
    accountPwRekeyFailed: 'เข้ารหัสคีย์ API ใหม่ไม่สำเร็จ รหัสผ่านยังไม่เปลี่ยน',
    accountLockFailed: 'ล็อกหน้าจอไม่สำเร็จ',
    profileDeleteBtn: 'ลบโปรไฟล์',
    profileDeletePwLabel: 'รหัสผ่าน',
    profileDeleteTitle: 'ลบโปรไฟล์นี้?',
    accountRenameBtn: 'เปลี่ยนชื่อ',
    accountRenameSave: 'บันทึก',
    accountRenameCancel: 'ยกเลิก',
    accountRenamed: 'เปลี่ยนชื่อโปรไฟล์แล้ว',
    accountRenameInvalid: 'ใส่ชื่อที่มี 1 ถึง 32 ตัวอักษร',
    accountRenameTaken: 'มีโปรไฟล์อื่นใช้ชื่อนี้แล้ว',
    accountRenameFailed: 'เปลี่ยนชื่อโปรไฟล์ไม่สำเร็จ',
    profileDeleteSub: 'แชท ไฟล์ และคีย์ API ของโปรไฟล์นี้จะถูกลบออกจากเครื่องถาวร กู้คืนไม่ได้ · สำเนาประวัติที่อยู่ในโฟลเดอร์งานจะยังอยู่',
    profileDeleteMeta: 'หลังลบ แอปจะกลับไปหน้าล็อกหน้าจอ',
    profileDeleteAction: 'ลบโปรไฟล์',
    profileDeleteFailed: 'ลบโปรไฟล์ไม่สำเร็จ',
    profileDeleteNeedPw: 'กรุณาใส่รหัสผ่านของโปรไฟล์นี้ก่อน',
    profileDeleteWrongPw: 'รหัสผ่านไม่ถูกต้อง',
    profileDeleteDone: 'ลบโปรไฟล์แล้ว กำลังกลับไปหน้าล็อกหน้าจอ…',
    accountNoAccount: 'ยังไม่ได้เข้าสู่ระบบผู้ใช้ในเครื่อง',
    profilePictureHead: 'รูปโปรไฟล์',
    profilePicturePick: 'เลือกรูป',
    profilePictureRemove: 'ลบรูป',
    profilePictureHint: 'แสดงที่หน้าล็อกอินและข้างข้อความของคุณ เก็บไว้ในเครื่องนี้ ไม่ส่งให้โมเดล',
    profilePictureFailed: 'เปิดรูปนี้ไม่ได้',
    cropTitle: 'จัดตำแหน่งรูป',
    cropZoomLabel: 'ซูม',
    cropHint: 'ลากเพื่อเลื่อน ใช้แถบหรือลูกกลิ้งเมาส์เพื่อซูม',
    cropOk: 'ใช้รูปนี้',
    profileNameHead: 'อยากให้เรียกคุณว่าอะไร',
    profileGreetLabel: 'ทักทายโดยเรียกชื่อ',
    profileToneHead: 'น้ำเสียงการตอบ',
    toneDefault: 'ค่าเริ่มต้น',
    toneCasual: 'กันเอง',
    tonePolite: 'สุภาพ',
    toneConcise: 'กระชับ ตรงประเด็น',
    toneDetailed: 'ละเอียด สอนทีละขั้น',
    profileUseHead: 'ใช้โปรแกรมทำอะไร',
    useAny: 'หลายอย่าง',
    useCode: 'เขียนโปรแกรม',
    useDocs: 'เอกสารและงานเขียน',
    useStudy: 'เรียน',
    useBusiness: 'ธุรกิจ / ร้านออนไลน์',
    useContent: 'ทำคอนเทนต์',
    profileStartersLabel: 'แสดงตัวอย่างคำถามในแชทใหม่',
    profileSentHint: 'ชื่อและตัวเลือกเหล่านี้จะถูกส่งไปให้ผู้ให้บริการโมเดลพร้อมข้อความของคุณ',
    greetName: 'สวัสดีคุณ{name}',
    askAny1: 'ช่วยอะไรฉันได้บ้าง',
    askAny2: 'ช่วยวางแผนวันนี้',
    askAny3: 'สรุปไฟล์ให้หน่อย',
    askCode1: 'อธิบายโค้ดในโฟลเดอร์นี้',
    askCode2: 'หาบั๊กแล้วแก้ให้หน่อย',
    askCode3: 'สร้างหน้าเว็บง่าย ๆ ให้หน่อย',
    askDocs1: 'ร่างอีเมลสุภาพให้หน่อย',
    askDocs2: 'สรุปเอกสารนี้',
    askDocs3: 'ตรวจคำผิดในงานเขียนของฉัน',
    askStudy1: 'อธิบายเรื่องยากให้เข้าใจง่าย',
    askStudy2: 'ออกคำถามทบทวนจากที่เพิ่งอ่าน',
    askStudy3: 'ช่วยจัดตารางอ่านหนังสือ',
    askBusiness1: 'เขียนคำอธิบายสินค้า',
    askBusiness2: 'ร่างข้อความตอบลูกค้า',
    askBusiness3: 'ช่วยคิดราคาขาย',
    askContent1: 'ขอไอเดียคลิป 10 เรื่อง',
    askContent2: 'เขียนบทคลิปสั้น',
    askContent3: 'เขียนแคปชันโพสต์',
    recommendedBadge: 'แนะนำ',
    recommendedTip: 'ทดสอบแล้วว่าใช้กับโปรแกรมได้บนบัญชีฟรี',
    outsideTitle: 'ให้แชทนี้เข้าโฟลเดอร์อื่นไหม?',
    outsideSub: 'AI กำลังจะออกนอกโฟลเดอร์ของแชทนี้',
    outsideOnce: 'ยินยอม',
    outsideAll: 'ยินยอมทั้งหมด',
    outsideHint: '“ยินยอมทั้งหมด” มีผลจนกว่าจะปิดแชทนี้ · Esc = ยกเลิก',
    approvalSub: 'AI ต้องการรัน',
    approvalSub2: 'ในโฟลเดอร์นี้',
    signOutTitle: 'ออกจากระบบบนเครื่องนี้?',
    signOutSub: 'token ล็อกอินจะถูกลบออกจากเครื่องนี้ ครั้งถัดไปต้องล็อกอินใหม่',
    signOutMeta: 'ไม่ลบแชทหรือไฟล์ของคุณ',
    waitingForYou: 'กำลังรอคุณตัดสินใจ — ยังไม่มีอะไรถูกทำจนคุณเลือก',
    thinkingShow: 'ดูความคิด',
    thinkingHide: 'ซ่อนความคิด',
    noticeCountdown: 'อีก {n} วิ',
    themeToLight: 'เปลี่ยนเป็นธีมสว่าง',
    themeToDark: 'เปลี่ยนเป็นธีมมืด',
    imageViewerLabel: 'รูปภาพ',
    imageViewerClose: 'ปิดรูป',
    you: 'คุณ',
    assistant: 'NTAPI',
    system: 'ระบบ',
    aboutSection: 'เกี่ยวกับ',
    aboutApp: 'NTAPI',
    aboutVersion: 'เวอร์ชัน',
    aboutDeveloper: 'ผู้พัฒนา',
    aboutNameEn: 'ชื่อ (ภาษาอังกฤษ)',
    aboutNameTh: 'ชื่อ (ภาษาไทย)',
    aboutNickname: 'ชื่อเล่น',
    aboutEmail: 'อีเมล',
    aboutBug: 'แจ้งปัญหาการใช้งาน',
    aboutBugDesc: 'เจอบั๊กหรือใช้งานไม่ได้ ส่งอีเมลมาบอกได้เลยครับ',
    aboutDonation: 'สนับสนุนค่ากาแฟ',
    aboutQrDesc: 'สแกน QR Code เพื่อสนับสนุนค่ากาแฟ',
    aboutLicence: 'ลิขสิทธิ์ของผู้อื่น',
    aboutLegalText: 'NTAPI ไม่มีความเกี่ยวข้องและไม่ได้รับการรับรองจากเจ้าของโมเดลหรือผู้ให้บริการใด ๆ ใช้ฟรีด้วยคีย์ของคุณเอง · โปรแกรมรวมซอฟต์แวร์ของผู้อื่นภายใต้สัญญาอนุญาตของเขา · ลิงก์สมัครของผู้ให้บริการบางรายมีรหัสแนะนำของผู้พัฒนาอยู่ด้วย ซึ่งไม่มีผลต่อราคา โควตา หรือสิทธิ์ที่คุณได้รับ',
    aboutSecurityOpen: 'ความปลอดภัย',
    aboutNoticesOpen: 'สัญญาอนุญาตของซอฟต์แวร์ที่ใช้',
    aboutTermsOpen: 'ข้อกำหนดการใช้งาน',
    aboutPrivacyOpen: 'ความเป็นส่วนตัว',
    aboutLicenceOpen: 'สัญญาอนุญาตโปรแกรม',
    termsTitle: 'ก่อนเริ่มใช้งาน',
    termsIntro: 'NTAPI ทำงานด้วยคีย์ API ของคุณเอง และเก็บแชทไว้ในเครื่องนี้ สองเอกสารสั้น ๆ ด้านล่างอธิบายส่วนที่เหลือ — อ่านสักครั้งก่อนเริ่มใช้',
    termsPointKeys: 'คีย์และประวัติแชทอยู่ในเครื่องคุณเท่านั้น โปรแกรมไม่ได้เก็บไว้บนเซิร์ฟเวอร์',
    termsPointProviders: 'คำตอบมาจากบริษัท AI ที่คุณเลือกโดยตรง ภายใต้ข้อกำหนดของบริษัทนั้น',
    termsPointPrivacy: 'การเชื่อมต่ออัตโนมัติอย่างเดียวคือรหัสสุ่มสำหรับนับจำนวนคนออนไลน์',
    termsReadTerms: 'ข้อกำหนดการใช้งาน',
    termsReadPrivacy: 'ประกาศความเป็นส่วนตัว',
    termsAgreeHint: 'การกด “ยอมรับและเริ่มใช้” ถือว่าคุณยอมรับข้อกำหนดการใช้งาน',
    termsAccept: 'ยอมรับและเริ่มใช้',
    termsDecline: 'ปฏิเสธและปิดโปรแกรม',
    tokTitle: 'โทเคน',
    tokNone: 'ยังไม่มีข้อมูล',
    tokCalls: '{n} ครั้ง',
    tokTotal: 'ใช้ไปทั้งหมด',
    tokSent: 'ส่งให้ AI',
    tokSentNew: 'โทเคนใหม่',
    tokSentCache: 'โทเคนจากแคช',
    tokReceived: 'AI ตอบกลับ',
    tokSentPlus: 'ส่ง + ตอบ',
    tokCost: 'ค่าใช้จ่าย',
    tokUnit: 'โทเคน',
    tokUnitCache: 'โทเคน · แคช',
    tokUnitMoney: 'บาท',
    tokUnitBaht: 'บาท',
    deepseekPrice: 'ราคา peak {in} เข้า / {out} ออก ต่อ 1M',
    tokGroupSession: 'รวมทั้งเซสชัน',
    tokGroupSent: 'แยกที่ส่งไป',
    tokCompare: 'เทียบ 2 รอบ',
    tokTurnCol: 'รอบ',
    tokTotalCol: 'ใหม่ + ตอบ',
    tokDeltaCol: 'เทียบก่อน',
    tokTurnPrev: 'รอบก่อน',
    tokTurnNow: 'รอบปัจจุบัน',
    tokFree: 'ฟรี',
    tokNoPrice: 'ไม่ทราบราคา',
    updatesSection: 'อัปเดต',
    updateCurrent: 'เวอร์ชันปัจจุบัน',
    checkUpdates: 'ตรวจหาอัปเดต',
    updateIdle: 'ระบบตรวจหาอัปเดตเองทุก 6 ชั่วโมง',
    updateChecking: 'กำลังตรวจหาอัปเดต…',
    updateLatest: 'คุณใช้เวอร์ชันล่าสุดแล้ว',
    updateAvailable: 'มีเวอร์ชันใหม่ {v} ให้อัปเดต',
    updateSizeFull: 'ตัวติดตั้ง {s}',
    updateDownloadingBytes: '{got} จาก {total} ({p}%)',
    updateReadySize: 'ดาวน์โหลดแล้ว {s}',
    forcedUpdateSize: 'ตัวติดตั้งเต็มขนาด {s}',
    updateDownload: 'ดาวน์โหลดอัปเดต',
    updateDownloading: 'กำลังดาวน์โหลด... {p}%',
    updateReady: 'เวอร์ชัน {v} พร้อมติดตั้งแล้ว',
    updateInstall: 'ติดตั้งและรีสตาร์ต',
    updateInstalling: 'กำลังติดตั้ง... โปรแกรมจะปิดและเปิดใหม่เอง',
    notifyDone: 'ทำงานเสร็จแล้ว',
    updateDev: 'ระบบอัปเดตใช้ได้กับเวอร์ชันที่ติดตั้งแล้วเท่านั้น',
    updateError: 'ตรวจหาอัปเดตไม่สำเร็จ: {e}',
    forcedUpdateTitle: 'ต้องอัปเดตก่อนใช้งานต่อ',
    forcedUpdateLine:
      'เวอร์ชันนี้เก่ากว่าที่ปล่อยแล้ว {n} รุ่น — ไฟล์อัปเดตเล็กที่ทำให้โหลดเร็ว ๆ ถูกลบไปแล้ว รอบนี้จึงต้องดาวน์โหลดตัวติดตั้งเต็ม',
    forcedUpdateLinePlain:
      'เวอร์ชันนี้เก่าเกินกว่าจะอัปเดตแบบไฟล์เล็กได้ รอบนี้ต้องดาวน์โหลดตัวติดตั้งเต็ม',
    forcedUpdateStart: 'ดาวน์โหลดอัปเดต',
    forcedUpdateQuit: 'ออกจากโปรแกรม',
    updateThanksTitle: 'อัปเดตแล้ว',
    updateThanksLine: 'ทุกอย่างอยู่ที่เดิม — ถ้า NTAPI มีประโยชน์กับคุณ กาแฟสักแก้วก็ยินดีเสมอ',
    providerModels: 'โมเดล',
    providerModelsLabel: 'โมเดล',
    providerErrorLabel: 'ข้อผิดพลาด',
    providerRefresh: 'รีเฟรช',
    providerRefreshTitle: 'ทดสอบการเชื่อมต่อและรีเฟรชรายการโมเดล',
    providerRefreshBusy: 'กำลังรีเฟรช…',
    providerSaved: 'บันทึกแล้ว',
    providerRefreshed: 'รีเฟรชแล้ว',
    providerRefreshFailed: 'รีเฟรชไม่สำเร็จ',
  },
};

let lang = 'en';

/** Auto-compaction ships on; the Settings switch is the only thing that turns it off. */
let autoCompactOn = true;
// Mirrors the prefs blob returned by api.boot(); sidebar width lives here too.
let appPrefs = {};
// Title-bar identity (brand / owner / subtitle), loaded from prefs.
let profile = {};
// Last account snapshot shown in Settings.
let accountData = null;
// Sponsor strip config, as handed over by the main process. Null = no strip.
let sponsor = null;

/** Translate a key, substituting {placeholders}. */
function t(key, vars) {
  const table = STRINGS[lang] || STRINGS.en;
  let s = table[key] ?? STRINGS.en[key];
  // Failure wording lives in src/error-messages.js, which both processes read:
  // main only reports a key, the renderer picks the language.
  if (s === undefined && globalThis.FPErrorMessages) {
    s = globalThis.FPErrorMessages.messageFor(key, lang, vars || null);
    if (s !== key) return s;
  }
  if (s === undefined) s = key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, v);
  return s;
}

/**
 * A span of time in the reader's language (`8.8 วินาที` / `8.8 sec`).
 * duration.js is shared with the tests, and falls back to English if it ever
 * fails to load, so a missing script costs wording, not the whole card.
 *
 * @param {number} ms
 * @param {{decimals?: number}} [opts]
 */
function formatSpan(ms, opts) {
  const fmt = globalThis.FPDuration?.formatDuration;
  if (typeof fmt === 'function') return fmt(ms, lang, opts);
  return `${ms} ms`;
}

/** Apply translations to every element carrying data-i18n. */
function applyLanguage() {
  document.documentElement.lang = lang;
  // The terms card carries its own switch, since it covers the title bar.
  if (typeof paintTermsLang === 'function') paintTermsLang();
  for (const node of document.querySelectorAll('[data-i18n]')) {
    node.textContent = t(node.getAttribute('data-i18n'));
  }
  // A tooltip is text a reader sees too, so it follows the language as well.
  for (const node of document.querySelectorAll('[data-i18n-title]')) {
    node.title = t(node.getAttribute('data-i18n-title'));
  }
  // Icon-only buttons have no visible word: their accessible name is the only
  // thing a screen reader has, so it is translated from the same table.
  for (const node of document.querySelectorAll('[data-i18n-aria]')) {
    node.setAttribute('aria-label', t(node.getAttribute('data-i18n-aria')));
  }
  // A placeholder is read too, and by the same rule as every other word.
  for (const node of document.querySelectorAll('[data-i18n-ph]')) {
    node.placeholder = t(node.getAttribute('data-i18n-ph'));
  }
  // Built in JS (greeting, example questions, your name), so repainted here.
  paintProfile();
  const btn = el('langBtn');
  if (btn) {
    btn.textContent = lang === 'en' ? 'EN' : 'TH';
    btn.title = lang === 'en' ? 'Switch to Thai' : 'เปลี่ยนเป็นภาษาอังกฤษ';
  }
  // The theme chip's tooltip is translated too.
  if (typeof paintThemeButton === 'function') paintThemeButton();
  // Menus built by hand keep their old words until something repaints them.
  if (typeof paintVisionControl === 'function') paintVisionControl();
  if (typeof paintNtfy === 'function' && ntfyState) paintNtfy();
  const online = el('brandOnline');
  if (online?.dataset.count) {
    const n = Number(online.dataset.count);
    online.textContent = onlineLabel(n);
    online.title =
      lang === 'th' ? `ออนไลน์ตอนนี้ ${n.toLocaleString()} คน` : `${n.toLocaleString()} online now`;
  }
  // The narrowest the column may be depends on how long the longest single line
  // is, and that line is translated: switching Thai/English has to move the floor
  // with it, or one language ends up with a sentence clipped to one line.
  if (typeof applySidebarWidth === 'function') {
    try {
      // The floor moves with the language, so the locked width is re-measured.
      applySidebarWidth();
    } catch {}
  }
  // Placeholders and dialog titles are not plain text nodes.
  el('sessionTitle').placeholder = t('untitled');
  // The effort switch's positions are translated and built in JS rather than
  // marked with data-i18n, so switching language has to repaint them.
  if (typeof paintThinking === 'function') paintThinking(activeView()?.thinking || null);
  // The sponsor strip's wording comes from sponsor.json, not from STRINGS, so it
  // has to be repainted by hand the same way.
  if (typeof paintSponsor === 'function') paintSponsor();
  setBusy(Boolean(activeView()?.busy));
  renderAttachments();
  renderQueue();
  // Language is cosmetic, so it must never disturb a reply in progress.
  // Rebuilding the transcript mid-turn detaches the live assistant bubble:
  // the answer jumps to a fresh bubble and can be lost outright (and the
  // composer draft with it). Re-render only while idle, then put the draft
  // and the scroll position back exactly as they were.
  const draft = input.value;
  const caret = input.selectionStart;
  const scroll = transcript.scrollTop;
  if (!activeView()?.busy) renderActiveTab();
  transcript.scrollTop = scroll;
  if (input.value !== draft) {
    input.value = draft;
    try {
      input.setSelectionRange(caret, caret);
    } catch {}
  }
  if (typeof renderBrowserChip === 'function') renderBrowserChip();
  if (typeof renderBrowserDialog === 'function') renderBrowserDialog();
  // Re-render the status legend so "18% used" follows the language too.
  if (lastUsage) applyUsageLabels(lastUsage);
  /*
   * Money follows the language: Thai reads baht. The rate is fetched once and
   * then reused, so this costs one request in a session; `ensureUsdThb` repaints
   * the figures when the answer lands, and a failure leaves the dollar amount
   * (which is what the provider actually charged) on screen.
   */
  if (typeof ensureUsdThb === 'function') {
    if (lang === 'th') ensureUsdThb();
    if (typeof paintTokenUsage === 'function') paintTokenUsage();
    if (typeof paintProviderMeter === 'function') paintProviderMeter(activeView());
  }
  /* The desktop-control tooltip is written from the control state, not from a
   * data-i18n attribute, so it kept whichever language it was drawn in: switching
   * to Thai left an English sentence under the pointer. */
  if (typeof paintSysTitle === 'function') paintSysTitle();
  /* Two tooltips are written in JS rather than marked up (the approval chip and
   * its three positions), so they are repainted here as well. */
  if (typeof applyApprovalMode === 'function' && typeof currentApprovalPolicy === 'function') {
    try {
      applyApprovalMode({ policy: currentApprovalPolicy() });
    } catch {}
  }
  /* The saved-chat rows are built in JS, so their "Current" badge would keep the
   * language it was drawn in until something else refreshed the list. */
  if (typeof renderSessions === 'function') {
    const cwd = activeView()?.cwd || lastWorkspace;
    if (cwd) renderSessions(cwd);
  }
  if (settingsData && !el('settingsOverlay').hidden) renderSettings();
  if (slashState.open) updateSlashMenu();
}

async function setLanguage(next) {
  lang = next === 'th' ? 'th' : 'en';
  try {
    await api.setPrefs({ lang });
  } catch {}
  applyLanguage();
}

/* -------------------------------- theme -------------------------------- */

/**
 * Light or dark, chosen by hand and remembered.
 *
 * Dark is the default and what a fresh install opens in; this only ever carries a
 * deliberate switch. The value lives on <html> as `data-theme`, which is what the
 * stylesheet keys off, so applying it is one attribute write — no rule is
 * recomputed and nothing re-renders.
 */
let theme = 'dark';

function currentTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

/** Paint the toggle to match the theme that is actually in force. */
function paintThemeButton() {
  const btn = el('themeBtn');
  if (!btn) return;
  const light = currentTheme() === 'light';
  // The glyph shows the theme you would get, the way a mute button shows a
  // crossed-out speaker: a moon means "switch to dark", a sun "switch to light".
  const moon = el('themeIconMoon');
  const sun = el('themeIconSun');
  if (moon) moon.hidden = light;
  if (sun) sun.hidden = !light;
  btn.title = light ? t('themeToDark') : t('themeToLight');
  btn.setAttribute('aria-label', btn.title);
  btn.setAttribute('aria-pressed', light ? 'true' : 'false');
}

async function setTheme(next) {
  theme = next === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  paintThemeButton();
  try {
    await api.setPrefs({ theme });
  } catch {}
}

/**
 * One view object per tab. Holding DOM nodes per tab keeps scroll position,
 * streaming text and tool cards intact while you switch between sessions.
 */
const views = new Map();
let activeTabId = null;
/** Last folder the user worked in. Kept after every tab is closed so "+ New"
 *  still has somewhere to start instead of asking for a folder again. */
let lastWorkspace = null;
/** Images staged for the next message in the active tab. */
let pendingImages = [];

/* ------------------------------ helpers ------------------------------ */

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const activeView = () => (activeTabId ? views.get(activeTabId) : null);

/**
 * Repaint the session rows so the running spinner tracks the turn.
 *
 * Only the classes on the rows change: `renderSessions()` reads the chat list
 * from disk, and doing that on every busy/settled event of every tab made the
 * window stutter right when a turn starts or ends.
 *
 * Every open chat is repainted, not just the one on screen. A settled event names
 * its own tab, and painting from the *active* view left a background chat's row
 * spinning long after its turn had ended — the dot kept turning until the app was
 * restarted, which is what "I cannot tell whether it is finished" looked like
 * (2026-11-26).
 */
function refreshSessionBusy() {
  const list = el('sessionList');
  if (!list) return;
  for (const view of views.values()) {
    if (!view?.sessionId) continue;
    const row = list.querySelector(
      `.session-item[data-session-id="${CSS.escape(String(view.sessionId))}"]`
    );
    if (!row) continue;
    const busy = Boolean(view.busy);
    row.classList.toggle('busy', busy);
    const slot = row.querySelector('.s-pin-slot');
    if (slot) slot.innerHTML = rowSlotHtml(view, row.classList.contains('pinned'));
    // The row on screen names its state in the badge, so the words match the composer.
    const badge = row.querySelector('.s-current');
    if (badge) {
      badge.textContent = t(busy ? 'workingBadge' : 'currentBadge');
      badge.classList.toggle('is-busy', busy);
    }
  }
}

/**
 * The left slot shows an unseen finish (green done, amber error, grey stopped)
 * or the pin. A running background chat shows its status in the metadata row.
 */
function rowSlotHtml(view, pinned) {
  // The chat on screen keeps its dot too: a finish is shown wherever the reader is.
  if (view && !view.busy && view.doneUnseen) {
    return `<span class="s-done s-done-${view.doneUnseen}" title="${escapeHtml(t('doneRowHint'))}"></span>`;
  }
  return pinned ? '\u{1F4CC}' : '';
}


function createView(tabId) {
  const view = {
    tabId,
    busy: false,
    messages: [],
    liveAssistant: null,
    liveTools: null,
    queue: [],
    // Set when the turn that was running ended badly (a limit, a provider error,
    // a Stop). The queue stays put until the bar's own button releases it, so a
    // queued message cannot land on top of unfinished work.
    queueHold: null,
    // The composer belongs to this chat: the words being typed and the pictures
    // staged for the next message stay here while another tab is on screen.
    composerText: '',
    composerImages: [],
    // The turn that is running right now, as blocks the transcript draws.
    // Kept apart from `messages` because the session file only gains a step
    // once it is finished; this is what the window has actually shown.
    liveMessages: [],
  };
  views.set(tabId, view);
  return view;
}

/**
 * The composer belongs to the chat it was typed in.
 *
 * The half-typed words and the staged pictures used to live in single module-wide
 * variables, so switching chats carried them across: a picture attached in one
 * conversation was still attached in the next, and the words never went back to
 * where they were typed. Stash the leaving tab's composer on the way out and
 * restore the arriving one's on the way in.
 */
function stashComposer(view) {
  if (!view) return;
  view.composerText = input.value;
  view.composerImages = pendingImages.slice();
}

function loadComposer(view) {
  // The unsent words can come from two places: this window (composerText, kept
  // while switching chats) or the session file's draft (kept across a restart).
  input.value = (view && (view.composerText || view.draft)) || '';
  pendingImages = ((view && view.composerImages) || []).slice();
  updateSendState();
  renderAttachments();
  updateSendState();
}

/**
 * Whether the view is following the newest message.
 *
 * This is a sticky state, not a measurement. It used to be recomputed on every
 * call as "am I within 48px of the bottom", and that is subtly wrong: content
 * added while the reader sits at the bottom makes the gap larger, so the next
 * check decided they had scrolled away and stopped following. Someone who never
 * touched the scrollbar drifted up the transcript as the answer streamed.
 *
 * Now the answer is decided once, when the reader actually scrolls: landed at the
 * bottom means follow, moved up means stop. Nothing else changes it, so content
 * growing underneath cannot make the app think the reader left.
 *
 * 48px of slack stays, because "the bottom" is not always exactly scrollHeight:
 * a fade, a sub-pixel layout round, or a message that grows while on screen all
 * leave a few pixels over.
 */
const NEAR_BOTTOM_PX = 48;

/** True while new output should keep the view at the bottom. */
let pinnedToBottom = true;

/** True during an explicit jump, so the in-between scroll events are ignored. */
let jumpingToBottom = false;

/**
 * How long a forced jump keeps re-asserting the bottom, in ms.
 *
 * A repaint is not one layout. The tail is drawn first, the rest of the history is
 * inserted above it chunk by chunk, and images, code blocks and the highlighter
 * finish laying out after that. Each of those grows the transcript below the
 * viewport and fires a scroll event, and the handler read that as "the reader
 * scrolled away" — so opening a chat, or coming back to one, often stopped a
 * screen or two short of the newest message while the chat looked like it had
 * simply stayed where the other one was.
 */
const BOTTOM_HOLD_MS = 900;
let bottomHoldUntil = 0;
let bottomHoldTimer = 0;
/** The offset this code last wrote, so a move by anyone else is recognisable. */
let lastScrollSet = -1;

/**
 * True while a repaint draws a conversation in bulk.
 *
 * Every message used to ask for the bottom, and each of those writes forces the
 * window to lay the growing transcript out again. A 400-message history therefore
 * cost 400 layouts of a page that kept getting bigger, and the history took tens
 * of seconds to arrive. While this flag is set the repaint owns the scroll: it
 * settles the position once for the tail and once per chunk instead.
 */
let replayingTranscript = false;

/**
 * Put the view at the newest message and remember where that was.
 *
 * The remembered offset is how the hold below tells its own scrolling apart from
 * the reader's: text arriving under the viewport does not move `scrollTop`, so a
 * changed offset with a large gap means somebody else moved it.
 */
function pinScrollTop() {
  transcript.scrollTop = transcript.scrollHeight;
  lastScrollSet = transcript.scrollTop;
}

/** Keep the newest message in view while a repaint is still adding to the chat. */
function holdBottom() {
  // During a replay the chunk loop settles the position itself; a 50ms timer on
  // top of that would force a layout of the whole transcript twenty times a second.
  if (replayingTranscript) return;
  bottomHoldUntil = Date.now() + BOTTOM_HOLD_MS;
  pinnedToBottom = true;
  if (bottomHoldTimer) return;
  bottomHoldTimer = setInterval(() => {
    const moved = lastScrollSet >= 0 && transcript.scrollTop !== lastScrollSet;
    if (Date.now() > bottomHoldUntil || !pinnedToBottom || (moved && distanceFromBottom() > NEAR_BOTTOM_PX)) {
      // Out of time, or the reader took the view somewhere else: either way the
      // jump is over and nudging the offset again would fight them.
      if (moved && distanceFromBottom() > NEAR_BOTTOM_PX) pinnedToBottom = false;
      clearInterval(bottomHoldTimer);
      bottomHoldTimer = 0;
      bottomHoldUntil = 0;
      syncJumpToBottom();
      return;
    }
    if (distanceFromBottom() > 1) pinScrollTop();
    syncJumpToBottom();
  }, 50);
}

/**
 * A deliberate scroll ends the hold.
 *
 * The hold has to lose to a wheel, a drag of the scrollbar, a touch or a key:
 * those are the reader saying they want to look somewhere else, and a timer that
 * keeps pulling them down would be the same bug in the other direction.
 */
function releaseBottomHold() {
  if (!bottomHoldUntil) return;
  bottomHoldUntil = 0;
  clearInterval(bottomHoldTimer);
  bottomHoldTimer = 0;
}

/** The gap still left below the viewport. */
function distanceFromBottom() {
  return transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight;
}

/**
 * Re-decide whether to follow, from where the reader just scrolled to.
 *
 * Called from the scroll event only. Programmatic scrolls also fire it, which is
 * harmless: they land at the bottom and keep the state true.
 */
function syncFollow() {
  // A scroll event during our own smooth scroll can report an intermediate
  // position. Treating that as "the reader left" would unpin them mid-jump.
  if (jumpingToBottom) return;
  // The replay is inserting nodes above the viewport and writing the offset
  // itself; every scroll event it causes would ask the page to lay itself out
  // again for an answer it already knows.
  if (replayingTranscript) return;
  // Our own pin, recognised by the offset this code last wrote. During a stream
  // the transcript grows under the viewport (a thinking box expanding, an image
  // finishing, a markdown block re-rendering), so the scroll event that follows
  // a pin can already be more than a screenful away from the bottom. Reading
  // that as "the reader scrolled away" is what used to unpin someone who never
  // touched the scrollbar, and it stayed unpinned for the rest of the answer.
  if (lastScrollSet >= 0 && Math.abs(transcript.scrollTop - lastScrollSet) < 1) {
    if (distanceFromBottom() > 1) pinScrollTop();
    pinnedToBottom = true;
    syncJumpToBottom();
    return;
  }
  // Same for the growth a repaint causes: nothing the reader did moved them, so
  // the follow state stays on until the hold ends. But a scroll that actually
  // lands somewhere else is a deliberate move (a drag, a key, a programmatic
  // jump) — that ends the hold, even mid-window.
  if (Date.now() < bottomHoldUntil) {
    if (distanceFromBottom() > NEAR_BOTTOM_PX) {
      bottomHoldUntil = 0;
      clearInterval(bottomHoldTimer);
      bottomHoldTimer = 0;
      pinnedToBottom = false;
      syncJumpToBottom();
      return;
    }
    pinnedToBottom = true;
    syncJumpToBottom();
    return;
  }
  pinnedToBottom = distanceFromBottom() <= NEAR_BOTTOM_PX;
  syncJumpToBottom();
}

/** Show the button only when there is somewhere below to go. */
function syncJumpToBottom() {
  if (!jumpToBottom) return;
  jumpToBottom.hidden = !isReadingUp();
}

/** True when the reader has moved up away from the newest message. */
function isReadingUp() {
  return !pinnedToBottom;
}

/**
 * Keep the view pinned to the newest message, but only for a reader who is
 * already there.
 *
 * `force` is for a view change (opening a tab, replaying history) where following
 * the newest message is what the user asked for — not for output arriving while
 * they read.
 */
function scrollToBottom(force = false) {
  // A replay settles its own position per chunk; nudging it per message would
  // force a layout for every node it adds.
  if (replayingTranscript && !force) return;
  if (!force && !pinnedToBottom) {
    syncJumpToBottom();
    return;
  }
  if (force) {
    pinnedToBottom = true;
    holdBottom();
  }
  pinScrollTop();
  syncJumpToBottom();
}

/**
 * Keep the answer in view while it arrives.
 *
 * A delta is not the only thing that grows the transcript: the thinking box
 * expands, an inline image finishes decoding, a table lays out. None of those
 * fire a scroll event and none of them arrive with a delta, so pinning once per
 * delta lands short and leaves a gap — and the gap used to be mistaken for the
 * reader leaving.
 *
 * The bottom hold already knows how to re-assert for a short while; borrowing it
 * means following stops on its own 900ms after the last delta, and never fights a
 * reader who scrolled up (that case returns immediately).
 */
function followStream() {
  if (!pinnedToBottom) {
    syncJumpToBottom();
    return;
  }
  holdBottom();
  if (distanceFromBottom() > 1) pinScrollTop();
  syncJumpToBottom();
}

/*
 * What the turn is doing, and for how long.
 *
 * A turn is mostly silence: the model thinks, a tool runs for a minute, a file
 * gets read. The hint above the composer used to say the same three words the
 * whole time, so after a while it read as "still working? or stuck?". It now
 * names the step the turn is on and counts from the start of the turn, and the
 * count keeps moving even while a single tool is running — which is the one
 * thing that proves the window is alive rather than frozen.
 */
const TURN_PHASES = {
  wait: 'phaseWait',
  think: 'phaseThink',
  write: 'phaseWrite',
  tool: 'phaseTool',
  retry: 'phaseRetry',
};
let turnClock = { phase: '', detail: '', since: 0 };

/** The helper steps have internal names that tell the reader nothing. */
function toolLabel(name) {
  if (name === 'helper_start') return t('helperRowTitle');
  if (name === 'helper_result') return t('helperWaitTitle');
  return name;
}

/** A new turn starts the clock; the same turn only moves the phase on. */
function setTurnPhase(view, phase, detail = '') {
  if (!view || !view.busy) return;
  if (phase === 'tool') detail = toolLabel(detail);
  if (!turnClock.since) turnClock = { phase: '', detail: '', since: Date.now() };
  if (turnClock.phase === phase && turnClock.detail === detail) {
    paintWorkingHint();
    return;
  }
  turnClock = { ...turnClock, phase, detail };
  paintWorkingHint();
}

const LAST_COMPACT_KEY = 'ntapi.lastCompactMs';
const DONE_HINT_MS = 8000;

// Used until this machine has finished one compaction. Without a baseline the
// percent would not show at all on the first run, which is the run people look at.
const DEFAULT_COMPACT_MS = 60000;

/** How long the last compaction took on this machine, or the default before the first one. */
function lastCompactMs() {
  const n = Number(localStorage.getItem(LAST_COMPACT_KEY));
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_COMPACT_MS;
}

function rememberCompactMs(ms) {
  if (!(ms > 0)) return;
  try {
    localStorage.setItem(LAST_COMPACT_KEY, String(Math.round(ms)));
  } catch {
    // Storage full or blocked: the estimate just stays on the elapsed-time line.
  }
}

/**
 * The SDK gives no progress for a compaction: it is one summary call with no
 * stream to count. So the % is an estimate against the last compaction's length
 * (or the default one), capped at 95 so it never claims to be done before it is.
 */
function paintCompactingHint(view) {
  const elapsedMs = Math.max(0, Date.now() - (view.compactStartedAt || Date.now()));
  const secs = Math.floor(elapsedMs / 1000);
  const pct = Math.min(95, Math.floor((elapsedMs / lastCompactMs()) * 100));
  statusHint.textContent = t('compactingEst', { pct, secs });
}

function paintWorkingHint() {
  const view = activeView();
  statusHint.classList.remove('is-done', 'is-failed');
  if (view?.compacting) {
    paintCompactingHint(view);
    return;
  }
  if (!view?.busy) {
    // A turn that just ended says so for a few seconds, then the composer goes back to idle.
    const done = view?.doneHint;
    if (done && Date.now() - done.at < DONE_HINT_MS) {
      if (done.kind === 'failed') statusHint.classList.add('is-failed');
      else if (done.kind === 'done') statusHint.classList.add('is-done');
      const key = done.kind === 'failed' ? 'failedHint' : done.kind === 'stopped' ? 'stoppedHint' : 'doneHint';
      statusHint.textContent = t(key);
      return;
    }
    statusHint.textContent = t('idle');
    return;
  }
  const label = t('working').replace(/[\s.\u2026]+$/, '');
  const phaseKey = TURN_PHASES[turnClock.phase];
  const what = phaseKey ? t(phaseKey, turnClock.detail ? { name: turnClock.detail } : null) : '';
  const elapsed = formatSpan(Math.max(0, Date.now() - (turnClock.since || Date.now())));
  statusHint.innerHTML =
    `${escapeHtml(label)}<span class="hint-dots" aria-hidden="true"><i></i><i></i><i></i></span>` +
    (what
      ? `<span class="hint-phase">${escapeHtml(what)} · ${escapeHtml(elapsed)}</span>`
      : '');
}

// The counter is what proves the window is alive; one second is the shortest tick
// that stays honest without redrawing a label for every animation frame.
setInterval(paintWorkingHint, 1000);

function setBusy(value) {
  const view = activeView();
  if (view) {
    view.busy = value;
    // A new turn was asked for, so an earlier Stop no longer describes the chat.
    if (value) view.stopped = false;
  }
  sendBtn.hidden = value;
  stopBtn.hidden = !value;
  // Pause only means something while a turn is running; reset it when the turn
  // ends so the next turn starts un-paused with the label back to "Pause".
  if (!value) setPaused(false);
  pauseBtn.hidden = !value;
  sendBtn.disabled = value || (!input.value.trim() && pendingImages.length === 0);
  // The working hint names the step and counts the turn out loud so a long turn
  // never looks like a frozen window.
  if (value) {
    if (!turnClock.since) turnClock = { phase: 'wait', detail: '', since: Date.now() };
    paintWorkingHint();
  } else {
    turnClock = { phase: '', detail: '', since: 0 };
    // Not straight to "idle": a turn that just finished keeps its result line for a moment.
    paintWorkingHint();
  }
  input.placeholder = value ? t('placeholderBusy') : t('placeholderIdle');
}

/**
 * Repaint the pill from the tab the window is on.
 *
 * "Working" used to be cleared only by the settled event of the tab that was
 * active at that instant. A turn that finished in another tab — or an event that
 * arrived while a tab switch was in flight — left the pill saying "กำลังทำงาน"
 * with nothing running anywhere, and Stop could not help because there was
 * nothing left to stop. The pill is a view of `view.busy`, so it is repainted
 * from that state instead of being switched off by one message.
 */
function paintBusyFromViews() {
  setBusy(Boolean(activeView()?.busy));
}

let noticeTimer = null;

/**
 * A notice hides itself after this long, unless a caller asks for something else.
 *
 * Long enough to read a sentence and copy it, short enough that it is gone before
 * it becomes clutter. Hovering pauses the clock (see noticeHoverOn), because the
 * one moment a notice matters is the moment somebody is reading it.
 */
const NOTICE_DEFAULT_MS = 5000;
/** How often the countdown label is repainted; four ticks a second reads as a clock. */
const NOTICE_TICK_MS = 200;
let noticeDeadline = 0;
let noticeDuration = 0;
let noticeClock = 0;
let noticePaused = false;
let noticePausedLeft = 0;
let noticeHover = false;

/** Milliseconds left on the notice clock (never negative). */
function noticeLeftMs() {
  const left = noticePaused ? noticePausedLeft : noticeDeadline - Date.now();
  return Math.max(0, left);
}

/**
 * Redraw the countdown.
 *
 * It is always visible rather than appearing on hover: the point of the number is
 * to tell someone who is about to copy the sentence how long they have, and that
 * is exactly when they are not hovering yet.
 */
function paintNoticeCount() {
  const node = el('noticeCount');
  if (!node) return;
  if (!noticeDuration) {
    node.hidden = true;
    node.textContent = '';
    return;
  }
  node.hidden = false;
  node.textContent = t('noticeCountdown', { n: Math.max(1, Math.ceil(noticeLeftMs() / 1000)) });
  node.classList.toggle('paused', noticePaused);
}

/** Start (or restart) the countdown for the notice on screen. */
function startNoticeClock(ms) {
  stopNoticeClock();
  noticeDuration = ms > 0 ? ms : 0;
  noticePaused = false;
  noticePausedLeft = 0;
  noticeDeadline = Date.now() + noticeDuration;
  paintNoticeCount();
  if (!noticeDuration) return;
  noticeClock = setInterval(() => {
    if (noticePaused) return;
    if (noticeLeftMs() <= 0) {
      stopNoticeClock();
      hideNotice();
      return;
    }
    paintNoticeCount();
  }, NOTICE_TICK_MS);
}

function stopNoticeClock() {
  if (noticeClock) clearInterval(noticeClock);
  noticeClock = 0;
  noticeDeadline = 0;
  noticeDuration = 0;
  noticePaused = false;
  noticePausedLeft = 0;
}

/** Stop the clock where it is. The notice stays exactly as long as the pointer reads it. */
function pauseNoticeClock() {
  if (!noticeDuration || noticePaused) return;
  noticePausedLeft = noticeLeftMs();
  noticePaused = true;
  paintNoticeCount();
}

/** Resume from the moment it was paused, not from the start. */
function resumeNoticeClock() {
  if (!noticePaused) return;
  noticePaused = false;
  noticeDeadline = Date.now() + noticePausedLeft;
  paintNoticeCount();
}

/** True when there is text selected inside the notice, which a reader wants kept. */
function noticeHasSelection() {
  try {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
    return noticeEl.contains(sel.getRangeAt(0).commonAncestorContainer);
  } catch {
    return false;
  }
}

/** The pointer, or a selection, is on the notice: hold the clock. */
function noticeHoverOn() {
  noticeHover = true;
  pauseNoticeClock();
}

function noticeHoverOff() {
  noticeHover = false;
  // A selection left behind by a drag that ended outside the notice would
  // otherwise keep it on screen forever.
  if (noticeHasSelection()) return;
  resumeNoticeClock();
}

/*
 * The clock stops for a reader, and only for a reader.
 *
 * Three ways to be reading it, and all three pause: the pointer resting on the
 * notice, keyboard focus inside it, and text selected in it. The countdown keeps
 * saying how long is left, so the pause is visible rather than looking like the
 * bug this replaces (a notice that never went away).
 */
noticeEl?.addEventListener('pointerenter', noticeHoverOn);
noticeEl?.addEventListener('mouseenter', noticeHoverOn);
noticeEl?.addEventListener('pointerleave', noticeHoverOff);
noticeEl?.addEventListener('mouseleave', noticeHoverOff);
noticeEl?.addEventListener('focusin', pauseNoticeClock);
noticeEl?.addEventListener('focusout', () => {
  if (!noticeHover) noticeHoverOff();
});
document.addEventListener('selectionchange', () => {
  if (!noticeDuration) return;
  if (noticeHasSelection()) pauseNoticeClock();
  else if (!noticeHover) resumeNoticeClock();
});

/**
 * True while the notice on screen is the "retrying" one. That notice is a passing
 * state, not something the reader has to dismiss: a 503 that retried
 * successfully used to leave "Retrying (1/3)..." above the composer until the
 * window was closed. The end of the turn, or a ceiling on its age, takes it away.
 */
let noticeIsRetry = false;

/**
 * A short note above the composer.
 *
 * It fades in, then fades out before it is hidden. It used to vanish in one frame,
 * which read as a glitch. Nothing needs dismissing either way: this is a passing
 * remark ("sent into the running turn"), not a dialog.
 */
/**
 * What the network stack said, in Thai.
 *
 * Provider failures arrive as raw prose from outside the app: `fetch failed`,
 * `net::ERR_CONNECTION_RESET`, `401 Unauthorized`. Nothing can translate those
 * at the source — so they are mapped here, locally, before the notice is
 * painted. This costs no tokens and no time: it is a table lookup.
 *
 * The patterns are deliberately narrow. A broad rule such as /not found/ would
 * also rewrite "model not found", which is a different problem with a different
 * fix, so each rule matches only the technical token itself.
 */
const TECHNICAL_ERRORS = [
  [/fetch failed|socket hang up|network error|net::ERR_[A-Z_]+/gi,
    'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ — เช็คอินเทอร์เน็ตแล้วลองใหม่'],
  [/\b(ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN)\b/g,
    'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ — เช็คอินเทอร์เน็ตแล้วลองใหม่'],
  [/\bETIMEDOUT\b|timed out/gi, 'หมดเวลารอคำตอบ — ลองใหม่'],
  [/\b429\b|rate.?limit/gi, 'ส่งคำขวเร็วเกินไป — รอสักครู่แล้วลองใหม่'],
  [/\b401\b|unauthori[sz]ed|invalid api key/gi, 'คีย์ไม่ถูกต้องหรือหมดอายุ'],
  [/\b403\b|forbidden/gi, 'ถูกปฏิเสธสิทธิ์ (403)'],
  [/\b404\b/g, 'ไม่พบปลายทาง (404)'],
  [/\b50[0234]\b/g, 'เซิร์ฟเวอร์ผู้ให้บริการมีปัญหา — ลองใหม่ภายหลัง'],
  [/\bENOSPC\b/g, 'ดิสก์เต็ม'],
  [/\bEACCES\b|\bEPERM\b/g, 'ไม่มีสิทธิ์เข้าถึงไฟล์'],
  [/\bENOENT\b/g, 'ไม่พบไฟล์หรือโฟลเดอร์'],
];

/** Rewrite the technical fragments in a notice, leaving everything else alone. */
function softenTechnical(text) {
  let out = String(text || '');
  if (lang !== 'th') return out;
  for (const [pattern, thai] of TECHNICAL_ERRORS) out = out.replace(pattern, thai);
  return out;
}

/**
 * A notice belongs to the chat that raised it.
 *
 * The bar is one element, but its content is parked per tab. The most visible
 * case: /compact shows “กำลังย่อบทสนทนา…” with no timeout — switching tabs used
 * to let that message stare back from the other chat. Now the notice is saved on
 * the owner view, rendered on screen only while that tab is active, and restored
 * (with its remaining time) when the person comes back.
 */
function showNotice(text, ms, ownerTabId) {
  const owner = ownerTabId !== undefined ? ownerTabId : activeTabId;
  const owns = views.get(owner);
  /*
   * How long a notice stays, when the caller does not say.
   *
   * Every caller that meant "show this briefly" had to remember to pass a number,
   * and the ones that forgot (`showNotice(t('deepseekSaved'))`) left a yellow bar
   * on screen until the next notice replaced it — which read as a message that
   * would not go away. Five seconds is now the default, `0` still means "stay until
   * something else happens", and a caller with a shorter reason passes its own.
   */
  const duration = ms === undefined ? NOTICE_DEFAULT_MS : Number(ms) > 0 ? Number(ms) : 0;
  if (owns) owns.notice = text ? { text: String(text), ms: duration, at: Date.now() } : null;
  clearTimeout(noticeTimer);
  if (!text) {
    noticeIsRetry = false;
    hideNotice();
    return;
  }
  // Parked, not shown: the notice belongs to a tab that is not on screen. It will
  // be restored by restoreTabNotice() when that tab becomes active again.
  if (owner !== activeTabId) return;
  noticeEl.classList.remove('out');
  noticeEl.hidden = false;
  const textNode = el('noticeText') || noticeEl;
  textNode.textContent = softenTechnical(text);
  // Restart the entrance animation even when a notice replaces another one.
  noticeEl.classList.remove('in');
  void noticeEl.offsetWidth;
  noticeEl.classList.add('in');
  startNoticeClock(duration);
}

/** Fade the notice out, then take it out of the layout. */
function hideNotice() {
  if (!noticeEl || noticeEl.hidden) return;
  stopNoticeClock();
  noticeEl.classList.add('out');
  noticeTimer = setTimeout(() => {
    noticeEl.hidden = true;
    const textNode = el('noticeText') || noticeEl;
    textNode.textContent = '';
    const count = el('noticeCount');
    if (count) {
      count.textContent = '';
      count.hidden = true;
    }
    noticeEl.classList.remove('in', 'out');
  }, 200);
}

/** Drop the notice bar instantly, no fade — used when a tab leaves the screen. */
function hideNoticeNow() {
  clearTimeout(noticeTimer);
  stopNoticeClock();
  noticeEl.classList.remove('in', 'out');
  noticeEl.hidden = true;
  const textNode = el('noticeText') || noticeEl;
  textNode.textContent = '';
  const count = el('noticeCount');
  if (count) {
    count.textContent = '';
    count.hidden = true;
  }
}

/** Put back the notice that belongs to the tab now on screen, if it still counts. */
function restoreTabNotice(view) {
  if (!view || !view.notice) return;
  const n = view.notice;
  const left = n.ms - (Date.now() - n.at);
  if (n.ms > 0 && left <= 0) {
    view.notice = null;
    return;
  }
  showNotice(n.text, n.ms > 0 ? left : 0);
}

/* --------------------------- sounds & toasts --------------------------- */

const soundCache = {};
/** Play a UI sound; a missing file or blocked autoplay just stays silent. */
function playSound(name) {
  try {
    const audio = soundCache[name] || (soundCache[name] = new Audio(`assets/sounds/${name}.wav`));
    audio.currentTime = 0;
    audio.play().catch(() => {});
  } catch {}
}

/** Small card in the bottom-right corner; clicking runs `onClick`, then fades. */
function showToast({ title, body, onClick }) {
  const stack = el('toasts');
  if (!stack) return;
  const card = document.createElement('div');
  card.className = 'toast';
  card.innerHTML = '<div class="toast-title"></div><div class="toast-body"></div>';
  card.querySelector('.toast-title').textContent = title;
  card.querySelector('.toast-body').textContent = body || '';
  const dismiss = () => {
    if (card.classList.contains('out')) return;
    card.classList.add('out');
    setTimeout(() => card.remove(), 220);
  };
  card.addEventListener('click', () => {
    dismiss();
    onClick?.();
  });
  stack.appendChild(card);
  setTimeout(dismiss, 6000);
}

/**
 * Tell the user a turn finished, but only when they are not already watching
 * it. Same tab with the window focused means the answer is right there.
 */
function notifyFinished(view) {
  if (payloadTabIsActive(view) && document.hasFocus()) return;
  playSound('done');
  const title = t('notifyDone');
  const body = view.name || view.label || (lang === 'th' ? 'แชท' : 'Chat');
  showToast({ title, body, onClick: () => activate(view.tabId) });
  if (!document.hasFocus()) api.notifyDone?.({ title, body });
}

/** Electron wraps IPC failures with "Error invoking remote method …"; drop it. */
function errorText(err) {
  return String(err?.message || err || '').replace(
    /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/,
    ''
  );
}

function summarizeArgs(args) {
  if (!args || typeof args !== 'object') return '';
  const first = Object.entries(args)[0];
  if (!first) return '';
  const value = typeof first[1] === 'string' ? first[1] : JSON.stringify(first[1]);
  return `${first[0]}: ${value}`.replace(/\s+/g, ' ').slice(0, 140);
}

function toolText(result) {
  if (!result) return '';
  const content = result.content ?? result;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => {
        if (typeof c === 'string') return c;
        if (!c) return '';
        // Never turn an image (multi-MB base64) into a DOM text node.
        if (c.type === 'image') return '[image]';
        if (c.type === 'text') return c.text || '';
        return JSON.stringify(c);
      })
      .join('\n');
  }
  return JSON.stringify(content, null, 2);
}

/* ------------------------- live activity chips ------------------------- */

/**
 * The three channels a turn can produce output on, and the chip each one shows.
 * The names match the three collapsible sections, so a chip and the section it
 * refers to are recognisably the same thing.
 */
const ACTIVITY_CHANNELS = {
  think: { label: 'actThinking', icon: '\u{1F4AD}' },
  tools: { label: 'actTools', icon: '\u{1F527}' },
  notes: { label: 'actNotes', icon: '\u{1F4DD}' },
};

/**
 * Show or hide one channel's chip on a message.
 *
 * Only the chip for a channel that is producing output is present at all, which
 * is what "if it is not working on that part, it disappears" asks for. Several
 * channels can be on at once when the model reasons and calls a tool together.
 */
function setActivity(wrap, channel, on) {
  const box = wrap?.querySelector?.('.msg-activity');
  if (!box) return;
  const existing = box.querySelector(`.act-chip[data-act="${channel}"]`);
  if (!on) {
    if (existing) existing.remove();
    box.hidden = !box.querySelector('.act-chip');
    return;
  }
  if (existing) return;
  const spec = ACTIVITY_CHANNELS[channel];
  if (!spec) return;
  const chip = document.createElement('span');
  chip.className = 'act-chip';
  chip.dataset.act = channel;
  chip.innerHTML = `<span class="act-icon" aria-hidden="true">${spec.icon}</span><span class="act-text">${escapeHtml(t(spec.label))}</span>`;
  box.appendChild(chip);
  box.hidden = false;
}

/** Hide every chip: the turn produced nothing more on any channel. */
function clearMsgActivity(wrap) {
  const box = wrap?.querySelector?.('.msg-activity');
  if (!box) return;
  box.replaceChildren();
  box.hidden = true;
  wrap.__runningTools = 0;
}

/*
 * The chips are painted from `view.act`, not from the last event.
 *
 * They used to be driven straight from events, per bubble. That is what made
 * them unreliable: a tool that ran for a while kept its chip only as long as the
 * bubble it started in stayed in the document. The bubble is rebuilt whenever the
 * chat is repainted (a tab switch, a reload, a restored view), and the rebuilt
 * one knew nothing about what was running — so "กำลังใช้เครื่องมือ" vanished under
 * a bash command that was still going, and the window looked idle while the agent
 * was working.
 *
 * The state now lives on the view, and every paint of a bubble reads it back.
 * A chip can only disappear when the work it stands for has really stopped.
 */
function markActivity(view, channel, on) {
  if (!view) return;
  view.act = view.act || {};
  view.act[channel] = Boolean(on);
  setActivity(view.liveAssistant, channel, on);
  labelToolChip(view);
}

/** Name the tool that is running, so the chip says "bash" and not just "tools". */
function labelToolChip(view) {
  const chip = view?.liveAssistant?.querySelector?.('.act-chip[data-act="tools"] .act-text');
  if (!chip) return;
  const base = t('actTools');
  chip.textContent = view.actTool ? `${base}: ${toolLabel(view.actTool)}` : base;
}

/** Repaint every chip of the live bubble from the view's own state. */
function syncActivity(view) {
  if (!view) return;
  const act = view.act || {};
  for (const channel of Object.keys(ACTIVITY_CHANNELS)) {
    setActivity(view.liveAssistant, channel, Boolean(act[channel]));
  }
  labelToolChip(view);
}

/** The turn is over, on every channel at once. */
function clearViewActivity(view) {
  if (!view) return;
  view.act = {};
  view.actTool = '';
  view.runningTools = 0;
  clearMsgActivity(view.liveAssistant);
  // A repaint mid-turn can leave chips in bubbles this view no longer points at,
  // and they read as "still working" on a turn that finished long ago. The
  // transcript is the only place a chip can be seen, so it is cleared whole.
  if (payloadTabIsActive(view)) {
    for (const box of transcript.querySelectorAll('.msg-activity')) {
      box.replaceChildren();
      box.hidden = true;
    }
  }
}

/* ------------------------------ messages ------------------------------ */

/**
 * The name shown above an assistant reply, for the model that wrote that reply.
 *
 * Each reply carries the model that actually answered it (`message.model`, set
 * when the turn started or read back from the session). A conversation can move
 * between models mid-thread, so the label must come from the reply itself, never
 * from the model picked right now. A reply with no recorded model gets the plain
 * role label rather than a guess.
 *
 * The provider part is upper-cased by CSS (`.msg .role`), so this returns
 * "FreePi | Model: …" and displays as "FREEPI | MODEL: …".
 */
function messageAuthorFor(model) {
  const provider = model?.provider ? FPProvider.providerLabel(model.provider) : '';
  const name = model?.name || model?.id || '';
  // With no model chosen yet the room to name one is unknown; fall back to the
  // plain role label instead of printing a lone separator.
  if (!provider && !name) return t('assistant');
  if (!name) return provider;
  if (!provider) return `Model: ${name}`;
  return `${provider} | ${t('model')}: ${name}`;
}

/**
 * The model stamp kept on one assistant reply: provider, id, and a display name
 * when the model list knows it (a session only records provider and id).
 */
function modelStamp(model, models) {
  if (!model || !(model.provider || model.id || model.name)) return null;
  const list = Array.isArray(models) ? models : [];
  const known = list.find((m) => m && m.provider === model.provider && m.id === model.id);
  return {
    provider: model.provider || null,
    id: model.id || model.name || null,
    name: model.name || (known && known.name) || null,
  };
}

/**
 * One thumbnail that opens the in-app viewer.
 *
 * Every picture in a chat goes through this, because clicking one used to hand
 * the file to Windows Photos — the app disappeared behind another program just
 * to look at something it was already showing. The viewer opens it in place, so
 * a person can check that the picture they attached is the right one without
 * cancelling the attachment and picking it again.
 */
function galleryImage(src, alt = '', title = '') {
  const im = document.createElement('img');
  im.src = src;
  im.alt = alt;
  if (title) im.title = title;
  return im;
}

/**
 * A picture with the way back to the file it came from.
 *
 * Seeing a picture in the chat and then wanting it elsewhere is the whole point
 * of making one, so the thumbnail carries "show in folder" (2026-11-26).
 */
function imageTile(src, rel, cwd, title = '') {
  const im = galleryImage(src, rel, title || rel);
  if (!cwd || !rel) return im;
  const wrap = document.createElement('div');
  wrap.className = 'msg-image';
  wrap.appendChild(im);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'img-reveal';
  btn.textContent = t('revealFile');
  btn.title = rel;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    api.revealPath(cwd, rel);
  });
  wrap.appendChild(btn);
  return wrap;
}

/**
 * Fill a strip with pictures that live on disk.
 *
 * Each read is validated in main against the workspace and the chat attachment
 * folder; anything missing, too large or outside those simply produces no
 * thumbnail, so a deleted attachment cannot break the message it was sent in.
 */
async function paintStoredImages(strip, paths, cwd) {
  if (!cwd) return;
  for (const rel of paths) {
    const res = await api.readImage(cwd, rel).catch(() => null);
    if (res?.ok) strip.appendChild(imageTile(res.dataUri, rel, cwd));
  }
}

/**
 * Keep the newest line of reasoning in view.
 *
 * The thinking box is capped at 320px and scrolls on its own, so reasoning that
 * ran past that height put every new line below the fold. Watching what the
 * model is thinking then meant scrolling a box that was already being written
 * into, several times per turn. The box follows its tail until the reader
 * scrolls it themselves, and stops following from then on — the same rule the
 * transcript uses, so nobody is dragged back down mid-read.
 */
function pinThinkingScroll(box) {
  if (!box || box.hidden) return;
  if (box.__fpFollow === false) return;
  box.scrollTop = box.scrollHeight;
}

/** Attach the follow state once, where the box is created. */
function followThinkingScroll(box) {
  box.__fpFollow = true;
  box.addEventListener(
    'scroll',
    () => {
      // 8px of slack: a fractional layout height otherwise reads as "scrolled".
      box.__fpFollow = box.scrollHeight - box.scrollTop - box.clientHeight > 8;
    },
    { passive: true }
  );
}

/**
 * Whether the reader keeps the reasoning open — one preference for the window,
 * not per bubble: the transcript is redrawn from state during a turn, and a box
 * that came back collapsed looked like the app had lost it.
 */
let thinkingOpen = false;

/**
 * "14:32" for today, "3 ธ.ค. 14:32" for anything older: the clock answers
 * "when" at a glance, and the date only appears when the answer is not today.
 * The full timestamp sits in the element's title either way.
 */
function clockLabel(ts) {
  const d = new Date(ts);
  const opts = d.toDateString() === new Date().toDateString()
    ? { hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };
  return d.toLocaleString(lang === 'th' ? 'th-TH' : undefined, opts);
}

/* ------------------------------ your profile ------------------------------ */

let userProfile = { name: '', greet: true, tone: '', use: '', starters: true, picture: '' };
let localAccount = null;
let localAccountWired = false;

/** Example questions per use, as translation keys. */
const STARTERS = {
  '': ['askAny1', 'askAny2', 'askAny3'],
  code: ['askCode1', 'askCode2', 'askCode3'],
  docs: ['askDocs1', 'askDocs2', 'askDocs3'],
  study: ['askStudy1', 'askStudy2', 'askStudy3'],
  business: ['askBusiness1', 'askBusiness2', 'askBusiness3'],
  content: ['askContent1', 'askContent2', 'askContent3'],
};

/** The picture and name above your own message; the time after them is kept. */
function paintUserName(role) {
  for (const node of role.querySelectorAll('.msg-avatar, .msg-who')) node.remove();
  const who = document.createElement('span');
  who.className = 'msg-who';
  who.textContent = userProfile.name || t('you');
  role.prepend(who);
  if (userProfile.picture) {
    const img = document.createElement('img');
    img.className = 'msg-avatar';
    img.alt = '';
    img.src = userProfile.picture;
    role.prepend(img);
  }
}

function paintProfile() {
  for (const role of document.querySelectorAll('.msg.user .role')) paintUserName(role);

  const greeting = el('emptyGreeting');
  greeting.hidden = !(userProfile.greet && userProfile.name);
  greeting.textContent = greeting.hidden ? '' : t('greetName', { name: userProfile.name });

  const starters = el('emptyStarters');
  starters.hidden = !userProfile.starters;
  starters.replaceChildren(
    ...(STARTERS[userProfile.use] || STARTERS['']).map((key) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ghost small';
      button.textContent = t(key);
      // Fills the box only: the person reads it and presses send.
      button.addEventListener('click', () => {
        input.value = t(key);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
      });
      return button;
    })
  );

  el('profileName').value = userProfile.name;
  el('profileGreet').checked = userProfile.greet;
  el('profileTone').value = userProfile.tone;
  el('profileUse').value = userProfile.use;
  el('profileStarters').checked = userProfile.starters;
  const preview = el('profilePicturePreview');
  preview.hidden = !userProfile.picture;
  if (userProfile.picture) preview.src = userProfile.picture;
  el('profilePictureRemove').hidden = !userProfile.picture;
}

async function saveProfile(patch) {
  userProfile = await api.profileSet(patch);
  if (localAccount && patch && Object.prototype.hasOwnProperty.call(patch, 'picture')) {
    localAccount = { ...localAccount, picture: userProfile.picture };
  }
  paintProfile();
  if (localAccountWired) paintLocalAccount();
}

/**
 * Let the person choose the part of a photo to keep: drag to move, zoom with the
 * slider or wheel. Resolves to a small square PNG, or null when cancelled.
 */
async function cropPicture(file) {
  const bitmap = await createImageBitmap(file);
  const dialog = el('cropDialog');
  const canvas = el('cropCanvas');
  const zoom = el('cropZoom');
  let x = bitmap.width / 2;
  let y = bitmap.height / 2;
  // The square of the photo that the circle shows, in the photo's own pixels.
  const side = () => Math.min(bitmap.width, bitmap.height) / Number(zoom.value);
  const paint = (target) => {
    const s = side();
    x = Math.min(Math.max(x, s / 2), bitmap.width - s / 2);
    y = Math.min(Math.max(y, s / 2), bitmap.height - s / 2);
    const ctx = target.getContext('2d');
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.drawImage(bitmap, x - s / 2, y - s / 2, s, s, 0, 0, target.width, target.height);
  };
  const move = (dx, dy) => {
    const scale = side() / canvas.clientWidth;
    x -= dx * scale;
    y -= dy * scale;
    paint(canvas);
  };

  let last = null;
  canvas.onpointerdown = (e) => {
    last = [e.clientX, e.clientY];
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!last) return;
    move(e.clientX - last[0], e.clientY - last[1]);
    last = [e.clientX, e.clientY];
  };
  canvas.onpointerup = canvas.onpointercancel = () => {
    last = null;
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoom.value = String(Number(zoom.value) * Math.exp(-e.deltaY * 0.0015));
    paint(canvas);
  };
  canvas.onkeydown = (e) => {
    const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key];
    if (!step) return;
    e.preventDefault();
    move(...step);
  };
  zoom.oninput = () => paint(canvas);
  // Escape closes this dialog only, not Settings underneath.
  dialog.onkeydown = (e) => e.stopPropagation();
  el('cropOk').onclick = () => dialog.close('ok');
  el('cropCancel').onclick = () => dialog.close('');

  zoom.value = '1';
  dialog.returnValue = '';
  dialog.showModal();
  paint(canvas);
  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        let out = null;
        if (dialog.returnValue === 'ok') {
          const small = document.createElement('canvas');
          small.width = small.height = 128;
          paint(small);
          out = small.toDataURL('image/png');
        }
        bitmap.close();
        resolve(out);
      },
      { once: true }
    );
  });
}

function paintLocalAccount() {
  const nameNode = el('accountProfileName');
  if (nameNode) nameNode.textContent = localAccount?.name || '';
  const img = el('accountPicturePreview');
  if (img) {
    const picture = userProfile.picture || localAccount?.picture || '';
    img.hidden = !picture;
    if (picture) img.src = picture;
  }
  const hasPassword = Boolean(localAccount && !localAccount.passwordless);
  const curLabel = el('accountCurrentPwLabel');
  if (curLabel) curLabel.hidden = !hasPassword;
  const curInput = el('accountCurrentPw');
  if (curInput) curInput.hidden = !hasPassword;
  const removeBtn = el('accountRemovePwBtn');
  if (removeBtn) removeBtn.hidden = !hasPassword;
  // A profile without a password deletes with the confirmation alone.
  const deletePw = el('accountDeletePw');
  if (deletePw) {
    deletePw.hidden = !hasPassword;
    deletePw.placeholder = t('profileDeletePwLabel');
  }
  const setKeyText = (node, key) => {
    if (!node) return;
    node.dataset.i18n = key;
    node.textContent = t(key);
  };
  setKeyText(el('accountPasswordHead'), hasPassword ? 'accountPasswordHead' : 'accountSetPasswordHead');
  setKeyText(el('accountChangePwBtn'), hasPassword ? 'accountChangePwBtn' : 'accountSetPasswordBtn');
  setKeyText(el('accountPasswordHint'), hasPassword ? 'accountPasswordHint' : 'accountPasswordHintNoPw');
}

function initLocalAccountPanel() {
  if (!localAccountWired) {
    localAccountWired = true;
    el('accountLockBtn')?.addEventListener('click', async () => {
      const btn = el('accountLockBtn');
      const msg = el('accountPasswordMsg');
      if (btn) btn.disabled = true;
      try {
        const res = await api.accountLock();
        if (res && res.ok === false) throw new Error('lock failed');
      } catch {
        if (msg) {
          msg.textContent = t('accountLockFailed');
          msg.className = 'settings-hint account-msg error';
        }
        if (btn) btn.disabled = false;
      }
    });
    el('accountDeleteBtn')?.addEventListener('click', () => showConfirmDeleteProfile());
    el('accountRenameBtn')?.addEventListener('click', () => openProfileRename());
    el('accountRenameCancel')?.addEventListener('click', () => closeProfileRename());
    el('accountRenameSave')?.addEventListener('click', () => saveProfileRename());
    el('accountRenameInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') saveProfileRename();
      else if (e.key === 'Escape') closeProfileRename();
    });
    el('accountChangePwBtn')?.addEventListener('click', async () => {
      const current = el('accountCurrentPw');
      const next = el('accountNewPw');
      const confirm = el('accountConfirmPw');
      const btn = el('accountChangePwBtn');
      const msg = el('accountPasswordMsg');
      const setMsg = (text, ok) => {
        if (!msg) return;
        msg.textContent = text;
        msg.className = `settings-hint account-msg ${ok ? 'ok' : 'error'}`;
      };
      if (!current || !next || !confirm) return;
      if (next.value.length < 4) {
        setMsg(t('accountPwWeak'), false);
        next.focus();
        return;
      }
      if (next.value !== confirm.value) {
        setMsg(t('accountPwMismatch'), false);
        confirm.focus();
        return;
      }
      if (btn) btn.disabled = true;
      try {
        const passwordless = Boolean(localAccount && localAccount.passwordless);
        const res = await api.accountChangePassword(passwordless ? '' : current.value, next.value);
        if (res?.ok) {
          current.value = '';
          next.value = '';
          confirm.value = '';
          if (res.user) {
            localAccount = { ...(localAccount || {}), ...res.user };
            paintLocalAccount();
          }
          setMsg(t('accountPwChanged'), true);
        } else {
          const map = {
            'invalid-password': 'accountPwWrong',
            'weak-password': 'accountPwWeak',
            'rekey-failed': 'accountPwRekeyFailed',
            'no-account': 'accountNoAccount',
          };
          setMsg(t(map[res?.error] || 'accountPwFailed'), false);
        }
      } catch {
        setMsg(t('accountPwFailed'), false);
      }
      if (btn) btn.disabled = false;
    });
    el('accountRemovePwBtn')?.addEventListener('click', async () => {
      const btn = el('accountRemovePwBtn');
      const current = el('accountCurrentPw');
      const msg = el('accountPasswordMsg');
      const setMsg = (text, ok) => {
        if (!msg) return;
        msg.textContent = text;
        msg.className = `settings-hint account-msg ${ok ? 'ok' : 'error'}`;
      };
      if (!localAccount || localAccount.passwordless) return;
      if (!window.confirm(t('accountRemovePwConfirm'))) return;
      if (btn) btn.disabled = true;
      try {
        const res = await api.accountRemovePassword(current ? current.value : '');
        if (res?.ok) {
          localAccount = { ...localAccount, passwordless: true };
          if (current) current.value = '';
          paintLocalAccount();
          setMsg(t('accountPwRemoved'), true);
        } else {
          const map = {
            'invalid-password': 'accountPwWrong',
            'rekey-failed': 'accountPwRekeyFailed',
            'no-account': 'accountNoAccount',
          };
          setMsg(t(map[res?.error] || 'accountPwFailed'), false);
        }
      } catch {
        setMsg(t('accountPwFailed'), false);
      }
      if (btn) btn.disabled = false;
    });
  }
  paintLocalAccount();
}

async function initProfile() {
  el('profileName').addEventListener('change', (e) => saveProfile({ name: e.target.value }));
  for (const [id, key] of [['profileGreet', 'greet'], ['profileStarters', 'starters']]) {
    el(id).addEventListener('change', (e) => saveProfile({ [key]: e.target.checked }));
  }
  for (const [id, key] of [['profileTone', 'tone'], ['profileUse', 'use']]) {
    el(id).addEventListener('change', (e) => saveProfile({ [key]: e.target.value }));
  }
  el('profilePicturePick').addEventListener('click', () => el('profilePictureFile').click());
  el('profilePictureRemove').addEventListener('click', () => saveProfile({ picture: '' }));
  el('profilePictureFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const picture = await cropPicture(file);
      if (picture) await saveProfile({ picture });
    } catch {
      showNotice(t('profilePictureFailed'));
    }
  });
  userProfile = await api.profileGet();
  paintProfile();
  initLocalAccountPanel();
}

function addMessage(kind, ts, model = null) {
  emptyState.hidden = true;
  const wrap = document.createElement('div');
  // `fresh` gives the entrance animation to live messages only; a replayed
  // transcript appears at once instead of every bubble fading in together.
  wrap.className = replayingTranscript ? `msg ${kind}` : `msg ${kind} fresh`;

  const role = document.createElement('div');
  role.className = 'role';
  if (kind === 'user') paintUserName(role);
  else role.textContent = kind === 'system' ? t('system') : messageAuthorFor(model);
  // When the message went out, or the answer came in. A replayed message keeps
  // the time it was stored with; a live one is stamped as it is drawn, which is
  // the moment it appeared on screen.
  const at = Number(ts) > 0 ? Number(ts) : Date.now();
  const time = document.createElement('time');
  time.className = 'msg-time';
  time.dateTime = new Date(at).toISOString();
  time.textContent = clockLabel(at);
  time.title = new Date(at).toLocaleString(lang === 'th' ? 'th-TH' : undefined);
  role.appendChild(time);
  wrap.appendChild(role);

  if (kind === 'user') {
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    wrap.appendChild(bubble);
  } else {
    //
    // A live readout of which parts of the turn are producing output right now.
    //
    // The three detail sections (thinking, tools, notes) are all collapsed, so
    // without this the only sign of activity was a collapsible row appearing —
    // and you had to open each one to find out whether the agent was reasoning,
    // calling a tool, or writing. A chip per active channel answers that at a
    // glance: whatever is running shows, whatever is idle disappears, and two
    // channels can show at once.
    //
    // `aria-live="polite"` so a screen reader hears the change without the
    // interruptions of a full announcement.
    const activity = document.createElement('div');
    activity.className = 'msg-activity';
    activity.setAttribute('aria-live', 'polite');
    activity.hidden = true;
    wrap.appendChild(activity);

    // Thinking is collapsed by default: a small toggle the user can open on demand.
    const thinkWrap = document.createElement('div');
    thinkWrap.className = 'thinking-wrap';

    const toggle = document.createElement('button');
    toggle.className = 'thinking-toggle';
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.hidden = true; // revealed once the model actually thinks

    const thinking = document.createElement('div');
    thinking.className = 'thinking';
    thinking.hidden = !thinkingOpen;
    followThinkingScroll(thinking);

    toggle.addEventListener('click', () => {
      const open = thinking.hidden;
      thinking.hidden = !open;
      // Remembered, because the transcript is rebuilt from state on every history
      // event: a box that reopened collapsed in the middle of a turn read as a
      // flicker rather than a repaint.
      thinkingOpen = open;
      toggle.setAttribute('aria-expanded', String(open));
      thinkWrap.classList.toggle('open', open);
      toggle.textContent = open ? `\u25be ${t('thinkingHide')}` : `\u25b8 ${t('thinkingShow')}`;
      if (open) scrollToBottom();
    });
    thinkWrap.appendChild(toggle);
    thinkWrap.appendChild(thinking);
    wrap.appendChild(thinkWrap);

    const toolsWrap = document.createElement('div');
    toolsWrap.className = 'tools-wrap';
    toolsWrap.hidden = true;

    const toolsToggle = document.createElement('button');
    toolsToggle.type = 'button';
    toolsToggle.className = 'tools-toggle';
    toolsToggle.hidden = true;
    toolsToggle.setAttribute('aria-expanded', 'false');

    const tools = document.createElement('div');
    tools.className = 'tools';
    tools.hidden = true;

    toolsToggle.addEventListener('click', () => {
      const open = tools.hidden;
      tools.hidden = !open;
      toolsToggle.setAttribute('aria-expanded', String(open));
      const chev = toolsToggle.querySelector('.tools-chevron');
      if (chev) chev.textContent = open ? '\u25be' : '\u25b8';
      if (open) scrollToBottom();
    });

    toolsWrap.append(toolsToggle, tools);
    wrap.appendChild(toolsWrap);

    const body = document.createElement('div');
    body.className = 'body';
    wrap.appendChild(body);
    // No copy button: selecting the part you want with the mouse is easier than
    // copying the whole reply and deleting the rest, and it leaves the answer
    // itself uncluttered. Code blocks keep their own copy, because a block is
    // exactly what you want to copy whole.
  }

  transcript.appendChild(wrap);
  // A new answer must not pull someone back down who is re-reading an older one.
  if (!replayingTranscript) scrollToBottom();
  return wrap;
}

/**
 * `/skill:name …` is one command to the agent and two things to the reader: the
 * skill in use, then the words they wrote. The transcript shows the words.
 */
const SKILL_COMMAND = /^\/skill:([^\s]+)[ \t]*/;

function displayPrompt(text) {
  const s = String(text || '');
  const m = SKILL_COMMAND.exec(s);
  return m ? s.slice(m[0].length) : s;
}

/**
 * Files a stored message attached come back as paths only (main strips the
 * "[Attached file: …]" note); they are drawn as the same 📄 chips the live
 * bubble had, not as the note the agent was given.
 */
function fileChipsFor(paths) {
  return (Array.isArray(paths) ? paths : []).map((p) => ({
    kind: 'file',
    path: p,
    name: String(p).split(/[\\/]/).pop() || p,
  }));
}

/*
 * The agent's reaction under a message the user sent: one small chip under the
 * bubble. A turn holds one reaction, so a later one replaces the chip.
 */
function paintReaction(wrap, emoji) {
  if (!wrap || !emoji) return;
  wrap.querySelectorAll('.msg-reaction').forEach((node) => node.remove());
  const chip = document.createElement('span');
  chip.className = 'msg-reaction';
  chip.textContent = emoji;
  chip.title = t('reactedWith');
  chip.setAttribute('aria-label', t('reactedWith'));
  wrap.appendChild(chip);
}

/* The reaction the agent put under the message that started the running turn. */
function applyReaction(p = {}) {
  const view = viewFor(p);
  if (!view || !p.emoji) return;
  const turn = [...(view.messages || [])].reverse().find((m) => m && m.kind === 'user');
  if (!turn) return;
  turn.reaction = p.emoji;
  if (view !== activeView()) return;
  const bubbles = transcript.querySelectorAll('.msg.user');
  paintReaction(bubbles[bubbles.length - 1], p.emoji);
}

function renderUserMessage(text, attachments, extra = {}) {
  const wrap = addMessage('user', extra.ts);
  const bubble = wrap.querySelector('.bubble');
  const imgs = (attachments || []).filter((a) => a.kind !== 'file' && a.dataUri);
  const files = (attachments || []).filter((a) => a.kind === 'file');
  // Pictures this message carried, as paths to files that are still saved. Main
  // takes the "[Attached image saved to: …]" note back out of the stored text and
  // returns those paths beside it, because the session holds the note and not the
  // picture: a chat switch away and back used to show that note as prose.
  const stored = Array.isArray(extra.imagePaths) ? extra.imagePaths : [];

  if (imgs.length || stored.length) {
    const strip = document.createElement('div');
    strip.className = 'bubble-images';
    for (const img of imgs) strip.appendChild(galleryImage(img.dataUri, '', img.name || ''));
    if (stored.length) paintStoredImages(strip, stored, extra.cwd);
    bubble.appendChild(strip);
  }

  if (files.length) {
    const strip = document.createElement('div');
    strip.className = 'bubble-files';
    for (const f of files) {
      const chip = document.createElement('span');
      chip.className = 'bubble-file';
      chip.textContent = `📄 ${f.name}`;
      chip.title = f.path;
      strip.appendChild(chip);
    }
    bubble.appendChild(strip);
  }

  if (text) {
    const p = document.createElement('div');
    p.textContent = displayPrompt(text) || text;
    bubble.appendChild(p);
  }

  // Returned so the caller can hang a countdown row under this exact message.
  //
  // The transcript always follows this one to the bottom, even when the reader
  // has scrolled up. The guarded scroll deliberately holds still for an incoming
  // answer, so someone re-reading an old reply is not yanked away mid-sentence —
  // but a message the user just sent is different: they are watching their own
  // words land, and leaving the view where it was means they have to scroll down
  // to find a bubble that is already at the bottom. The normal "am I near the
  // bottom" test cannot be reused here either, because it reads false exactly in
  // the case that matters: they had scrolled up to read, then typed.
  // A replay draws the whole history at once and settles the position when it is
  // done; forcing the bottom here for each replayed message cost one full layout
  // per message, which is what made opening a long chat take seconds.
  // A reaction the agent already put on this message, drawn again after a reload.
  if (extra.reaction) paintReaction(wrap, extra.reaction);
  if (!replayingTranscript) scrollToBottom(true);

  return wrap;
}

/**
 * The token line under a bubble.
 *
 * Every figure here was reported by the provider; a model that reports nothing
 * gets no line rather than a zero that would read as "free". The row is updated
 * in place, because a tool-using turn draws several assistant messages into the
 * same bubble and only the turn's total belongs under it.
 *
 * Only the reply carries the line. The question was shown the same figures until
 * 2026-12-01 and it read as if sending cost nothing until the answer arrived; one
 * line per turn, under the answer, is what it means.
 */
function paintTokens(wrap, tokens) {
  if (!wrap || !tokens) return;
  const n = (value) => Number(value || 0).toLocaleString();
  const line = wrap.querySelector(':scope > .msg-tokens') || document.createElement('div');
  line.className = 'msg-tokens';
  // Headline is what this turn actually added (new prompt + reply); cache reads
  // are shown beside it because repeated tool calls re-read the same context and
  // would otherwise turn a small turn into a six-figure total.
  const fresh = tokens.fresh !== undefined ? tokens.fresh : tokens.total - tokens.cache;
  line.textContent = t('tokensUsed', {
    total: n(fresh),
    input: n(tokens.input),
    replied: n(tokens.replied),
    cache: n(tokens.cache),
    calls: n(tokens.calls),
  });
  line.title = t('tokensNote', {
    sent: n(tokens.sent),
    input: n(tokens.input),
    cache: n(tokens.cache),
    replied: n(tokens.replied),
    reasoning: n(tokens.reasoning),
    calls: n(tokens.calls),
  });
  if (!line.parentElement) wrap.appendChild(line);
}

/**
 * Write the token lines onto the turn that was just drawn live.
 *
 * A settle leaves the DOM alone on purpose (`options.soft`), so the figures —
 * which exist only once main has folded the provider's usage — have to be put on
 * the bubbles already on screen. Without this the line showed up only after
 * switching chat away and back (2026-12-01), because nothing repainted it.
 */
function paintSettledTokens(view) {
  const items = (view && view.messages) || [];
  // Only the turn that just settled: a reply with no figures of its own ends the
  // search, so an older turn's numbers can never be painted onto this one.
  let turn = null;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (!item) continue;
    if (item.kind === 'assistant' && item.turn) {
      turn = item.turn;
      break;
    }
    if (item.kind === 'user') break;
  }
  if (!turn) return;
  const bots = transcript.querySelectorAll('.msg.assistant');
  if (bots.length) paintTokens(bots[bots.length - 1], turn);
}

/**
 * A message typed while the agent is working is held for a few seconds first.
 *
 * Sending mid-turn was instant and final: a typo, or a second thought, could not
 * be taken back, and the only fix was to send a correction on top. So the message
 * is shown straight away — you see exactly what you sent — with a countdown and
 * two ways out: edit it, or drop it. When the countdown reaches zero it is sent
 * down the path the key would have taken anyway (steer for Enter, queue for
 * Ctrl+Enter), so nothing about sending changes, only the moment of it.
 *
 * If the turn finishes first the message goes immediately: there is no longer
 * anything to wait for.
 */
const HOLD_SECONDS = 5;

/** One pending hold per tab, so switching tabs cannot orphan a timer. */
const holds = new Map();

/**
 * Show the countdown row under a message and schedule the send.
 *
 * `send` is the real send. `giveUp` returns the text to the composer.
 */
/**
 * Show the countdown row and schedule the send.
 *
 * Two places a held message can live: under the bubble it was drawn in (`wrap`),
 * or under its row in the queue (`rowInto`, a function, because the queue is
 * re-rendered and the row does not exist yet at call time). Whichever it is, the
 * message is sent by `send()` at zero, and `onCancel(taken)` undoes it.
 *
 * `onCancel` receives `true` when the user chose "edit" (their words are owed
 * back to the composer) and `false` when they dropped it.
 *
 * The callback is read off the returned record when the button is pressed, not
 * captured here. A caller that has to know the item it just queued
 * (`queueMessage`) can only create its cancel handler after this returns, and a
 * captured `undefined` left Cancel doing nothing at all: the countdown row
 * disappeared but the message stayed in the queue.
 */
function holdMessage(view, wrap, { text, images, send, what, rowInto, onCancel }) {
  /*
   * A second message while one is still counting down.
   *
   * The old hold used to be cancelled silently: its row vanished, the message
   * stayed in the transcript looking sent, and it never went anywhere — the
   * promise the countdown made was broken in the one direction the user cannot
   * see. Whichever message was already counting down is sent now, so the newest
   * countdown is the only one on screen and nothing is lost (2026-11-26).
   */
  const previous = holds.get(view.tabId);
  if (previous && !previous.finished) {
    previous.finished = true;
    clearInterval(previous.timer);
    holds.delete(view.tabId);
    previous.row.remove();
    try {
      previous.send?.();
    } catch {}
  }

  const row = document.createElement('div');
  row.className = 'hold-row';

  const clock = document.createElement('span');
  clock.className = 'hold-clock';

  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'hold-btn';
  edit.textContent = t('holdEdit');

  const drop = document.createElement('button');
  drop.type = 'button';
  drop.className = 'hold-btn hold-drop';
  drop.textContent = t('holdCancel');

  row.append(clock, edit, drop);
  if (wrap) wrap.appendChild(row);

  let left = HOLD_SECONDS;
  const paint = () => {
    // `what` names the path so the countdown is not a mystery: a message going
    // into the queue reads differently from one joining the running turn.
    clock.textContent = t('holdCountdown', { n: left, what });
  };
  paint();

  const record = {
    id: holdIdFor(view),
    view,
    wrap,
    row,
    text,
    images,
    send,
    onCancel,
    rowInto,
    finished: false,
    timer: null,
  };
  holds.set(view.tabId, record);

  const detach = () => {
    record.finished = true;
    clearInterval(record.timer);
    holds.delete(view.tabId);
    row.remove();
  };

  record.timer = setInterval(() => {
    left -= 1;
    if (left > 0) {
      paint();
      return;
    }
    if (record.finished) return;
    detach();
    send();
  }, 1000);

  const giveBack = (taken) => {
    if (record.finished) return;
    detach();
    withdrawMessage(view, record.text);
    // Read from the record, not the destructured parameter: the caller may set
    // it after this function returned.
    const handler = record.onCancel || onCancel;
    if (typeof handler === 'function') {
      handler(taken);
      return;
    }
    // Transcript path: remove the entry and the bubble it drew.
    const at = (view.messages || []).findIndex((m) => m && m.pending && m.holdId === record.id);
    if (at !== -1) view.messages.splice(at, 1);
    if (wrap) wrap.remove();
    emptyState.hidden = (view.messages || []).length > 0;
    if (taken) {
      input.value = text || '';
      pendingImages = (images || []).slice();
      renderAttachments();
      updateSendState();
      input.focus();
    } else {
      showNotice(t('holdDropped'), 1800);
    }
  };

  edit.addEventListener('click', () => giveBack(true));
  drop.addEventListener('click', () => giveBack(false));

  // A queued message's row only exists after renderQueue(), so mount it now.
  if (!wrap && typeof rowInto === 'function') {
    const target = rowInto();
    if (target) target.appendChild(row);
  }

  return record;
}

/** A stable id so the message entry and its row agree on which hold they belong to. */
function holdIdFor(view) {
  view.holdSeq = (view.holdSeq || 0) + 1;
  return `${view.tabId}:${view.holdSeq}`;
}

/**
 * Words the user took back.
 *
 * A cancelled message must never be sent by anything else afterwards: not the
 * queue drain that was waiting behind its countdown, not a repaint that brought
 * a copy back. The text stays withdrawn until the user sends that same text on
 * purpose again (2026-11-26, reported after Cancel was pressed and the message
 * still went out).
 */
function withdrawMessage(view, text) {
  const clean = String(text || '').trim();
  if (!view || !clean) return;
  if (!(view.withdrawn instanceof Set)) view.withdrawn = new Set();
  view.withdrawn.add(clean);
}

/**
 * Stop a hold. `silent` keeps the message in the transcript (used by the
 * buttons, which remove it themselves); otherwise it is cancelled because the
 * message can no longer be sent as written — a tab switch, say.
 */
function cancelHold(view, { silent = false } = {}) {
  const record = holds.get(view?.tabId);
  if (!record || record.finished) return;
  record.finished = true;
  clearInterval(record.timer);
  holds.delete(view.tabId);
  record.row.remove();
  if (silent) return;
  // The message never went out, so it must not stay looking sent.
  if (typeof record.onCancel === 'function') {
    record.onCancel(true);
    return;
  }
  const at = (view.messages || []).findIndex((m) => m && m.pending && m.holdId === record.id);
  if (at !== -1) view.messages.splice(at, 1);
  if (record.wrap) record.wrap.remove();
  emptyState.hidden = (view.messages || []).length > 0;
  // Give the words back rather than swallowing them.
  if (!input.value.trim() && record.text) {
    input.value = record.text;
    updateSendState();
  }
}

/**
 * Stop the countdown attached to one queued message, keeping the message.
 *
 * The hold row is drawn inside the queue row it belongs to, so it can be found
 * from the queue id. This is the "I am about to change this message" path: the
 * clock must stop, but the item stays where it is, unlike `cancelHold`, which is
 * for the message being taken back or thrown away.
 */
function cancelHoldFor(queueId) {
  if (!queueId) return false;
  for (const [tabId, record] of [...holds.entries()]) {
    if (record.finished) continue;
    if (record.item?.queueId !== queueId) continue;
    const view = views.get(tabId);
    if (view) cancelHold(view, { silent: true });
    else {
      record.finished = true;
      clearInterval(record.timer);
      holds.delete(tabId);
      record.row.remove();
    }
    return true;
  }
  return false;
}

/** Nothing should fire for a tab the window is no longer showing. */
function cancelAllHolds(exceptTabId) {
  for (const tabId of [...holds.keys()]) {
    if (tabId === exceptTabId) continue;
    const view = views.get(tabId);
    if (view) cancelHold(view, { silent: true });
  }
}

function toolCard(container, { id, name, args }) {
  const card = document.createElement('div');
  card.className = 'tool collapsed';
  card.dataset.toolId = id;
  // A question put to another provider spends that key: say who and which model.
  const helping = name === 'helper_start' && args?.model !== '?';
  const asking = name === 'ask_model' || helping;
  if (asking) card.dataset.ask = args?.provider || '?';
  if (helping) {
    card.dataset.helper = '1';
    const known = activeView()?.helpers?.get(id);
    if (known) Object.assign(card.dataset, { helperState: known.state, helperStep: helperNow(known) });
    card.title = String(args?.task || '').slice(0, 600);
  }
  // Waiting on a helper: say which one and what it is on, not its internal id.
  const waiting = name === 'helper_result';
  if (waiting) card.dataset.waits = args?.id || '';
  const title = waiting ? t('helperWaitTitle') : helping ? t('helperRowTitle') : asking ? t('askRowTitle') : name;
  const known = waiting ? [...(activeView()?.helpers?.values() || [])].find((h) => h.id === args?.id) : null;
  const detail = waiting
    ? known
      ? helperWaitText(known)
      : container.querySelector('[data-helper] .tool-arg')?.textContent || ''
    : asking && args?.provider
      ? `${FPProvider.providerLabel(args.provider)} · ${args.model || ''}`
      : summarizeArgs(args);
  card.innerHTML = `
    <div class="tool-head">
      ${FPToolIcon.icon(name)}
      <span class="tool-name">${escapeHtml(title)}</span>
      <span class="tool-arg">${escapeHtml(detail)}</span>
      <span class="tool-status">${escapeHtml(t('toolRunning'))}</span>
    </div>
    <div class="tool-body"></div>
    <button type="button" class="tool-copy" hidden>${escapeHtml(t('copyOutput'))}</button>
  `;
  card.querySelector('.tool-head').addEventListener('click', () => {
    if (card.classList.toggle('collapsed')) return;
    const loadPreviews = card.__fpLoadPreviews;
    card.__fpLoadPreviews = null;
    loadPreviews?.();
  });
  card.querySelector('.tool-copy').addEventListener('click', (e) => {
    e.stopPropagation();
    const text = card.querySelector('.tool-body')?.textContent || '';
    if (text.trim()) MD.copyText(text);
    const btn = e.currentTarget;
    btn.textContent = t('copied');
    setTimeout(() => {
      btn.textContent = t('copyOutput');
    }, 1200);
  });
  container.appendChild(card);
  refreshToolsSummary(container);
  scrollToBottom();
  return card;
}

/**
 * Questions to other providers stay on screen while the cards are folded: they
 * spend another key, so they must not hide inside "used 3 tools".
 */
/** "กำลังอ่าน src/app.js · ทำไปแล้ว 3 ขั้น · 42 วินาที" */
function helperNow(known) {
  if (known.state !== 'running') return '';
  // A tool with no wording of its own shows its name.
  const say = (tool, target) => {
    const key = `helperDo_${tool || 'think'}`;
    return [t(key) === key ? tool : t(key), target].filter(Boolean).join(' ');
  };
  return [
    t('helperNowDoing', { what: say(known.tool, known.target) }),
    !known.tool && known.last ? t('helperLast', { what: say(known.last.tool, known.last.target) }) : '',
    known.steps ? t('helperSteps', { n: known.steps }) : '',
    t('helperSeconds', { n: Math.round((Date.now() - known.since) / 1000) }),
  ]
    .filter(Boolean)
    .join(' · ');
}

function helperWaitText(known) {
  const [provider, ...rest] = String(known.label || '').split('/');
  return [`${FPProvider.providerLabel(provider)} · ${rest.join('/')}`, helperNow(known)].filter(Boolean).join(' · ');
}

let helperTick = null;

/** Brings the helper's rows up to date, and keeps the clock moving while one works. */
function paintHelpers(view) {
  let running = false;
  for (const [callId, known] of view?.helpers || []) {
    running = running || known.state === 'running';
    const start = document.querySelector(`[data-tool-id="${callId}"]`);
    if (start) {
      Object.assign(start.dataset, { helperState: known.state, helperStep: helperNow(known) });
      refreshToolsSummary(start.parentElement);
    }
    // The last wait on this id: an older chat may hold the same id further up.
    const wait = [...document.querySelectorAll(`[data-waits="${known.id}"]`)].pop();
    if (wait && !wait.classList.contains('ok') && !wait.classList.contains('error')) {
      wait.querySelector('.tool-arg').textContent = helperWaitText(known);
      refreshToolsSummary(wait.parentElement);
    }
  }
  if (running && !helperTick) helperTick = setInterval(() => paintHelpers(activeView()), 1000);
  if (!running && helperTick) {
    clearInterval(helperTick);
    helperTick = null;
  }
}

function paintAskRows(wrap, toggle, cards) {
  wrap.querySelector('.tools-asks')?.remove();
  const asked = cards.filter((card) => card.dataset.ask);
  if (!asked.length) return;
  const list = document.createElement('div');
  list.className = 'tools-asks';
  for (const card of asked) {
    const ended = card.classList.contains('error') ? 'error' : card.classList.contains('ok') ? 'ok' : 'wait';
    let state = ended;
    let note = t({ wait: 'askWaiting', ok: 'askAnswered', error: 'askFailed' }[ended]);
    if (ended === 'ok') note += ` · ${card.querySelector('.tool-status').textContent}`;
    if (card.dataset.helper) {
      // The start call returns at once; the helper's own progress comes separately.
      const live = card.dataset.helperState;
      state = ended === 'error' || live === 'failed' ? 'error' : live === 'running' || ended === 'wait' ? 'wait' : 'ok';
      if (state === 'error') note = t('helperFailed');
      else if (state === 'wait') note = [t('helperRunning'), card.dataset.helperStep].filter(Boolean).join(' · ');
      else note = t(live === 'done' ? 'helperDone' : 'helperSent');
    }
    const row = document.createElement('div');
    row.className = `tools-ask is-${state}`;
    if (FPProvider.providerLogoPath(card.dataset.ask)) row.append(providerLogoImg(card.dataset.ask));
    else row.innerHTML = FPToolIcon.icon('provider_call');
    row.append(
      Object.assign(document.createElement('strong'), { textContent: card.querySelector('.tool-name').textContent }),
      Object.assign(document.createElement('span'), {
        className: 'ask-who',
        textContent: card.querySelector('.tool-arg').textContent,
      }),
      Object.assign(document.createElement('span'), {
        className: 'ask-state',
        textContent: note,
      })
    );
    // The task it was given, on hover.
    row.title = card.title;
    list.appendChild(row);
  }
  wrap.insertBefore(list, toggle);
}

/**
 * One compact line above the answer instead of a stack of cards:
 * "ใช้เครื่องมือ 5 ครั้ง · look_at_image ×3, bash ×2". Clicking opens the cards.
 */
function refreshToolsSummary(container) {
  if (!container) return;
  if (replayToolSummaries) {
    replayToolSummaries.add(container);
    return;
  }
  const wrap = container.closest('.tools-wrap');
  if (!wrap) return;
  const toggle = wrap.querySelector('.tools-toggle');
  if (!toggle) return;

  const cards = [...container.querySelectorAll('.tool')];
  if (!cards.length) {
    toggle.hidden = true;
    wrap.hidden = true;
    const stale = wrap.querySelector('.tools-latest');
    if (stale) stale.hidden = true;
    return;
  }
  wrap.hidden = false;
  paintAskRows(wrap, toggle, cards);

  const counts = new Map();
  for (const card of cards) {
    const name = card.querySelector('.tool-name')?.textContent || 'tool';
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  const names = [...counts.entries()].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name));
  const failed = cards.filter((card) => card.classList.contains('error')).length;
  const label = cards.length === 1 ? t('toolsUsedOne') : t('toolsUsed', { n: cards.length });
  const open = !container.hidden;

  toggle.textContent = '';
  const chev = document.createElement('span');
  chev.className = 'tools-chevron';
  chev.textContent = open ? '\u25be' : '\u25b8';
  const text = document.createElement('span');
  text.textContent = label;
  const detail = document.createElement('span');
  detail.className = 'tools-names';
  detail.textContent = failed
    ? `${names.join(', ')} · ${t('toolsFailed', { n: failed })}`
    : names.join(', ');
  toggle.append(chev, text, detail);
  toggle.classList.toggle('has-error', failed > 0);
  toggle.hidden = false;
  toggle.setAttribute('aria-expanded', String(open));

  //
  // The newest call, kept on screen under the folded summary line.
  //
  // A bash step that takes a minute used to leave the answer blank: the reader
  // had to open the cards, read the command, then close them again to keep the
  // transcript short — and did that on every step. One line with the newest
  // tool, its arguments and its state answers "what is it doing right now?"
  // without opening anything, and it is replaced (not appended) when the next
  // call starts, so the transcript does not grow by one line per tool call.
  //
  const latest = cards[cards.length - 1];
  let preview = wrap.querySelector('.tools-latest');
  if (!preview) {
    preview = document.createElement('div');
    preview.className = 'tools-latest';
    wrap.insertBefore(preview, toggle.nextSibling);
  }
  preview.replaceChildren();
  const latestName = latest.querySelector('.tool-name')?.textContent || 'tool';
  preview.append(
    Object.assign(document.createElement('span'), {
      className: 'latest-name',
      innerHTML: FPToolIcon.icon(latestName) + escapeHtml(latestName),
    }),
    Object.assign(document.createElement('span'), {
      className: 'latest-arg',
      textContent: latest.querySelector('.tool-arg')?.textContent || '',
    }),
    Object.assign(document.createElement('span'), {
      className: 'latest-status',
      textContent: latest.querySelector('.tool-status')?.textContent || '',
    })
  );
  preview.classList.toggle('is-error', latest.classList.contains('error'));
  // An ask already has its own line above; showing it twice says nothing more.
  preview.hidden = Boolean(latest.dataset.ask);
}

/* ------------------------------ sessions UI ------------------------------ */

/* ------------------------------ model picker ------------------------------ */
/*
 * The catalog is one flat, provider-tagged list. Rendering it as one native
 * <select> turned FreePi + Coarena + Zro into a wall of near-identical names,
 * so the visible control groups the same list by provider and leads each group
 * with that provider's mark. The hidden <select> stays the single source of
 * truth for IPC and the existing change handler.
 */

function modelKey(model) {
  return model ? `${model.provider}||${model.id}` : '';
}

function paintProviderMark(mark, provider) {
  if (!mark) return;
  mark.replaceChildren();
  if (!provider) return;

  const logo = FPProvider.providerLogoPath(provider);
  if (logo) {
    const img = document.createElement('img');
    img.src = logo;
    img.alt = '';
    img.draggable = false;
    // A missing bundled file must not leave an empty square in the picker.
    img.addEventListener(
      'error',
      () => {
        mark.replaceChildren();
        const letter = document.createElement('span');
        letter.className = 'model-logo-letter';
        letter.textContent = FPProvider.providerInitial(provider);
        mark.appendChild(letter);
      },
      { once: true }
    );
    mark.appendChild(img);
    return;
  }

  const letter = document.createElement('span');
  letter.className = 'model-logo-letter';
  letter.textContent = FPProvider.providerInitial(provider);
  mark.appendChild(letter);
}

/**
 * The catalog entry for a model. pi's `view.model` only carries id/name, so the
 * plan/price live on the matching entry in the model list — otherwise a paid
 * model would draw with a "free" badge. Falls back to the bare model when the
 * entry is gone (resumed session, removed key).
 */
function modelEntryFor(model) {
  if (!model) return null;
  const list = (menuModels.length ? menuModels : activeView()?.models || []).filter(Boolean);
  const entry = list.find((m) => m.id === model.id && m.provider === model.provider);
  return entry || model;
}

function paintModelTrigger(model) {
  model = modelEntryFor(model);
  const provider = model?.provider || '';
  const name = model?.name || model?.id || '';
  paintProviderMark(modelPickerMark, provider);
  modelPickerProvider.textContent = provider ? FPProvider.providerLabel(provider) : t('model');
  modelPickerName.textContent = name || '—';
  modelPickerBtn.title = model ? `${t('model')}: ${FPProvider.modelOptionLabel(model)}` : t('model');
  modelPickerBtn.setAttribute(
    'aria-label',
    model ? `${t('model')}: ${FPProvider.modelOptionLabel(model)}` : t('model')
  );
  // The badge follows the closed button too, so a paid model is never active
  // without the window saying so.
  const plan = model ? FPProvider.modelPlan(model) : 'free';
  modelPickerPlan.hidden = !model;
  modelPickerPlan.className = `model-picker-plan ${plan}`;
  modelPickerPlan.textContent = model ? planText(model) : '';
  modelPickerPlan.title = model ? planTitle(model) : '';
  // A row can be both: the price badge and the free-allowance chip.
  if (modelPickerFreeTier) {
    const freeTier = Boolean(model?.freeTier);
    modelPickerFreeTier.hidden = !freeTier;
    modelPickerFreeTier.textContent = freeTier ? t('planFreeTier') : '';
    modelPickerFreeTier.title = freeTier ? t('planFreeTierTitle') : '';
  }
}

/* ------------------------------ free vs paid ------------------------------ */

/**
 * Short text for a plan badge. A paid row shows the cost the catalog named
 * (`18x`, `$0.30/$1.10`) when there is one; the codes below are what a provider
 * sends when the cost needs a phrase instead of a number.
 */
const PLAN_NOTE_KEYS = {
  credit: 'planNoteCredit',
  daily: 'planNoteDaily',
  trial: 'planNoteTrial',
  wallet: 'planNoteWallet',
  routed: 'planNoteRouted',
  // Coarena prices every route at zero, so the only thing a free account can be
  // told about an excluded one is that it needs credits.
  paidOnly: 'planNotePaidOnly',
};

function planText(model) {
  if (FPProvider.modelPlan(model) === 'free') return t('planFree');
  if (FPProvider.modelPlan(model) === 'unknown') return t('planUnknown');
  const note = String(model?.planNote || '').trim();
  if (!note) return t('planPaid');
  return PLAN_NOTE_KEYS[note] ? t(PLAN_NOTE_KEYS[note]) : note;
}

/** Longer form for a tooltip: `Cost: billed to wallet`. */
function planTitle(model) {
  return `${t('planLabel')}: ${planText(model)}`;
}

function modelOptionButton(model, current) {
  const provider = FPProvider.providerLabel(model.provider);
  const name = model.name || model.id;
  const plan = FPProvider.modelPlan(model);
  const selected = Boolean(
    current && current.provider === model.provider && current.id === model.id
  );
  const fav = favoriteModels.has(modelKey(model));

  const holder = document.createElement('div');
  holder.className = 'model-row';

  const capabilities = [];
  if (model.recommended) capabilities.push(['todo_write', t('recommendedBadge'), t('recommendedTip')]);
  if (model.vision) capabilities.push(['image', t('visionBadge'), t('modelVisionTip')]);
  if (model.capabilities?.tools) capabilities.push(['agent_list', t('modelToolsBadge'), t('modelToolsTip')]);
  if (model.capabilities?.reasoning) capabilities.push(['provider_call', t('modelReasoningBadge'), t('modelReasoningTip')]);
  if (!capabilities.length) capabilities.push(['agent_message', t('modelTextBadge'), t('modelTextTip')]);

  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'model-option';
  row.setAttribute('role', 'option');
  row.setAttribute('aria-selected', String(selected));
  row.setAttribute('aria-label', `${FPProvider.modelOptionLabel(model)} — ${planTitle(model)}`);
  row.dataset.provider = model.provider;
  row.dataset.id = model.id;
  row.dataset.value = `${model.provider}||${model.id}`;
  row.dataset.plan = plan;
  const probe = probeResults[modelKey(model)];
  row.dataset.probe = probe ? (probe.ok ? 'ok' : 'fail') : '';
  // Provider, plan words and the id are all searchable, so "coarena" narrows
  // the whole list and "paid" (or "เสียเงิน") narrows to the rows that cost.
  row.dataset.search =
    `${provider} ${name} ${model.id} ${plan} ${{ paid: 'paid เสียเงิน', unknown: 'unknown ไม่ทราบราคา', free: 'free ฟรี' }[plan]}`.toLowerCase();
  row.tabIndex = -1;
  row.setAttribute('aria-description', capabilities.map(([, label]) => label).join(', '));

  const check = document.createElement('span');
  check.className = 'model-option-check';
  check.setAttribute('aria-hidden', 'true');
  check.textContent = '\u2713';

  const label = document.createElement('span');
  label.className = 'model-option-name';
  label.textContent = name;

  // The heading above already says the row is free, so only a row that spends
  // money carries a badge — and it carries the cost when the catalog knew one.
  row.append(check, label);
  // Whether this key answered on the last check (see model-probe.js).
  if (probe) {
    const mark = document.createElement('span');
    mark.className = `model-plan model-cell-probe ${probe.ok ? 'free' : 'paid'}`;
    mark.textContent = probe.ok ? `\u2713 ${t('probeOk')}` : `\u2715 ${t('probeFail')}`;
    mark.title = probeTip(probe);
    row.append(mark);
  }
  // The daily allowance is a second fact about the row, not a replacement for
  // the price: the quota chip says the first requests are covered, the price
  // badge says what the ones after that cost.
  // Everything about cost shares one cell, so the column lines up in every row.
  const cost = document.createElement('span');
  cost.className = 'model-cell-cost';
  if (model.freeTier) {
    const quota = document.createElement('span');
    quota.className = 'model-plan free';
    quota.textContent = t('planFreeTier');
    quota.title = t('planFreeTierTitle');
    cost.appendChild(quota);
  }
  // FreePi's two free kinds differ: one costs no credits, the other draws a few.
  const unlimited = model.access === 'free_unlimited';
  if (unlimited || (model.access === 'free' && model.usageX)) {
    const chip = document.createElement('span');
    chip.className = 'model-plan free';
    chip.textContent = unlimited ? t('planUnlimited') : `${model.usageX}x`;
    chip.title = unlimited ? t('planUnlimitedTitle') : t('planUsageTitle', { x: model.usageX });
    cost.appendChild(chip);
  }
  if (plan !== 'free') {
    const badge = document.createElement('span');
    badge.className = `model-plan ${plan}`;
    badge.textContent = planText(model);
    cost.appendChild(badge);
  }
  if (cost.childElementCount) row.append(cost);

  const star = document.createElement('button');
  star.type = 'button';
  star.className = 'model-star' + (fav ? ' on' : '');
  star.dataset.provider = model.provider;
  star.dataset.id = model.id;
  star.textContent = fav ? '\u2605' : '\u2606';
  star.title = fav ? t('unstar') : t('star');
  star.setAttribute('aria-label', star.title);
  star.setAttribute('aria-pressed', String(fav));

  const badges = document.createElement('span');
  badges.className = 'model-capabilities';
  badges.setAttribute('aria-hidden', 'true');
  for (const [icon, label, description] of capabilities) {
    const badge = document.createElement('span');
    badge.className = icon === 'image' ? 'model-capability model-vision' : 'model-capability';
    badge.dataset.label = label;
    badge.dataset.description = description;
    if (icon !== 'image') badge.innerHTML = FPToolIcon.icon(icon, 'model-capability-icon');
    badges.append(badge);
  }
  row.append(badges);
  holder.append(row, star);
  return holder;
}

function renderModelMenu(models, current) {
  hideModelTip();
  modelList.replaceChildren();
  const list = Array.isArray(models) ? models : [];
  loadCollapsedProviders();

  // Favourites sit in their own folder on top so a starred model is one click
  // away regardless of provider. It is a shortcut: the model still appears
  // under its provider below.
  const favorites = list.filter((model) => favoriteModels.has(modelKey(model)));
  if (favorites.length) modelList.appendChild(favoriteGroup(favorites, current));

  const groups = FPProvider.groupModelsByProvider(list);
  for (const group of groups) {
    const section = document.createElement('div');
    section.className = 'model-group collapsible';
    section.dataset.provider = group.provider;
    section.setAttribute('role', 'group');
    section.setAttribute('aria-label', group.label);

    // The header is the handle. Eighteen Coarena models plus seventeen FreePI
    // ones is a long scroll, and reaching the third provider meant passing every
    // row of the first two. Closed, a provider costs one row instead of ten — and
    // it remembers being closed, so the folders you never use stay out of the way.
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'model-group-head';
    head.title = t('groupToggleTitle', { name: group.label });
    head.setAttribute('aria-controls', `model-group-${group.provider}`);

    const mark = document.createElement('span');
    mark.className = 'model-group-mark';
    paintProviderMark(mark, group.provider);

    const label = document.createElement('span');
    label.className = 'model-group-name';
    label.textContent = group.label;

    const chev = document.createElement('span');
    chev.className = 'model-group-chev';
    chev.setAttribute('aria-hidden', 'true');
    chev.textContent = '\u25BC';

    const count = document.createElement('span');
    count.className = 'model-group-count';
    count.textContent = String(group.models.length);

    head.append(mark, label, chev, count);
    section.appendChild(head);

    const body = document.createElement('div');
    body.className = 'model-group-body';
    body.id = `model-group-${group.provider}`;

    // Every provider gets its free / paid headings, even when only one kind is
    // present: a paid row must never sit unlabelled among free ones, and an
    // all-free provider should say so rather than leave the user guessing.
    for (const part of group.sections) {
      const bucket = document.createElement('div');
      bucket.className = 'model-section';
      bucket.dataset.plan = part.plan;

      const sub = document.createElement('div');
      sub.className = `model-section-head ${part.plan}`;
      sub.textContent = t({ paid: 'planSectionPaid', unknown: 'planUnknown', free: 'planSectionFree' }[part.plan]);
      const subCount = document.createElement('span');
      subCount.className = 'model-section-count';
      subCount.textContent = String(part.models.length);
      sub.appendChild(subCount);
      bucket.appendChild(sub);

      for (const model of part.models) {
        bucket.appendChild(modelOptionButton(model, current));
      }
      body.appendChild(bucket);
    }
    section.appendChild(body);

    const applyState = () => setGroupOpen(section, !collapsedProviders.has(group.provider));
    applyState();
    head.addEventListener('click', () => {
      if (collapsedProviders.has(group.provider)) collapsedProviders.delete(group.provider);
      else collapsedProviders.add(group.provider);
      applyState();
      saveCollapsedProviders();
    });

    modelList.appendChild(section);
  }
}

/**
 * Which provider folders are closed, remembered across windows.
 *
 * Kept in prefs rather than in memory so a folder the reader closed stays closed
 * after a restart: reopening everything on every launch would make the choice
 * look like it did nothing.
 */
const collapsedProviders = new Set();
let collapsedProvidersLoaded = false;

function loadCollapsedProviders() {
  if (collapsedProvidersLoaded) return;
  collapsedProvidersLoaded = true;
  const saved = appPrefs && appPrefs.collapsedProviders;
  if (!Array.isArray(saved)) return;
  for (const key of saved) {
    if (typeof key === 'string' && key) collapsedProviders.add(key);
  }
}

function saveCollapsedProviders() {
  // A failed save lost the choice with nothing said anywhere; the console is the
  // only place a renderer can put it (2026-11-27).
  api.setPrefs({ collapsedProviders: [...collapsedProviders].filter(Boolean).slice(0, 30) }).catch((err) => {
    console.warn('[prefs] collapsedProviders not saved:', err?.message || err);
  });
}

el('modelCollapseAll').addEventListener('click', () => {
  for (const group of modelList.querySelectorAll('.model-group')) {
    collapsedProviders.add(group.dataset.provider);
    setGroupOpen(group, false);
  }
  saveCollapsedProviders();
});

/** Open or close one provider folder, keeping the header's state in sync. */
function setGroupOpen(section, open) {
  const body = section.querySelector('.model-group-body');
  const head = section.querySelector('.model-group-head');
  if (!body || !head) return;
  section.classList.toggle('collapsed', !open);
  body.hidden = !open;
  head.setAttribute('aria-expanded', String(open));
}

function visibleModelOptions() {
  return [...modelList.querySelectorAll('.model-option')].filter(
    (row) =>
      !row.hidden &&
      !row.closest('.model-row')?.hidden &&
      !row.closest('.model-section')?.hidden &&
      !row.closest('.model-group-body')?.hidden &&
      !row.closest('.model-group')?.hidden
  );
}

function filterModelMenu() {
  hideModelTip();
  const query = modelSearch.value.trim().toLowerCase();
  const freeOnly = Boolean(modelFreeOnly?.checked);
  const usableOnly = Boolean(modelUsableOnly?.checked);
  /*
   * Only typing opens folders. "Free only" used to count as a search too, so one
   * tick sprang every provider open — including the ones the reader had folded
   * away. It is a filter now: it hides paid rows and leaves the folders as they
   * were left.
   */
  const searching = Boolean(query);
  let visible = 0;
  for (const group of modelList.querySelectorAll('.model-group')) {
    let shown = 0;
    for (const section of group.querySelectorAll('.model-section')) {
      let inSection = 0;
      for (const row of section.querySelectorAll('.model-option')) {
        const match =
          (!query || row.dataset.search.includes(query)) &&
          (!freeOnly || row.dataset.plan === 'free') &&
          (!usableOnly || row.dataset.probe === 'ok');
        (row.closest('.model-row') || row).hidden = !match;
        if (match) inSection += 1;
      }
      section.hidden = inSection === 0;
      shown += inSection;
    }
    group.hidden = shown === 0;
    visible += shown;
    // Typing is a search, not a browse: a closed folder would hide the very row
    // the query found. Open every folder while a filter is on, and hand the
    // reader's own choice back as soon as the search is cleared.
    if (group.classList.contains('collapsible')) {
      setGroupOpen(group, searching || !collapsedProviders.has(group.dataset.provider));
    }
  }
  modelMenuEmpty.hidden = visible > 0;
  modelMenuEmpty.textContent = t('noModelsMatch');
}

function syncModelMenuSelection() {
  const value = helperMenu ? (helperPick ? modelKey(helperPick) : '') : modelSelect.value;
  for (const row of modelList.querySelectorAll('.model-option')) {
    row.setAttribute('aria-selected', String(row.dataset.value === value));
  }
}

function openModelMenu() {
  if (!modelSelect.options.length || modelPickerBtn.disabled) return;
  modelMenu.hidden = false;
  modelPickerBtn.setAttribute('aria-expanded', 'true');
  modelSearch.value = '';
  modelSearch.placeholder = t('searchModels');
  // A result from last time is not a result for this visit.
  if (modelRefreshNote) modelRefreshNote.hidden = true;
  filterModelMenu();
  loadProbeStatus();

  // Bring the active model into view before the user starts typing.
  const selected = modelList.querySelector('.model-option[aria-selected="true"]');
  if (selected) selected.scrollIntoView({ block: 'center' });

  requestAnimationFrame(() => {
    modelSearch.focus({ preventScroll: true });
    modelSearch.select();
  });
}

function closeModelMenu({ focus = false } = {}) {
  if (modelMenu.hidden) return;
  modelMenu.hidden = true;
  hideModelTip();
  modelPickerBtn.setAttribute('aria-expanded', 'false');
  if (helperMenu) leaveHelperMenu();
  if (focus) modelPickerBtn.focus({ preventScroll: true });
}

function toggleModelMenu() {
  if (helperMenu) closeModelMenu();
  if (modelMenu.hidden) openModelMenu();
  else closeModelMenu({ focus: true });
}

function moveModelMenuFocus(delta) {
  const options = visibleModelOptions();
  if (!options.length) return;
  const at = options.indexOf(document.activeElement);
  const next =
    at === -1 ? (delta > 0 ? 0 : options.length - 1) : (at + delta + options.length) % options.length;
  options[next].focus({ preventScroll: true });
  options[next].scrollIntoView({ block: 'nearest' });
}

function chooseModel(provider, id) {
  if (!provider || !id) return;
  if (helperMenu) {
    closeModelMenu({ focus: true });
    setHelper({ provider, id });
    return;
  }
  closeModelMenu({ focus: true });
  const next = `${provider}||${id}`;
  if (modelSelect.value === next) return;
  // A model change made while a turn is running is not reversible: the reply in
  // progress already belongs to the old model and its cost is already spent. A
  // stray click on a long list should not move the next turn silently, so ask.
  const view = activeView();
  if (view?.busy) {
    const entry = (view.models || []).find((m) => m && m.provider === provider && m.id === id);
    showConfirmDialog({
      kind: 'modelBusy',
      state: { provider, id },
      title: t('modelBusyTitle'),
      sub: t('modelBusySub'),
      target: entry ? FPProvider.modelOptionLabel(entry) : `${provider}/${id}`,
      meta: t('modelBusyMeta'),
      action: t('modelBusyAction'),
    });
    return;
  }
  applyModelChoice(provider, id);
}

/** Point the hidden <select> at a model and let its change handler do the work. */
function applyModelChoice(provider, id) {
  const next = `${provider}||${id}`;
  if (!provider || !id) return;
  if (modelSelect.value === next) return;
  modelSelect.value = next;
  if (modelSelect.value !== next) return;
  modelSelect.dispatchEvent(new Event('change', { bubbles: true }));
}

/** What the model picker was last built from; see renderModelPicker. */
let modelPickerSignature = '';

function renderModelPicker(view) {
  const models = Array.isArray(view?.models) ? view.models : [];
  const current = view?.model || null;

  modelSearch.placeholder = t('searchModels');
  modelMenuEmpty.textContent = t('noModelsMatch');
  modelList.setAttribute('aria-label', t('model'));
  modelFreeOnlyLabel.textContent = t('freeOnly');
  modelFreeOnly.title = t('freeOnly');
  modelFreeOnly.setAttribute('aria-label', t('freeOnly'));

  /*
   * The catalog is usually the same list on every chat switch (a thousand
   * models). Rebuilding the <select> and the whole menu each time was most of
   * the cost of switching chats, so an unchanged list only moves the selection.
   */
  const signature = `${typeof lang === 'string' ? lang : ''}|${models
    .map((m) => [
      m.provider, m.id, m.name || '', m.free ? 1 : 0,
      Boolean(m.vision), Boolean(m.capabilities?.tools), Boolean(m.capabilities?.reasoning),
    ].join('/'))
    .join(',')}`;
  if (signature === modelPickerSignature && models.length) {
    modelSelect.value = current ? modelKey(current) : '';
    modelPickerBtn.disabled = false;
    menuModels = models;
    menuCurrent = current;
    paintModelTrigger(current);
    syncModelMenuSelection();
    if (!modelMenu.hidden) filterModelMenu();
    return;
  }
  modelPickerSignature = signature;

  modelSelect.innerHTML = '';
  for (const model of models) {
    const option = document.createElement('option');
    option.value = modelKey(model);
    option.textContent = FPProvider.modelOptionLabel(model);
    if (current && model.provider === current.provider && model.id === current.id) {
      option.selected = true;
    }
    modelSelect.appendChild(option);
  }

  modelPickerBtn.disabled = models.length === 0;
  menuModels = models;
  menuCurrent = current;
  paintModelTrigger(current);
  paintHelperButton();
  if (helperMenu) {
    // A catalog arriving while the helper is being chosen must not shut the menu.
    const listed = new Set(helperMenu.map(modelKey));
    helperMenu = models.filter((m) => listed.has(modelKey(m)));
    renderModelMenu(helperMenu, helperPick);
  } else renderModelMenu(models, current);
  syncModelMenuSelection();

  if (!models.length) closeModelMenu();
  else if (!modelMenu.hidden) filterModelMenu();
}

modelPickerBtn.addEventListener('click', toggleModelMenu);

// "Free only" is a display preference rather than a credential, so
// localStorage is the right shelf for it. The default is to show everything.
const FREE_ONLY_KEY = 'ntapi.modelFreeOnly';
try {
  modelFreeOnly.checked = localStorage.getItem(FREE_ONLY_KEY) === '1';
} catch {}
modelFreeOnly.addEventListener('change', () => {
  try {
    localStorage.setItem(FREE_ONLY_KEY, modelFreeOnly.checked ? '1' : '0');
  } catch {}
  filterModelMenu();
});

/* ------------------------- usable models ------------------------- */

// Which models the saved keys answered on the last check: { "provider||id": { ok, at, error? } }.
let probeResults = {};
const USABLE_ONLY_KEY = 'ntapi.modelUsableOnly';
try {
  modelUsableOnly.checked = localStorage.getItem(USABLE_ONLY_KEY) === '1';
} catch {}
modelUsableOnly.addEventListener('change', () => {
  try {
    localStorage.setItem(USABLE_ONLY_KEY, modelUsableOnly.checked ? '1' : '0');
  } catch {}
  filterModelMenu();
});

function probeTip(probe) {
  const date = new Date(probe.at).toLocaleString();
  if (probe.ok) return t('probeOkTip', { date });
  const why = probe.error === 'timeout' ? t('probeTimeout') : probe.error;
  return t('probeFailTip', { date, error: why });
}

/** The last check's results, read again each time the list opens. */
function loadProbeStatus() {
  api
    .modelsProbeStatus()
    .then((status) => {
      probeResults = status || {};
      if (!modelMenu.hidden) {
        renderModelMenu(menuModels, menuCurrent);
        filterModelMenu();
      }
    })
    .catch(() => {});
}

/*
 * One settings card can stand for several engine catalogs: FreePi has two, and
 * llama.cpp is the local chat. The fetch button in Settings > Providers checks them all.
 */
const PROBE_GROUPS = { freepi: ['free-pi', 'free-pi-defense'], llamacpp: ['local-chat'] };
const probeIdsOf = (id) => PROBE_GROUPS[id] || [id];

/** How many models a card lists, and how many of the checked ones answered. */
function usableSummary(id) {
  const ids = probeIdsOf(id);
  const counts = lastCatalogData.counts || {};
  const listed = ids.reduce((n, p) => n + (typeof counts[p] === 'number' ? counts[p] : 0), 0);
  const rows = Object.entries(probeResults).filter(([key]) => ids.includes(key.split('||')[0]));
  return { listed, checked: rows.length, ok: rows.filter(([, r]) => r.ok).length };
}

/** One line under each card: how many of its models answered the last check. */
function ensureProviderCheckButton(id) {
  const card = document.querySelector(`#providerDetail .provider-card[data-provider="${id}"]`);
  const actions = card?.querySelector('.provider-actions');
  if (!actions) return;
  let note = card.querySelector('.provider-check-note');
  if (!note) {
    note = document.createElement('p');
    note.className = 'settings-hint provider-check-note';
    actions.insertAdjacentElement('afterend', note);
  }
  const keyed = providerTileHasKey(providerStatusOf(id));
  note.hidden = !keyed;
  const s = usableSummary(id);
  if (!lastCatalogData.at && !s.listed) note.textContent = t('probeCardLoading');
  else if (s.checked) note.textContent = t('probeCardSummary', { ok: s.ok, checked: s.checked, listed: s.listed });
  else note.textContent = t('probeCardNotChecked', { listed: s.listed });
}

function paintProviderChecks() {
  for (const id of PROVIDER_TILE_ORDER) ensureProviderCheckButton(id);
  paintProviderGrid();
}

/*
 * Fetch everything: read every provider's latest list, then check which models
 * answer on the saved keys. The run lives in the main process, so this page only
 * shows its progress and can be closed while it goes on.
 */
let fetchAllState = { running: false, phase: 'idle' };
let fetchAllPollAt = 0;
let fetchAllListApplied = 0;

function fetchAllNames(ids) {
  return ids.map((id) => FPProvider.providerLabel(id) || id).join(', ');
}

/** Title, count, bar fill and the "who is working now" line; null when there is nothing to show. */
function fetchAllView(state) {
  const waiting = t('fetchAllWhoWait');
  if (state.phase === 'lists') {
    const l = state.lists || { total: 0, done: 0, active: [] };
    return {
      title: t('fetchAllTitleLists'),
      count: `${l.done} / ${l.total}`,
      pct: l.total ? l.done / l.total : 0,
      who: l.active?.length ? t('fetchAllWhoLists', { names: fetchAllNames(l.active) }) : waiting,
    };
  }
  if (state.phase === 'checks') {
    const c = state.checks || { total: 0, done: 0, active: [] };
    return {
      title: t('fetchAllTitleChecks'),
      count: `${c.done} / ${c.total}`,
      pct: c.total ? c.done / c.total : 0,
      who: c.active?.length ? t('fetchAllWhoChecks', { names: fetchAllNames(c.active) }) : waiting,
    };
  }
  if (state.phase === 'done') {
    const s = state.summary || {};
    const unread = (s.listErrors || []).map((e) => e.provider);
    return {
      title: t('fetchAllDoneTitle'),
      count: t('fetchAllDoneCount', { ok: s.ok || 0, tested: s.tested || 0 }),
      pct: 1,
      who: unread.length ? t('fetchAllListErrors', { names: fetchAllNames(unread) }) : t('fetchAllDoneWho'),
    };
  }
  if (state.phase === 'error') {
    return { title: t('fetchAllErrorTitle'), count: '', pct: 0, who: state.error || '' };
  }
  return null;
}

function refreshProbeResults() {
  api
    .modelsProbeStatus()
    .then((status) => {
      probeResults = status || {};
      paintProviderChecks();
    })
    .catch(() => {});
}

/** Repaint the block from a state, pushed by the main process or read when Settings opens. */
function paintFetchAll(state) {
  if (!state) return;
  const prev = fetchAllState;
  fetchAllState = state;
  const running = Boolean(state.running);

  const btn = el('fetchAllBtn');
  btn.disabled = running;
  btn.textContent = running ? t('fetchAllRunning') : t('fetchAll');

  // The lists are read: the cards and tiles show the new counts at once.
  if (state.listResult && state.listResult.at > Math.max(fetchAllListApplied, lastCatalogData.at)) {
    fetchAllListApplied = state.listResult.at;
    lastCatalogData = {
      counts: state.listResult.counts || {},
      errors: state.listResult.errors || [],
      hidden: state.listResult.hidden || {},
      at: state.listResult.at,
    };
    paintProviderChecks();
  }
  // While checking, read the saved results back about every two seconds.
  if (running && state.phase === 'checks' && Date.now() - fetchAllPollAt > 2000) {
    fetchAllPollAt = Date.now();
    refreshProbeResults();
  }
  // The run ended while this page was watching: say so once.
  if (prev.running && !running) {
    refreshProbeResults();
    if (state.phase === 'done') {
      const s = state.summary || {};
      showNotice(t('fetchAllNotice', { tested: s.tested || 0, ok: s.ok || 0, failed: s.failed || 0 }), 8000);
    } else if (state.phase === 'error') {
      showNotice(`${t('fetchAllErrorTitle')}: ${state.error || ''}`, 8000);
    }
  }

  const view = fetchAllView(state);
  const panel = el('fetchAllPanel');
  panel.hidden = !view;
  if (!view) return;
  const pct = Math.round(view.pct * 100);
  panel.classList.toggle('running', running);
  panel.classList.toggle('failed', state.phase === 'error');
  el('fetchAllTitle').textContent = view.title;
  el('fetchAllCount').textContent = view.count;
  el('fetchAllFill').style.width = `${pct}%`;
  el('fetchAllWho').textContent = view.who;
  panel.querySelector('.fetch-all-track').setAttribute('aria-valuenow', String(pct));
}

/** Ask first, in the app's own dialog: every model gets one request. */
async function askFetchAll() {
  if (fetchAllState.running) return;
  let preview;
  try {
    preview = await api.modelsFetchAllPreview();
  } catch (err) {
    showNotice(`${t('fetchAllErrorTitle')}: ${err instanceof Error ? err.message : String(err)}`, 6000);
    return;
  }
  showConfirmDialog({
    kind: 'fetchAll',
    title: t('fetchAllConfirmTitle'),
    sub: t('fetchAllConfirmSub', { n: preview.models, p: preview.providers }),
    meta: t('fetchAllConfirmMeta'),
    action: t('fetchAllStart'),
  });
}

/** The run reports through events; the invoke only returns once the whole run has ended. */
function startFetchAll() {
  api.modelsFetchAll().catch((err) => {
    showNotice(`${t('fetchAllErrorTitle')}: ${err instanceof Error ? err.message : String(err)}`, 8000);
  });
}

el('fetchAllBtn').addEventListener('click', askFetchAll);
api.onModelsFetchAllProgress((state) => paintFetchAll(state));
api.modelsFetchAllState().then((state) => paintFetchAll(state)).catch(() => {});

/* ------------------------- favourite models ------------------------- */

// Stars live in localStorage next to the "free only" preference: cosmetic,
// per machine, and never sent to a provider.
const FAVORITES_KEY = 'ntapi.favoriteModels';
let favoriteModels = new Set();
try {
  const saved = JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]');
  if (Array.isArray(saved)) favoriteModels = new Set(saved.filter((v) => typeof v === 'string'));
} catch {}
let menuModels = [];
let menuCurrent = null;

function saveFavorites() {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favoriteModels]));
  } catch {}
}

function toggleFavorite(provider, id) {
  if (!provider || !id) return;
  const key = `${provider}||${id}`;
  if (favoriteModels.has(key)) favoriteModels.delete(key);
  else favoriteModels.add(key);
  saveFavorites();
  if (helperMenu) renderModelMenu(helperMenu, helperPick);
  else renderModelMenu(menuModels, menuCurrent);
  filterModelMenu();
  syncModelMenuSelection();
}

/** The starred models as their own folder at the top of the list. */
function favoriteGroup(models, current) {
  const group = document.createElement('div');
  group.className = 'model-group model-group-fav';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', t('favorites'));

  const head = document.createElement('div');
  head.className = 'model-group-head';
  const mark = document.createElement('span');
  mark.className = 'model-group-mark model-group-mark-star';
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = '\u2605';
  const label = document.createElement('span');
  label.className = 'model-group-name';
  label.textContent = t('favorites');
  const count = document.createElement('span');
  count.className = 'model-group-count';
  count.textContent = String(models.length);
  head.append(mark, label, count);
  group.appendChild(head);

  const bucket = document.createElement('div');
  bucket.className = 'model-section';
  bucket.dataset.plan = 'free';
  for (const model of models) bucket.appendChild(modelOptionButton(model, current));
  group.appendChild(bucket);
  return group;
}

/* --------------------- provider bubble on hover --------------------- */

// One bubble serves provider rows and their individual capability icons.
const modelTip = el('modelTip');

function showModelTip(row, capability) {
  if (!modelTip) return;
  modelTip.replaceChildren();
  modelTip.classList.toggle('is-capability', Boolean(capability));
  if (capability) {
    const label = document.createElement('strong');
    label.textContent = capability.dataset.label;
    const description = document.createElement('span');
    description.textContent = capability.dataset.description;
    modelTip.append(label, description);
  } else {
    const provider = row.dataset.provider;
    const logo = FPProvider.providerLogoPath(provider);
    if (logo) {
      const img = document.createElement('img');
      img.src = logo;
      img.alt = '';
      modelTip.appendChild(img);
    } else {
      const letter = document.createElement('span');
      letter.className = 'model-tip-letter';
      letter.textContent = FPProvider.providerInitial(provider);
      modelTip.appendChild(letter);
    }
    const text = document.createElement('span');
    text.textContent = FPProvider.providerLabel(provider);
    modelTip.appendChild(text);
  }

  modelTip.hidden = false;
  const r = (capability || row).getBoundingClientRect();
  const w = modelTip.offsetWidth;
  const h = modelTip.offsetHeight;
  const above = r.top - h - 8;
  const top = above >= 8 ? above : Math.min(r.bottom + 8, window.innerHeight - h - 8);
  const left = capability ? r.left + (r.width - w) / 2 : r.left;
  modelTip.style.top = `${Math.max(8, top)}px`;
  modelTip.style.left = `${Math.max(8, Math.min(left, window.innerWidth - w - 8))}px`;
}

function hideModelTip() {
  if (modelTip) modelTip.hidden = true;
}

modelList.addEventListener('pointerover', (e) => {
  const row = e.target.closest?.('.model-option');
  if (row) showModelTip(row, e.target.closest('.model-capability'));
});
modelList.addEventListener('pointerout', (e) => {
  if (!e.relatedTarget?.closest?.('.model-option')) hideModelTip();
});
modelList.addEventListener('scroll', hideModelTip);
modelPickerBtn.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    openModelMenu();
  }
});

modelSearch.addEventListener('input', filterModelMenu);

/*
 * "Update model list".
 *
 * The catalogs are read once when a tab opens and kept for ten minutes, so a
 * provider that shipped a model this afternoon is not in the list until then.
 * This button asks for the current lists on purpose and reports what came back,
 * per provider, in the line under the search box — the rows themselves arrive
 * through the usual model list, so nothing here rebuilds the menu by hand.
 */
modelRefresh.addEventListener('click', async () => {
  if (modelRefresh.getAttribute('aria-busy') === 'true') return;
  modelRefresh.setAttribute('aria-busy', 'true');
  modelRefresh.disabled = true;
  modelRefreshNote.hidden = false;
  modelRefreshNote.classList.remove('error');
  modelRefreshNote.textContent = t('modelRefreshBusy');

  const label = (id) => FPProvider.providerLabel(id) || id;
  try {
    const res = await api.modelsRefresh();
    const counts = Object.entries(res?.counts || {}).filter(([, n]) => Number(n) > 0);
    // Each one with its reason: "failed" alone leaves nothing to act on.
    const failed = (Array.isArray(res?.errors) ? res.errors : []).map(
      (e) => {
        const what = typeof e.kept === 'boolean' ? ` · ${t(e.kept ? 'modelRefreshKept' : 'modelRefreshNoList')}` : '';
        return `${label(e.provider)} (${String(e.error || '').slice(0, 80)}${what})`;
      }
    );
    let anyHidden = false;
    // FreePi is two providers under one name: one total, not the name twice.
    const totals = new Map();
    for (const [provider, n] of counts) {
      const hidden = Number(res?.hidden?.[provider]) || 0;
      anyHidden ||= hidden > 0;
      const sum = totals.get(label(provider)) || { n: 0, hidden: 0 };
      totals.set(label(provider), { n: sum.n + n, hidden: sum.hidden + hidden });
    }
    const parts = [...totals].map(
      ([name, { n, hidden }]) => `${name} ${n}${hidden > 0 ? ` (${t('modelRefreshHidden')} ${hidden})` : ''}`
    );
    if (!parts.length && !failed.length) {
      modelRefreshNote.textContent = t('modelRefreshNone');
    } else {
      modelRefreshNote.textContent = [
        parts.join(' · '),
        failed.length ? `${t('modelRefreshFailed')}: ${failed.join(', ')}` : '',
        anyHidden ? t('modelRefreshHiddenWhy') : '',
      ]
        .filter(Boolean)
        .join('\n');
      modelRefreshNote.classList.toggle('error', failed.length > 0);
    }
  } catch {
    modelRefreshNote.classList.add('error');
    modelRefreshNote.textContent = t('modelRefreshFailed');
  }

  modelRefresh.setAttribute('aria-busy', 'false');
  modelRefresh.disabled = false;
});
modelSearch.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    moveModelMenuFocus(e.key === 'ArrowDown' ? 1 : -1);
  } else if (e.key === 'Enter') {
    const first = visibleModelOptions()[0];
    if (first) {
      e.preventDefault();
      first.click();
    }
  }
});

modelList.addEventListener('click', (e) => {
  const star = e.target.closest('.model-star');
  if (star) {
    e.preventDefault();
    e.stopPropagation();
    toggleFavorite(star.dataset.provider, star.dataset.id);
    return;
  }
  const row = e.target.closest('.model-option');
  if (!row) return;
  chooseModel(row.dataset.provider, row.dataset.id);
});

modelMenu.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeModelMenu({ focus: true });
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    // Search handles its own arrows above; options move from here.
    if (e.target === modelSearch) return;
    e.preventDefault();
    moveModelMenuFocus(e.key === 'ArrowDown' ? 1 : -1);
  }
});

document.addEventListener('pointerdown', (e) => {
  if (!modelMenu.hidden && !modelPicker.contains(e.target)) closeModelMenu();
});

// Set on every press inside the picker; read once by the focusout handler above.
let modelPickerPress = false;
modelPicker.addEventListener('pointerdown', () => {
  modelPickerPress = true;
});

modelPicker.addEventListener('focusout', () => {
  // relatedTarget is null for some native clicks, so check after focus settles.
  setTimeout(() => {
    /*
     * A press that started inside the picker keeps the menu open even when the
     * thing pressed cannot take focus. Without this, the "Free only" words were
     * dead: they are not focusable, so the press moved focus to <body>, this
     * handler saw focus leave and closed the menu before the label could toggle
     * its box — only the 13px checkbox itself worked.
     */
    if (modelPickerPress) {
      modelPickerPress = false;
      return;
    }
    if (!modelMenu.hidden && !modelPicker.contains(document.activeElement)) closeModelMenu();
  }, 0);
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !modelMenu.hidden) {
    e.preventDefault();
    closeModelMenu({ focus: true });
  }
});

/**
 * The workspace chip: the folder's own name in the row, the whole path on hover.
 * A full path never fits a 30px chip anyway, and the tooltip is one hover away.
 */
function paintWorkspaceChip(cwd) {
  const label = el('cwdLabel');
  const btn = el('pickFolder');
  const full = String(cwd || '');
  const name = full.split(/[\\/]+/).filter(Boolean).pop() || full;
  if (label) label.textContent = full ? name : '…';
  if (btn) btn.title = full || t('chooseWorkspace');
}

function renderActiveTab() {
  const view = activeView();
  if (!view) {
    transcript.innerHTML = '';
    transcript.appendChild(emptyState);
    emptyState.hidden = false;
    hideSkeleton();
    sessionTitle.value = '';
    el('sessionDot').hidden = true;
    closeModelMenu();
    renderModelPicker(null);
    setBusy(false);
    return;
  }

  sessionTitle.value = view.titleDraft ?? view.name ?? '';
  el('sessionDot').hidden = false;
  sessionTitle.placeholder = view.sessionId
    ? `Session ${String(view.sessionId).slice(0, 8)}`
    : t('untitled');
  paintWorkspaceChip(view.cwd);
  el('guestBadge').hidden = !view.guest;

  renderModelPicker(view);

  transcript.innerHTML = '';
  transcript.appendChild(emptyState);
  const messages = view.liveMessages && view.liveMessages.length
    ? mergeLiveTurn(view.messages || [], view.liveMessages)
    : view.messages || [];
  emptyState.hidden = messages.length > 0;
  hideSkeleton();
  const generation = ++renderGeneration;

  let currentAssistant = null;
  // The bubble the running turn owns. Recorded while the tail is drawn, because
  // that is the only range that can hold the running turn.
  const liveFrom = Number.isInteger(view.liveTurnStart) ? view.liveTurnStart : null;
  let liveBubble = null;
  // Drawing is per entry and it must stay that way: one entry the renderer cannot
  // handle used to end the repaint where it threw, so the chat showed a prefix of
  // itself — and the next repaint failed at the same entry and cut it again. The
  // messages were never lost (a restart proved it); only the drawing stopped.
  let drawn = 0;
  const gaps = [];
  const draw = (m, index) => {
    if (m.kind === 'user') {
      const userWrap = renderUserMessage(m.text, [...(m.images || []), ...fileChipsFor(m.filePaths)], { imagePaths: m.imagePaths, cwd: view.cwd, ts: m.ts, reaction: m.reaction });
      // Its place in the stored chat, so "My messages" can find the bubble again.
      userWrap.dataset.msgIndex = String(index);
      currentAssistant = null;
    } else if (m.kind === 'assistant') {
      const text = m.text || '';
      const tools = m.tools || [];
      // A tool-using turn is stored as several assistant messages (one per step).
      // Every one of them belongs to the same bubble: the transcript then shows
      // one "tools used N times" line for the whole turn with the answer below
      // it. Splitting per step made a single turn look like several separate
      // replies each time a chat was reopened, so the same work that read as
      // "used tools 6 times" while streaming came back as four groups of two.
      // The bubble ends only where the turn does — at the next user message.
      const reuse = Boolean(currentAssistant);
      // The label is this reply's own model, not the one picked now.
      const wrap = reuse ? currentAssistant : addMessage('assistant', m.ts, modelStamp(m.model, view.models));
      currentAssistant = wrap;
      if (m.thinking) {
        const th = wrap.querySelector('.thinking');
        const toggle = wrap.querySelector('.thinking-toggle');
        if (th && toggle) {
          th.textContent = m.thinking;
          pinThinkingScroll(th);
          toggle.hidden = false;
          // A repaint must not close what the reader opened. The box used to be
          // rebuilt collapsed every time, so during a turn it vanished for a
          // frame and came back — the flicker, twice per turn (2026-11-21).
          th.hidden = !thinkingOpen;
          toggle.textContent = thinkingOpen ? `\u25be ${t('thinkingHide')}` : `\u25b8 ${t('thinkingShow')}`;
        }
      }
      if (text) {
        // `currentBody` continues an unfinished block and starts a new one after
        // a seal. Using the first `.body` instead appended every block of a turn
        // into the top one — which is why a replayed chat showed one enormous
        // bubble that could not be folded.
        const body = currentBody(wrap);
        body.__fpText = body.__fpText ? `${body.__fpText}${text}` : text;
        MD.renderInto(body, body.__fpText, { copiedLabel: t('copied') });
        appendImagePreviews(body, text, view.cwd);
        linkFilePaths(body, view.cwd);
      }
      const tc = wrap.querySelector('.tools');
      for (const tool of tools) {
        const card = toolCard(tc, tool);
        // A tool that finished while this chat was off screen keeps its result on
        // the view, not yet in the stored history; drawing it as "running…" made a
        // finished tool look alive until the app was restarted.
        const stored = view.toolResults?.get(tool.id);
        if (stored) applyToolResult(card, stored, view.cwd);
        else if (!view.busy) {
          // The turn is over and nothing came back for this call: it was cut short
          // (the run failed, or the app closed while the tool was still going).
          card.querySelector('.tool-status').textContent = t('toolNoResult');
        }
      }
      // Under the bubble this step belongs to, so a turn drawn as four steps still
      // carries the one line that says what the whole turn cost.
      paintTokens(wrap, m.turn);
    } else if (m.kind === 'helper') {
      renderHelperReport(m);
      currentAssistant = null;
    } else if (m.kind === 'compaction') {
      renderCompactionMark(m);
      currentAssistant = null;
    } else if (m.kind === 'error') {
      // Replayed from history: keep the failure visible instead of a blank turn.
      // Only the last entry is the turn that just stopped — an older failure has
      // an answer under it that already went through, so offering Retry there
      // would re-run a request the reader has moved past.
      const resumable =
        Boolean(m.limit || m.upgrade) && messages[messages.length - 1] === m && !view.busy;
      appendErrorBanner(m.text, false, resumable ? { onRetry: () => retryTurn(view) } : {});
      currentAssistant = null;
    } else if (m.kind === 'tool') {
      const target = currentAssistant?.querySelector('.tools');
      if (!target) return;
      // A tool call ends the prose before it, exactly as it does live, so a
      // reopened chat shows the same folded narration it showed while running.
      if (currentAssistant) sealBody(currentAssistant);
      const card =
        target.querySelector(`[data-tool-id="${m.id}"]`) || toolCard(target, { id: m.id, name: m.name, args: {} });
      const stored = view.toolResults?.get(m.id);
      applyToolResult(
        card,
        stored || {
          text: m.text || t('noOutput'),
          isError: m.isError,
          durationMs: m.durationMs,
          diff: m.diff || null,
        },
        view.cwd
      );
    }
  };
  const total = messages.length;
  const drawRange = (from, to, list = messages) => {
    // Grouping walks forward and needs a clean start: a chunk that began on a tool
    // step would paint a second bubble header for the same turn.
    currentAssistant = null;
    const summaries = new Set();
    replayToolSummaries = summaries;
    for (let i = from; i < to; i += 1) {
      const m = list[i];
      try {
        draw(m, i);
        drawn += 1;
        if (liveFrom !== null && i >= liveFrom && m && m.kind === 'assistant' && currentAssistant) {
          liveBubble = currentAssistant;
        }
      } catch (err) {
        gaps.push({ index: i, kind: m && m.kind, detail: err instanceof Error ? err.message : String(err) });
        currentAssistant = null;
      }
    }
    replayToolSummaries = null;
    for (const tools of summaries) refreshToolsSummary(tools);
  };

  // A long conversation is a megabyte of markdown — code blocks, the highlighter,
  // the lot — and drawing all of it before the window can do anything is what made
  // opening a chat, and coming back to its tab, feel stuck for seconds. Draw the
  // end of the chat first, because that is the part the reader is looking at, and
  // fill the history in above it once the window is already answering.
  const tailFrom = total > RENDER_TAIL_MESSAGES * 2 ? alignChunk(messages, total - RENDER_TAIL_MESSAGES) : 0;
  replayingTranscript = true;
  try {
    drawRange(tailFrom, total);
  } finally {
    replayingTranscript = false;
  }

  setBusy(Boolean(view.busy));
  scrollToBottom(true);
  renderAttachments();
  renderQueue();
  syncProviderChrome(view);
  // The repaint dropped the bubble the running turn was writing into; point it
  // back at the last reply before any chip is painted.
  adoptLiveBubble(view, liveBubble, liveFrom !== null);
  /*
   * A turn that never finished reopens as a dead end otherwise.
   *
   * Closing the app mid-run takes the pause/continue button with it: it is only
   * drawn while a turn is running in this process. The stored history still says
   * where the work stopped — a finished turn always ends with an assistant entry
   * — so a conversation whose last entry is the user's own question is one
   * something interrupted, and this line is the single press that carries on from
   * it instead of the user typing "go on" themselves (2026-11-26).
   */
  const lastStored = view.messages?.[view.messages.length - 1];
  /*
   * A turn the app closed on is stored in one of three shapes: the user's own
   * words, an answer that stopped mid-sentence (`unfinished`), or an answer still
   * waiting for a tool result that never came (`toolUse`, again `unfinished`).
   * All three mean the work never finished, so all three get the line. A Stop the
   * reader pressed while looking at this window is not offered back — they
   * already know it ended.
   */
  const cutOff =
    lastStored && (lastStored.kind === 'user' || (lastStored.kind === 'assistant' && lastStored.unfinished));
  if (!view.busy && cutOff && !view.stopped) {
    appendErrorBanner(t('turnUnfinished'), false, { onRetry: () => retryTurn(view) });
  }

  // Older history is drawn in chunks as the reader scrolls up (maybeLoadOlder),
  // nearest to the tail first. Opening a long chat therefore costs only the tail:
  // the rest is fetched from main one chunk at a time, when it is needed.
  if (tailFrom <= 0) {
    olderHistory = null;
    if (gaps.length) reportTranscriptGaps(view, gaps, total, drawn);
    return;
  }

  // The transcript's scroll anchor follows the visible messages while older
  // chunks are prepended. Avoid fighting the browser with a forced synchronous
  // layout for every history chunk.
  releaseBottomHold();
  const loader = {
    generation,
    tabId: view.tabId,
    // Lowest stored index drawn so far; everything below it is still undrawn.
    loadedFrom: tailFrom,
    topAnchor: null,
    inflight: null,
    async loadOne() {
      // Another repaint (a new message, a tab switch) owns the transcript now.
      if (generation !== renderGeneration || loader.loadedFrom <= 0) return false;
      const end = loader.loadedFrom;
      // Main decides where the chunk starts (on a user message), so the renderer
      // draws exactly what it sent.
      const chunk = await fetchOlderChunk(view, end);
      if (generation !== renderGeneration || !chunk) return false;
      const wasAtBottom = pinnedToBottom;
      // Only a reader who stayed put needs the old height to hold their place.
      const heightBefore = wasAtBottom ? 0 : transcript.scrollHeight;
      const beforeNodes = new Set(transcript.childNodes);

      replayingTranscript = true;
      try {
        drawRange(chunk.from, end, view.messages);
      } finally {
        replayingTranscript = false;
      }

      const added = [...transcript.childNodes].filter((node) => !beforeNodes.has(node));
      const anchor = loader.topAnchor || emptyState.nextSibling;
      for (const node of added) transcript.insertBefore(node, anchor);
      if (added.length) loader.topAnchor = added[0];
      loader.loadedFrom = chunk.from;

      // A reader who stayed put keeps their place; one at the bottom stays there.
      if (!wasAtBottom) transcript.scrollTop += Math.max(0, transcript.scrollHeight - heightBefore);
      else scrollToBottom();

      if (chunk.from <= 0 && gaps.length) reportTranscriptGaps(view, gaps, total, drawn);
      return true;
    },
  };
  olderHistory = loader;
  // A short tail does not fill the window; pull in older chunks until it does.
  maybeLoadOlder();
}

/** How much of a conversation has to be on screen before the window is usable. */
const RENDER_TAIL_MESSAGES = 24;
/** Bumped by every repaint so a half-drawn history stops when a newer one starts. */
let renderGeneration = 0;
/** The chat on screen and the older part of it that is not drawn yet. */
let olderHistory = null;

/**
 * Fetch the chunk of the chat that ends just before `before` and store it at its
 * own positions. Null when it could not be had, or when the chat changed while it
 * was on its way (a compaction or undo moves every index).
 */
async function fetchOlderChunk(view, before) {
  const epoch = view.historyEpoch;
  let res = null;
  try {
    res = await api.sessionHistoryRange(view.tabId, before);
  } catch {
    return null;
  }
  if (!res || view.historyEpoch !== epoch || !Array.isArray(res.messages)) return null;
  if (!(res.from >= 0 && res.from < before)) return null;
  res.messages.forEach((m, k) => {
    view.messages[res.from + k] = m;
  });
  return { from: res.from };
}

/**
 * One older chunk at a time. A second request waits for the first and shares its
 * result, so a fast scroll cannot draw the same stretch twice.
 */
function loadOlderChunk(h) {
  if (!h.inflight) h.inflight = h.loadOne().finally(() => { h.inflight = null; });
  return h.inflight;
}

/**
 * Draw older chunks while the reader is within one screen of the top. Each chunk
 * moves the view down by its own height, so the text being read stays put and
 * the next scroll-up finds more history already there.
 */
async function maybeLoadOlder() {
  const h = olderHistory;
  if (!h || h.generation !== renderGeneration) return;
  while (h.generation === renderGeneration && h.loadedFrom > 0 && transcript.scrollTop <= transcript.clientHeight) {
    if (!(await loadOlderChunk(h))) break;
  }
}

/** Draw older chunks until the stored message at `index` is on screen. */
async function loadOlderUntil(index) {
  const h = olderHistory;
  while (h && h.generation === renderGeneration && h.loadedFrom > 0 && h.loadedFrom > index) {
    if (!(await loadOlderChunk(h))) break;
  }
}

/** Draw the whole chat. Used when a search has to see every message. */
async function loadAllOlder() {
  const h = olderHistory;
  while (h && h.generation === renderGeneration && h.loadedFrom > 0) {
    if (!(await loadOlderChunk(h))) break;
  }
}

/**
 * User messages above the drawn part of the chat, in order, as stored. Main holds
 * the whole chat, so the list comes from there; only the part above what is drawn
 * is returned.
 */
async function undrawnUserEntries() {
  const h = olderHistory;
  if (!h || h.generation !== renderGeneration || h.loadedFrom <= 0) return [];
  const all = await api.sessionUserIndex(h.tabId);
  if (h.generation !== renderGeneration || !Array.isArray(all)) return [];
  return all.filter((e) => e && e.index < h.loadedFrom);
}

transcript.addEventListener('scroll', maybeLoadOlder, { passive: true });
let replayToolSummaries = null;
let lastComposerInputAt = -Infinity;

/**
 * Move a chunk edge back to a user message, so a chunk never starts mid-turn.
 * Tool steps are stored as separate assistant messages and are grouped into the
 * bubble above them; starting a chunk on one would show a stray second header.
 */
function alignChunk(messages, index) {
  let at = Math.max(0, Math.min(index, messages.length));
  while (at > 0 && at < messages.length && messages[at] && messages[at].kind !== 'user') at -= 1;
  return at;
}

/**
 * Say that a repaint could not draw everything, and keep a line on disk.
 *
 * The console alone is not enough: the failure is invisible after the fact — the
 * chat is short, the session file is complete, and the app looks fine once it has
 * been restarted. One report per repaint, capped, so a broken entry cannot fill
 * the log.
 */
let transcriptGapReports = 0;
function reportTranscriptGaps(view, gaps, total, drawn) {
  if (transcriptGapReports > 40) return;
  transcriptGapReports += 1;
  const summary = gaps
    .slice(0, 5)
    .map((g) => `#${g.index} ${g.kind}: ${g.detail}`)
    .join(' | ');
  console.error(`[transcript] drew ${drawn}/${total} — ${summary}`);
  try {
    api.uiLog?.(
      `transcript gap tab=${view?.tabId || '?'} drew=${drawn}/${total} gaps=${gaps.length} :: ${summary}`,
    );
  } catch {}
}

/* ------------------------- provider chrome ------------------------- */

let coarenaStatus = null;
let coarenaStatusAt = 0;
let coarenaStatusPromise = null;

/**
 * One window, two providers: the meter and the ad slot follow the active
 * model. FreePi shows usage and ads; Coarena shows its own published limits.
 */
function syncProviderChrome(view) {
  const chrome = FPProvider.providerChrome(view?.model);
  const freePiUsage = el('freePiUsage');
  const providerUsage = el('providerUsage');
  if (freePiUsage) freePiUsage.hidden = chrome.meter !== null;
  if (providerUsage) providerUsage.hidden = chrome.meter === null;
  // The pill follows the same split: FreePi's credit bar, or whichever provider
  // is paying and what it says about its own allowance.
  const stripFree = el('statusFree');
  const stripProvider = el('statusProvider');
  if (stripFree) stripFree.hidden = chrome.meter !== null;
  if (stripProvider) stripProvider.hidden = chrome.meter === null;
  if (!chrome.showAds) adSlot.hidden = true;
  paintProviderMeter(view);
  // The key can arrive while this tab is already open, so the meter fetches its
  // own status instead of relying on Settings having been opened.
  if (chrome.meter === 'coarena') ensureCoarenaStatus().catch(() => {});
}

/** Throttled status read: syncProviderChrome runs on every tab paint. */
async function ensureCoarenaStatus(force = false) {
  if (coarenaStatusPromise) return coarenaStatusPromise;
  if (!force && Date.now() - coarenaStatusAt < 30_000) return coarenaStatus;
  coarenaStatusPromise = refreshCoarenaStatus().finally(() => {
    coarenaStatusPromise = null;
  });
  return coarenaStatusPromise;
}

function paintProviderMeter(view) {
  const chrome = FPProvider.providerChrome(view?.model);
  const name = el('providerName');
  const label = el('providerMeterLabel');
  const text = el('providerMeterText');
  const barWrap = el('providerBarWrap');
  const resetsRow = el('providerResetsRow');
  // Mirrors of the two lines, in the topbar pill. Written here rather than from a
  // second pass so the pill and the popover can never disagree.
  const pillName = el('statusProviderName');
  const pillMeter = el('statusProviderMeter');
  const mirror = () => {
    if (pillName) {
      /*
       * The tab names the company that is answering, not the model id: the pill
       * is narrow, and the brand is what tells you at a glance whether this turn
       * is spending money (Claude, Gemini, DeepSeek) or riding a free lane. The
       * model name stays one hover away in the tooltip and full-size in the
       * popover, which is where you look when you need the exact one.
       */
      const company = FPProvider.providerLabel(view?.model?.provider) || name.textContent;
      const modelName = view?.model?.name || '';
      pillName.textContent = company;
      pillName.title = modelName ? `${company} · ${modelName}` : company;
    }
    if (pillMeter) {
      pillMeter.textContent = text.textContent;
      pillMeter.title = text.textContent || '';
      // Parked here for the popover mirror only; the pill does not show it.
      pillMeter.hidden = true;
    }
  };
  if (!name || !text || !label) return;
  if (chrome.meter === null) return;

  // The budget bar and resets row belong to Coarena; hide them for every other
  // provider so switching models never leaves a stale bar behind.
  if (barWrap) barWrap.hidden = true;
  if (resetsRow) resetsRow.hidden = true;

  name.textContent = FPProvider.providerLabel(view?.model?.provider);
  if (chrome.meter === 'coarena') {
    label.textContent = t('coarenaLimits');
    text.textContent = coarenaStatus?.info ? FPProvider.coarenaMeterText(coarenaStatus.info) : '—';
    // When the key reports a daily USD allowance, show it as a bar so the user
    // can see how close to the cap they are, not just a raw limits line.
    const budget = FPProvider.coarenaBudget(coarenaStatus?.info);
    if (budget && barWrap) {
      barWrap.hidden = false;
      const fill = el('providerBarFill');
      fill.style.width = `${budget.pct}%`;
      fill.className =
        'usage-bar-fill' + (budget.pct >= 90 ? ' danger' : budget.pct >= 70 ? ' warn' : '');
      el('providerPct').textContent = t('pctUsed', { n: budget.pct });
      el('providerUsed').textContent = `$${budget.used.toFixed(2)} / $${budget.limit.toFixed(2)}`;
      if (budget.resetsAt && resetsRow) {
        const when = new Date(budget.resetsAt);
        resetsRow.hidden = false;
        el('providerResets').textContent = formatShortDateTime(when);
        el('providerResets').title = when.toLocaleString();
      }
    }
  } else if (chrome.meter === 'nvidia') {
    // NVIDIA publishes no usage endpoint; show the free-tier shape instead.
    label.textContent = t('nvidiaFreeTier');
    text.textContent = t('nvidiaLimits');
  } else if (chrome.meter === 'tokenharbor') {
    // Token Harbor shows its allowance as a percentage in its own dashboard.
    label.textContent = t('tokenharborFreeTier');
    text.textContent = `${t('tokenharborLimits')} · ${view?.model?.name || '—'}`;
  } else if (chrome.meter === 'tokenrouter') {
    // TokenRouter lists no allowance either; the free routes are the story.
    label.textContent = t('tokenrouterFreeTier');
    text.textContent = `${t('tokenrouterLimits')} · ${view?.model?.name || '—'}`;
  } else if (chrome.meter === 'llm7') {
    // The balance lives in LLM7.io's dashboard; the free turbo lane is the part
    // worth naming here, since a zero balance still leaves it usable.
    label.textContent = t('llm7FreeTier');
    text.textContent = `${t('llm7Limits')} · ${view?.model?.name || '—'}`;
  } else if (chrome.meter === 'deepseek') {
    // The balance is only in DeepSeek's own dashboard, and this is a paid route:
    // name the price rather than inventing a meter the API does not provide.
    // The figures come from the model's own cost table, and are shown in the
    // language's currency (฿ in Thai, $ in English).
    label.textContent = t('deepseekMeterLabel');
    // `view.model` is only the id/name pi selected; the price table lives on the
    // entry in `view.models`.
    const entry = (view?.models || []).find(
      (m) => m && m.id === view?.model?.id && m.provider === view?.model?.provider
    );
    const cost = entry?.cost || view?.model?.cost;
    const inUsd = Number(cost?.input);
    const outUsd = Number(cost?.output);
    const price =
      Number.isFinite(inUsd) && Number.isFinite(outUsd)
        ? t('deepseekPrice', { in: moneyText(inUsd), out: moneyText(outUsd) })
        : t('deepseekLimits');
    text.textContent = `${price} · ${view?.model?.name || '—'}`;
  } else if (
    chrome.meter === 'anthropic' ||
    chrome.meter === 'google' ||
    chrome.meter === 'grok' ||
    chrome.meter === 'openai'
  ) {
    // Both are first-party routes: the balance lives in the vendor's own
    // console, so the useful thing here is what this model charges.
    const paid = chrome.meter;
    const entry = (view?.models || []).find(
      (m) => m && m.id === view?.model?.id && m.provider === view?.model?.provider
    );
    // Gemini's Flash rows carry a free daily allowance. The label says so and
    // the price stays beside it: that number is what one more request costs once
    // the allowance is spent.
    const onFreeTier = paid === 'google' && Boolean(entry?.freeTier ?? view?.model?.freeTier);
    label.textContent = onFreeTier ? t('googleFreeTier') : t(`${paid}MeterLabel`);
    const cost = entry?.cost || view?.model?.cost;
    const inUsd = Number(cost?.input);
    const outUsd = Number(cost?.output);
    const price =
      Number.isFinite(inUsd) && Number.isFinite(outUsd)
        ? t(`${paid}Price`, { in: moneyText(inUsd), out: moneyText(outUsd) })
        : t(`${paid}Limits`);
    text.textContent = `${price} · ${view?.model?.name || '—'}`;
  } else {
    label.textContent = t('model');
    text.textContent = view?.model?.name || '—';
  }
  mirror();
}

/** Settings copy for the key: never the key itself, only what it is worth. */
function paintCoarenaSettings() {
  const node = el('coarenaStatus');
  const remove = el('coarenaRemove');
  if (!node) return;

  const s = coarenaStatus;
  let text = t('coarenaNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('coarenaConfigured')} · ${how}`;
    if (s.hint) text += ` · …${s.hint}`;
    if (s.info?.label) text += ` · ${s.info.label}`;
    if (s.infoError) text += ` · ${s.infoError}`;
  } else if (s?.configured) {
    text = t('coarenaUnreadable');
  }
  text = appendCatalogInfo(text, 'coarena');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}

async function refreshCoarenaStatus() {
  coarenaStatusAt = Date.now();
  try {
    coarenaStatus = await api.coarenaStatus();
  } catch {
    coarenaStatus = null;
  }
  paintCoarenaSettings();
  paintProviderMeter(activeView());
  return coarenaStatus;
}

/* Zro keeps no remote metadata: its status is the store's own state. */
let zroStatus = null;

function paintZroSettings() {
  const node = el('zroStatus');
  const remove = el('zroRemove');
  if (!node) return;

  const s = zroStatus;
  let text = t('zroNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('zroConfigured')} · ${how}`;
    if (s.hint) text += ` · …${s.hint}`;
  } else if (s?.configured) {
    text = t('zroUnreadable');
  }
  text = appendCatalogInfo(text, 'zro');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}

async function refreshZroStatus() {
  try {
    zroStatus = await api.zroStatus();
  } catch {
    zroStatus = null;
  }
  paintZroSettings();
  return zroStatus;
}

/* NVIDIA also has no per-key usage endpoint: same store-state status. */
let nvidiaStatus = null;

function paintNvidiaSettings() {
  const node = el('nvidiaStatus');
  const remove = el('nvidiaRemove');
  if (!node) return;

  const s = nvidiaStatus;
  let text = t('nvidiaNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('nvidiaConfigured')} · ${how}`;
    if (s.hint) text += ` · …${s.hint}`;
  } else if (s?.configured) {
    text = t('nvidiaUnreadable');
  }
  text = appendCatalogInfo(text, 'nvidia');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}

async function refreshNvidiaStatus() {
  try {
    nvidiaStatus = await api.nvidiaStatus();
  } catch {
    nvidiaStatus = null;
  }
  paintNvidiaSettings();
  return nvidiaStatus;
}

/* Token Harbor has no usage endpoint either: same store-state status. */
let tokenharborStatus = null;

function paintTokenharborSettings() {
  const node = el('tokenharborStatus');
  const remove = el('tokenharborRemove');
  if (!node) return;

  const s = tokenharborStatus;
  let text = t('tokenharborNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('tokenharborConfigured')} · ${how}`;
    if (s.hint) text += ` · …${s.hint}`;
  } else if (s?.configured) {
    text = t('tokenharborUnreadable');
  }
  text = appendCatalogInfo(text, 'tokenharbor');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}

async function refreshTokenharborStatus() {
  try {
    tokenharborStatus = await api.tokenharborStatus();
  } catch {
    tokenharborStatus = null;
  }
  paintTokenharborSettings();
  return tokenharborStatus;
}

/* Last catalog refresh result, keyed by provider. Used to show model counts
   and per-provider errors on the Settings tiles and detail cards. Populated by
   api.modelsRefresh() when Settings opens and by each provider's refresh button. */
let lastCatalogData = { counts: {}, errors: [], hidden: {}, at: 0 };

/* TokenRouter has no usage endpoint either: same store-state status. */
let tokenrouterStatus = null;

function paintTokenrouterSettings() {
  const node = el('tokenrouterStatus');
  const remove = el('tokenrouterRemove');
  if (!node) return;

  const s = tokenrouterStatus;
  let text = t('tokenrouterNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('tokenrouterConfigured')} · ${how}`;
    if (s.hint) text += ` · …${s.hint}`;
  } else if (s?.configured) {
    text = t('tokenrouterUnreadable');
  }
  text = appendCatalogInfo(text, 'tokenrouter');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}

async function refreshTokenrouterStatus() {
  try {
    tokenrouterStatus = await api.tokenrouterStatus();
  } catch {
    tokenrouterStatus = null;
  }
  paintTokenrouterSettings();
  return tokenrouterStatus;
}

/* LLM7.io shows balance only in its own dashboard, so the status is the key
   store's own state, exactly like Token Harbor's. */
let llm7Status = null;
let deepseekStatus = null;
let anthropicStatus = null;
let googleStatus = null;
let zaiStatus = null;
let openrouterStatus = null;
let kiloStatus = null;
let cloudflareStatus = null;
let mistralStatus = null;
let grokStatus = null;
let pollinationsStatus = null;
let openaiStatus = null;
/** The local vision model (llama.cpp) and where a picture goes when it is looked at. */
let llamacppStatus = null;
let visionMode = 'model';

function paintLlm7Settings() {
  const node = el('llm7Status');
  const remove = el('llm7Remove');
  if (!node) return;

  const s = llm7Status;
  let text = t('llm7NotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('llm7Configured')} · ${how}`;
    if (s.hint) text += ` · ...${s.hint}`;
  } else if (s?.configured) {
    text = t('llm7Unreadable');
  }
  text = appendCatalogInfo(text, 'llm7');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}

async function refreshLlm7Status() {
  try {
    llm7Status = await api.llm7Status();
  } catch {
    llm7Status = null;
  }
  paintLlm7Settings();
  return llm7Status;
}

/** Settings copy for the DeepSeek key: the shape, never the key. */
function paintDeepSeekSettings() {
  const node = el('deepseekStatus');
  const remove = el('deepseekRemove');
  if (!node) return;

  const s = deepseekStatus;
  let text = t('deepseekNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('deepseekConfigured')} · ${how}`;
    if (s.hint) text += ` · ...${s.hint}`;
  } else if (s?.configured) {
    text = t('deepseekUnreadable');
  }
  text = appendCatalogInfo(text, 'deepseek');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}

async function refreshDeepSeekStatus() {
  try {
    deepseekStatus = await api.deepseekStatus();
  } catch {
    deepseekStatus = null;
  }
  paintDeepSeekSettings();
  return deepseekStatus;
}

/** Settings copy for the ChatGPT key: the shape, never the key. */
function paintOpenaiSettings() {
  const node = el('openaiStatus');
  const remove = el('openaiRemove');
  if (!node) return;

  const s = openaiStatus;
  let text = t('openaiNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('openaiConfigured')} · ${how}`;
    if (s.hint) text += ` · ...${s.hint}`;
  } else if (s?.configured) {
    text = t('openaiUnreadable');
  }
  text = appendCatalogInfo(text, 'openai');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}

async function refreshOpenaiStatus() {
  try {
    openaiStatus = await api.openaiStatus();
  } catch {
    openaiStatus = null;
  }
  paintOpenaiSettings();
  return openaiStatus;
}

/** Settings copy for the Claude key: the shape, never the key. */
function paintAnthropicSettings() {
  const node = el('anthropicStatus');
  const remove = el('anthropicRemove');
  if (!node) return;

  const s = anthropicStatus;
  let text = t('anthropicNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('anthropicConfigured')} · ${how}`;
    if (s.hint) text += ` · ...${s.hint}`;
  } else if (s?.configured) {
    text = t('anthropicUnreadable');
  }
  text = appendCatalogInfo(text, 'anthropic');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}

async function refreshAnthropicStatus() {
  try {
    anthropicStatus = await api.anthropicStatus();
  } catch {
    anthropicStatus = null;
  }
  paintAnthropicSettings();
  return anthropicStatus;
}

/** Settings copy for the Gemini key: the shape, never the key. */
function paintGoogleSettings() {
  const node = el('googleStatus');
  const remove = el('googleRemove');
  if (!node) return;

  const s = googleStatus;
  let text = t('googleNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('googleConfigured')} · ${how}`;
    if (s.hint) text += ` · ...${s.hint}`;
  } else if (s?.configured) {
    text = t('googleUnreadable');
  }
  text = appendCatalogInfo(text, 'google');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}


/* ------------------------- z.ai / OpenRouter / Cloudflare ---------------- */

function paintZaiSettings() {
  const node = el('zaiStatus');
  const remove = el('zaiRemove');
  if (!node) return;

  const s = zaiStatus;
  let text = t('zaiNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('zaiConfigured')} · ${how}`;
    if (s.hint) text += ` · ...${s.hint}`;
  } else if (s?.configured) {
    text = t('zaiUnreadable');
  }
  text = appendCatalogInfo(text, 'zai');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}

function paintOpenRouterSettings() {
  const node = el('openrouterStatus');
  const remove = el('openrouterRemove');
  if (!node) return;

  const s = openrouterStatus;
  let text = t('openrouterNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('openrouterConfigured')} · ${how}`;
    if (s.hint) text += ` · ...${s.hint}`;
  } else if (s?.configured) {
    text = t('openrouterUnreadable');
  }
  text = appendCatalogInfo(text, 'openrouter');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}

function paintKiloSettings() {
  const node = el('kiloStatus');
  const remove = el('kiloRemove');
  if (!node) return;

  const s = kiloStatus;
  let text = t('kiloNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('kiloConfigured')} · ${how}`;
    if (s.hint) text += ` · ...${s.hint}`;
  } else if (s?.configured) {
    text = t('kiloUnreadable');
  }
  text = appendCatalogInfo(text, 'kilo');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}

function paintCloudflareSettings() {
  const node = el('cloudflareStatus');
  const remove = el('cloudflareRemove');
  if (!node) return;

  const s = cloudflareStatus;
  let text = t('cloudflareNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('cloudflareConfigured')} · ${how}`;
    if (s.accountHint) text += ` · account ...${s.accountHint}`;
    if (s.hint) text += ` · ...${s.hint}`;
  } else if (s?.tokenConfigured !== false && s?.configured === false && (s?.accountConfigured || s?.hint)) {
    // One half saved, the other missing: say which, instead of "no credential".
    text = t('cloudflareAccountMissing');
  } else if (s?.configured) {
    text = t('cloudflareUnreadable');
  }
  text = appendCatalogInfo(text, 'cloudflare');

  node.textContent = text;
  node.classList.toggle(
    'warn',
    Boolean((s?.configured && !s.readable) || (s?.configured === false && s?.accountConfigured && !s?.accountReadable))
  );
  if (remove) remove.disabled = !s?.configured && !s?.accountConfigured;
  paintProviderGrid();
}

function paintMistralSettings() {
  const node = el('mistralStatus');
  const remove = el('mistralRemove');
  if (!node) return;

  const s = mistralStatus;
  let text = t('mistralNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('mistralConfigured')} · ${how}`;
    if (s.hint) text += ` · ...${s.hint}`;
  } else if (s?.configured) {
    text = t('mistralUnreadable');
  }
  text = appendCatalogInfo(text, 'mistral');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}


function paintGrokSettings() {
  const node = el('grokStatus');
  const remove = el('grokRemove');
  if (!node) return;

  const s = grokStatus;
  let text = t('grokNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('grokConfigured')} · ${how}`;
    if (s.hint) text += ` · ...${s.hint}`;
  } else if (s?.configured) {
    text = t('grokUnreadable');
  }
  text = appendCatalogInfo(text, 'grok');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}

function paintPollinationsSettings() {
  const node = el('pollinationsStatus');
  const remove = el('pollinationsRemove');
  if (!node) return;

  const s = pollinationsStatus;
  let text = t('pollinationsNotConfigured');
  if (s?.configured && s.readable) {
    const how = s.encrypted ? t('coarenaEncrypted') : t('coarenaPlaintext');
    text = `${t('pollinationsConfigured')} · ${how}`;
    if (s.hint) text += ` · ...${s.hint}`;
  } else if (s?.configured) {
    text = t('pollinationsUnreadable');
  }
  text = appendCatalogInfo(text, 'pollinations');

  node.textContent = text;
  node.classList.toggle('warn', Boolean(s?.configured && !s.readable));
  if (remove) remove.disabled = !s?.configured;
  paintProviderGrid();
}

/**
 * The local vision model's own card: the only provider that installs files
 * instead of holding a key, so it says what it is doing — not installed,
 * downloading with a percentage, ready, or running on a port.
 */
function paintLlamaCppSettings() {
  const node = el('llamacppStatus');
  if (!node) return;

  const s = llamacppStatus;
  const phase = s?.phase || 'idle';
  const busy = phase === 'downloading' || phase === 'starting';

  const on = s?.enabled !== false;
  let text = t('llamacppNotInstalled');
  if (phase === 'downloading' && s?.progress) {
    const { label, done, total } = s.progress;
    const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
    text = t('llamacppDownloading', { what: label || '', pct });
  } else if (phase === 'starting') {
    text = t('llamacppStarting');
  } else if (s?.running) {
    text = t('llamacppRunning', { port: s.port || '' });
  } else if (phase === 'error' && s?.error) {
    text = t('llamacppFailed', { error: s.error });
  } else if (s?.installed && on) {
    text = t('llamacppReady');
  } else if (s?.installed) {
    text = t('llamacppOff');
  }

  node.textContent = text;
  node.classList.toggle('warn', phase === 'error');

  const install = el('llamacppInstall');
  if (install) {
    install.hidden = Boolean(s?.installed) || busy;
    install.disabled = busy;
  }
  const cancel = el('llamacppCancel');
  if (cancel) cancel.hidden = phase !== 'downloading';
  // Removing is the only way to get the disk back, so it is offered whenever
  // there are files here — and never while a download is running.
  const remove = el('llamacppRemove');
  if (remove) remove.hidden = !s?.installed || busy;
  const toggle = el('llamacppEnabled');
  if (toggle) {
    // A model that is not installed has nothing to switch on yet.
    toggle.checked = on;
    toggle.disabled = !s?.installed || busy;
  }
  paintProviderGrid();
}

/*
 * The picture control: where a picture goes when the agent looks at one.
 *
 * `model` puts it in the conversation (costs tokens, leaves the machine),
 * `local` has the local model describe it (free, nothing leaves), `off` refuses
 * to look at all. It sits beside the thinking control because both answer the
 * same question — what will this turn cost me.
 */
const VISION_MODES = ['model', 'local', 'off'];

function visionModeLabel(mode) {
  if (mode === 'local') return t('visionLocal');
  if (mode === 'off') return t('visionOff');
  return t('visionModel');
}

function paintVisionControl() {
  const btn = el('visionBtn');
  const menu = el('visionMenu');
  if (!btn || !menu) return;

  const valueEl = el('visionValue');
  if (valueEl) valueEl.textContent = visionModeLabel(visionMode);

  const installed = Boolean(llamacppStatus?.installed);
  const on = llamacppStatus?.enabled !== false;
  const key = `${lang}|${installed}|${on}`;
  if (menu.dataset.key !== key) {
    menu.dataset.key = key;
    menu.replaceChildren(
      ...VISION_MODES.map((mode) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'vision-item';
        row.dataset.mode = mode;
        row.setAttribute('role', 'menuitemradio');

        const name = document.createElement('span');
        name.className = 'vision-item-name';
        name.textContent = visionModeLabel(mode);

        const hint = document.createElement('span');
        hint.className = 'vision-item-hint';
        if (mode === 'local' && !installed) hint.textContent = t('visionHintLocalMissing');
        else if (mode === 'local' && !on) hint.textContent = t('visionHintLocalOff');
        else if (mode === 'model') hint.textContent = t('visionHintModel');
        else if (mode === 'local') hint.textContent = t('visionHintLocal');
        else hint.textContent = t('visionHintOff');

        row.append(name, hint);
        // A model that is not installed cannot be chosen yet: say so, do not
        // offer a route that fails on the first picture.
        row.disabled = mode === 'local' && (!installed || !on);
        row.addEventListener('click', async () => {
          setVisionMenu(false);
          if (mode === visionMode) return;
          const res = await api.visionSet(mode);
          visionMode = res?.mode || visionMode;
          paintVisionControl();
        });
        return row;
      })
    );
  }

  for (const row of menu.querySelectorAll('.vision-item')) {
    row.setAttribute('aria-checked', String(row.dataset.mode === visionMode));
  }
}

function setVisionMenu(open) {
  const menu = el('visionMenu');
  const btn = el('visionBtn');
  if (!menu || !btn) return;
  menu.hidden = !open;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

el('visionBtn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setVisionMenu(el('visionMenu')?.hidden !== false);
});

// Hover opens it, like the thinking control beside it; the click above stays for
// keyboard and touch.
let visionHideTimer = 0;
document.querySelector('.vision-slot')?.addEventListener('pointerenter', () => {
  clearTimeout(visionHideTimer);
  setVisionMenu(true);
});
document.querySelector('.vision-slot')?.addEventListener('pointerleave', () => {
  clearTimeout(visionHideTimer);
  visionHideTimer = setTimeout(() => {
    const slot = document.querySelector('.vision-slot');
    if (!slot || !slot.contains(document.activeElement)) setVisionMenu(false);
  }, 220);
});

document.addEventListener('click', (e) => {
  const menu = el('visionMenu');
  if (!menu || menu.hidden) return;
  if (!e.target.closest('.vision-slot')) setVisionMenu(false);
});

document.addEventListener('keydown', (e) => {
  const menu = el('visionMenu');
  if (e.key !== 'Escape' || !menu || menu.hidden) return;
  setVisionMenu(false);
  el('visionBtn')?.focus();
});

/* ---------------- the local model: install, start, stop --------------- */

async function llamaCppCall(fn) {
  const res = await fn();
  llamacppStatus = res?.status || llamacppStatus;
  paintLlamaCppSettings();
  paintVisionControl();
  if (res && res.ok === false && res.error) showNotice(res.error);
}

el('llamacppInstall')?.addEventListener('click', () => llamaCppCall(() => api.llamacppSetup()));
el('llamacppCancel')?.addEventListener('click', () => llamaCppCall(() => api.llamacppCancel()));
el('llamacppRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'llamacppRemove',
    title: t('llamacppRemoveTitle'),
    sub: t('llamacppRemoveSub'),
    target: llamacppStatus?.model || '',
    action: t('llamacppRemoveAction'),
  });
});
el('llamacppEnabled')?.addEventListener('change', () =>
  llamaCppCall(() => api.llamacppSetEnabled(el('llamacppEnabled').checked))
);

/** The switch shows what prefs.json holds; nothing there means on. */
function paintAutoCompact() {
  const box = el('autoCompact');
  if (box) box.checked = autoCompactOn;
}

el('chatFolders')?.addEventListener('change', () => {
  const on = Boolean(el('chatFolders').checked);
  api.setPrefs({ chatFolders: on, workspace: activeView()?.cwd }).catch(() => {});
});

el('autoCompact')?.addEventListener('change', () => {
  autoCompactOn = Boolean(el('autoCompact').checked);
  api.setPrefs({ compaction: { enabled: autoCompactOn } }).catch(() => {});
});

/** Providers the ask_model tool can be pointed at. Names are brand names, not translated. */
const ASK_MODEL_PROVIDERS = [
  ['grok', 'Grok'],
  ['google', 'Gemini'],
  ['mistral', 'Mistral'],
  ['openrouter', 'OpenRouter'],
  ['deepseek', 'DeepSeek'],
  ['zai', 'Z.ai'],
  ['kilo', 'Kilo'],
  ['coarena', 'Coarena'],
  ['zro', 'ZRO'],
  ['tokenharbor', 'Token Harbor'],
  ['tokenrouter', 'TokenRouter'],
  ['llm7', 'LLM7'],
  ['nvidia', 'NVIDIA'],
  ['openai', 'OpenAI'],
];
/** The ticked providers from prefs.json; `null` means nothing saved, so every provider. */
let askModelChosen = null;

/** The provider's own mark: many people know the logo before the name. */
function providerLogoImg(id) {
  const img = document.createElement('img');
  img.className = 'provider-mini';
  img.alt = '';
  img.src = FPProvider.providerLogoPath(id);
  return img;
}

/** Draws one tick box per provider. A box does nothing unless that provider has a key. */
function paintAskModel() {
  const box = el('askModelList');
  if (!box) return;
  box.textContent = '';
  // A-Z by the name on screen, so a provider added later needs no special place.
  for (const [id, label] of [...ASK_MODEL_PROVIDERS].sort((x, y) => x[1].localeCompare(y[1], 'en'))) {
    const row = document.createElement('label');
    row.className = 'slide-switch';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.provider = id;
    input.checked = askModelChosen === null || askModelChosen.includes(id);
    const text = document.createElement('span');
    text.textContent = label;
    row.append(input, providerLogoImg(id), text);
    box.append(row);
  }
}

el('askModelList')?.addEventListener('change', () => {
  const picked = [...document.querySelectorAll('#askModelList input[data-provider]')]
    .filter((input) => input.checked)
    .map((input) => input.dataset.provider);
  askModelChosen = picked;
  api.setPrefs({ askModelProviders: picked }).catch(() => {});
});

// Download progress comes from main while setup runs; repaint both the card and
// the picture control (installed flips the "this machine" choice on).
api.onLlamaCppProgress?.((status) => {
  if (!status) return;
  llamacppStatus = status;
  paintLlamaCppSettings();
  paintVisionControl();
});

// The picture control is on screen before Settings is ever opened, so its state
// is read once at boot rather than waiting for the settings payload.
(async () => {
  try {
    visionMode = (await api.visionGet()) || visionMode;
    llamacppStatus = (await api.llamacppStatus()) || llamacppStatus;
  } catch {}
  paintVisionControl();
})();

/* --------------------------------- ntfy --------------------------------- */

/*
 * The ntfy panel.
 *
 * ntfy is a pub/sub notification service: a "room" is a topic you publish to and
 * listen on, and the phone app subscribes to the same name. Main holds the
 * credential and the live subscription; this draws what it reports, so there is
 * one place that knows whether a stream is up.
 *
 * Four groups, in the order they are used: account, rooms, what arrives, what
 * you send. Everything works signed out — an anonymous account still has a daily
 * message allowance — so the account group is a way to raise a limit and keep a
 * name, not a gate.
 */
let ntfyState = null;

function placeNtfyPanel() {
  const panel = el('ntfyPanel');
  const chip = el('ntfyChip');
  if (!panel || !chip || panel.hidden) return;
  const r = chip.getBoundingClientRect();
  const w = panel.offsetWidth || 336;
  const h = panel.offsetHeight || 0;
  const margin = 10;
  const left = Math.max(margin, Math.min(r.right + margin, window.innerWidth - w - margin));
  const top = Math.max(margin, Math.min(r.top, window.innerHeight - h - margin));
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
}

function ntfyPanelOpen(open) {
  const panel = el('ntfyPanel');
  if (!panel) return;
  el('ntfyChip').setAttribute('aria-expanded', open ? 'true' : 'false');
  panel.hidden = !open;
  if (open) {
    paintNtfy();
    placeNtfyPanel();
  }
}

/** One line under the account fields: what the server says this caller may do. */
function ntfyAccountText(state) {
  const account = state.account || null;
  const who = state.signedIn ? state.username || t('ntfySignedIn') : t('ntfyAnon');
  const left = account?.stats?.messages_remaining;
  const total = account?.limits?.messages;
  if (Number.isFinite(left) && Number.isFinite(total)) {
    return `${who} · ${t('ntfyQuota').replace('{left}', String(left)).replace('{total}', String(total))}`;
  }
  if (account?.error) return `${who} · ${account.error}`;
  return who;
}

function paintNtfy() {
  if (!ntfyState) return;
  const state = ntfyState;
  const chip = el('ntfyChip');
  const panel = el('ntfyPanel');
  const on = state.enabled === true;
  const live = on && Boolean(state.status?.connected);
  const failed = on && Boolean(state.status?.error);
  chip.dataset.state = failed ? 'error' : live ? 'live' : 'off';
  panel.dataset.state = on ? chip.dataset.state : 'off';
  el('ntfyState').textContent = !on
    ? t('ntfyStateOff')
    : failed
      ? t('ntfyStateError')
      : live
        ? t('ntfyStateLive')
        : t('ntfyStateOff');
  // Nothing below can work with the session's room off, so the rest of the
  // panel says so rather than looking broken.
  panel.classList.toggle('is-off', !on);
  chip.title = `${t('ntfyTitle')} — ${el('ntfyState').textContent}`;

  /** One เปิด/ปิด slide: the chosen half is the pressed one. */
  const paintPower = (id, value, guarded = true) => {
    const slide = el(id);
    if (!slide) return;
    for (const option of slide.querySelectorAll('.ntfy-slide-opt')) {
      option.setAttribute('aria-pressed', String((option.dataset.on === '1') === Boolean(value)));
    }
    if (guarded) slide.classList.toggle('disabled', !on);
  };
  paintPower('ntfyPower', on, false);

  // Telling the phone when a turn ends: the switch, and when it fires.
  const notifyOn = state.notify?.onSettle === true;
  paintPower('ntfyNotify', notifyOn);
  const notifyWhen = el('ntfyNotifyWhen');
  if (notifyWhen) {
    const mode = ['always', 'away'].includes(state.notify?.mode) ? state.notify.mode : 'always';
    for (const option of notifyWhen.querySelectorAll('.ntfy-slide-opt')) {
      option.setAttribute('aria-pressed', String(option.dataset.mode === mode));
    }
    // The choice means nothing while the switch is off.
    notifyWhen.classList.toggle('disabled', !notifyOn || !on);
  }

  el('ntfyAccountLine').textContent = ntfyAccountText(state);
  const signedIn = Boolean(state.signedIn);
  el('ntfyAuthFields').hidden = signedIn;
  el('ntfyLogout').hidden = !signedIn;
  // A server with signup or login switched off says so by not offering it.
  el('ntfyLogin').hidden = signedIn || state.config?.login === false;
  el('ntfySignup').hidden = signedIn || state.config?.signup === false;

  // One session, one room: the link is the whole room section.
  el('ntfyRoomLine').textContent = state.link || t('ntfyNoRoom');
  el('ntfyRoomNote').hidden = true;
  el('ntfyRemoveRoom').disabled = !state.topic;
  el('ntfyCopyTopic').disabled = !state.topic;

  const summaryMode = state.summary.enabled !== false;
  const source = state.summary.source === 'provider' ? 'provider' : 'local';
  for (const option of el('ntfySource').querySelectorAll('.ntfy-slide-opt')) {
    option.setAttribute('aria-pressed', String(option.dataset.source === source));
  }
  for (const option of el('ntfySlide').querySelectorAll('.ntfy-slide-opt')) {
    option.setAttribute('aria-pressed', String((option.dataset.mode === 'summary') === summaryMode));
  }
  const limit = el('ntfyLimit');
  limit.value = String(state.summary.limit);
  limit.disabled = !summaryMode;
  limit.closest('.ntfy-limit').classList.toggle('disabled', !summaryMode);
  el('ntfyLimitNote').textContent = summaryMode ? '' : t('ntfyLimitOff');

  paintPower('ntfyCommands', ntfyCommandsOn());
  el('ntfyServer').value = state.server || '';
}

/** Every call returns a fresh state; one place applies it and repaints. */
async function ntfyCall(fn, { note } = {}) {
  try {
    const res = await fn();
    if (res?.state) {
      ntfyState = res.state;
      ntfyRememberRooms(res.state);
    }
    paintNtfy();
    if (!res || res.ok === false) return res;
    if (note && res.ok) showNotice(note);
    return res;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Report the result of an action in the group it belongs to. */
function ntfyNote(id, text, kind = '') {
  const node = el(id);
  if (!node) return;
  node.textContent = text || '';
  node.hidden = !text;
  node.classList.toggle('error', kind === 'error');
  node.classList.toggle('ok', kind === 'ok');
}

el('ntfyChip')?.addEventListener('click', (event) => {
  event.stopPropagation();
  ntfyPanelOpen(el('ntfyPanel').hidden);
});

// A click opens the panel, a click outside closes it. Pointing at the chip used
// to open it too, which made the panel appear while the pointer crossed the row.
el('ntfyWrap')?.addEventListener('focusin', (event) => {
  // Focus moving onto the chip itself is how Escape puts the panel away; opening
  // it again here would make Escape do nothing at all.
  if (event.target === el('ntfyChip')) return;
  if (el('ntfyPanel').hidden) ntfyPanelOpen(true);
});

document.addEventListener('click', (event) => {
  const panel = el('ntfyPanel');
  if (!panel || panel.hidden) return;
  if (!el('ntfyWrap').contains(event.target)) ntfyPanelOpen(false);
});

document.addEventListener('keydown', (event) => {
  const panel = el('ntfyPanel');
  if (event.key !== 'Escape' || !panel || panel.hidden) return;
  ntfyPanelOpen(false);
  el('ntfyChip').focus();
});

window.addEventListener('resize', () => placeNtfyPanel());
el('sidebar')?.addEventListener('scroll', () => placeNtfyPanel(), { passive: true });

el('ntfyLogin')?.addEventListener('click', async () => {
  ntfyNote('ntfyAccountNote', t('ntfyWorking'));
  const res = await ntfyCall(() =>
    api.ntfyLogin(el('ntfyUser').value.trim(), el('ntfyPass').value)
  );
  el('ntfyPass').value = '';
  ntfyNote('ntfyAccountNote', res?.ok ? t('ntfyLoginOk') : res?.error || t('ntfyFailed'), res?.ok ? 'ok' : 'error');
});

el('ntfySignup')?.addEventListener('click', async () => {
  ntfyNote('ntfyAccountNote', t('ntfyWorking'));
  const res = await ntfyCall(() =>
    api.ntfySignup(el('ntfyUser').value.trim(), el('ntfyPass').value, el('ntfyEmail').value.trim())
  );
  el('ntfyPass').value = '';
  ntfyNote('ntfyAccountNote', res?.ok ? t('ntfySignupOk') : res?.error || t('ntfyFailed'), res?.ok ? 'ok' : 'error');
});

el('ntfyLogout')?.addEventListener('click', async () => {
  const res = await ntfyCall(() => api.ntfyLogout());
  ntfyNote('ntfyAccountNote', res?.ok ? t('ntfyLoggedOut') : '', res?.ok ? 'ok' : '');
});

for (const option of el('ntfySlide')?.querySelectorAll('.ntfy-slide-opt') || []) {
  option.addEventListener('click', () =>
    ntfyCall(() => api.ntfySetSummary(option.dataset.mode === 'summary', el('ntfyLimit').value))
  );
}

el('ntfyLimit')?.addEventListener('change', () =>
  ntfyCall(() => api.ntfySetSummary(true, el('ntfyLimit').value))
);

/** The panel follows the session on screen: its room, its switch, its status. */
async function ntfyFollowActiveView() {
  try {
    const state = await api.ntfyState();
    if (!state) return;
    ntfyState = state;
    ntfyRememberRooms(state);
    paintNtfy();
  } catch {}
}

async function copyNtfyTopic() {
  const link = ntfyState?.link;
  if (!link) return;
  try {
    await api.copyText(link);
    ntfyNote('ntfyRoomNote', t('ntfyCopied'), 'ok');
  } catch {
    ntfyNote('ntfyRoomNote', link);
  }
}

el('ntfyCopyTopic')?.addEventListener('click', () => copyNtfyTopic());

el('ntfyRemoveRoom')?.addEventListener('click', () => ntfyCall(() => api.ntfyRemoveTopic()));

/*
 * The room is the chat.
 *
 * A message arriving in the room is a message *to the agent*: it becomes a prompt
 * in the chat that is open, and the answer that turn produces goes back to the
 * room — cut to the chosen length in "สรุป", whole in "ทั้งหมด". That is the whole
 * loop: the phone asks, the machine answers, and the app has to stay open for it.
 *
 * Two things keep it from talking to itself: a reply is published with the
 * `ntapi-reply` tag and is skipped when it comes back down the stream, and the
 * ids we sent are remembered in case a server drops the tag.
 */
const NTFY_COMMANDS_KEY = 'ntapi.ntfyCommands';
/** tabId -> when a command turned up, so the reply is sent when *that* turn ends. */
const ntfyPending = new Map();
const ntfySentIds = new Set();

function ntfyCommandsOn() {
  try {
    return localStorage.getItem(NTFY_COMMANDS_KEY) !== '0';
  } catch {
    return true;
  }
}

function setNtfyCommands(on) {
  try {
    localStorage.setItem(NTFY_COMMANDS_KEY, on ? '1' : '0');
  } catch {}
  paintNtfy();
}

for (const option of el('ntfyCommands')?.querySelectorAll('.ntfy-slide-opt') || []) {
  option.addEventListener('click', () => setNtfyCommands(option.dataset.on === '1'));
}

/** Tags this app puts on what it publishes: an answer, or the turn-end note. */
const NTFY_OWN_TAGS = ['ntapi-reply', 'ntapi-done', 'ntapi-agent'];

/**
 * Is this message one of our own coming back down the stream?
 *
 * Both kinds count. Filtering only the answer is what let the turn-end note be
 * run as a command: it became a prompt, the reply to it published another note,
 * and the room talked to itself in a loop.
 */
function ntfyIsOwnReply(message) {
  if (!message) return true;
  if (Array.isArray(message.tags) && message.tags.some((tag) => NTFY_OWN_TAGS.includes(tag))) return true;
  return Boolean(message.id && ntfySentIds.has(message.id));
}

/**
 * Run one room message as a prompt.
 *
 * The composer does the sending, so a command gets everything a typed message
 * gets: slash commands, the hold countdown, the queue when a turn is running.
 */
/** The session key the main process knows a view by. */
function ntfyKeyOfView(view) {
  if (!view) return null;
  return view.sessionFile ? `file:${view.sessionFile}` : `tab:${view.tabId}`;
}

/** The tab a room belongs to, so a command lands in its own chat. */
function ntfyTabForKey(sessionKey) {
  if (!sessionKey) return null;
  const want = String(sessionKey).toLowerCase();
  for (const [tabId, view] of views) {
    const key = ntfyKeyOfView(view);
    if (key && key.toLowerCase() === want) return tabId;
  }
  return null;
}

/**
 * Room key -> switched on, as the main process last reported it. A command from
 * a session that is off must not be run, and a turn in one must not be sent.
 */
let ntfyRoomsOn = new Map();
function ntfyRememberRooms(state) {
  if (!state?.rooms) return;
  ntfyRoomsOn = new Map(Object.entries(state.rooms).map(([key, room]) => [key.toLowerCase(), Boolean(room?.enabled)]));
}

async function ntfyOpenChatAndRun(sessionKey, message) {
  const key = String(sessionKey || '');
  if (!key.startsWith('file:')) {
    ntfyNote('ntfyCommandNote', t('ntfyChatClosed'), 'error');
    return;
  }
  try {
    const res = await api.openTab({ sessionId: key.slice(5), restore: true });
    const state = res?.state;
    if (!state?.tabId) throw new Error(t('ntfyChatClosed'));
    if (!activeTabId) applyTabState(state);
    else applyTabState(state, { show: false });
    renderSessions(lastWorkspace);
    await ntfyRunCommand(state.tabId, message);
  } catch (err) {
    ntfyNote('ntfyCommandNote', `${t('ntfyChatClosed')} (${errorText(err)})`, 'error');
    api.uiLog?.(`[ntfy] could not open the chat for a command: ${errorText(err)}`);
  }
}

async function ntfyRunCommand(tabId, message) {
  const view = views.get(tabId);
  if (!view || !message?.message) return;
  const text = message.message.trim();
  if (!text) return;

  ntfyNote('ntfyCommandNote', t('ntfyCommandRunning'), 'ok');
  ntfyPending.set(tabId, { at: Date.now() });
  if (tabId === activeTabId) {
    input.value = text;
    updateSendState();
    try {
      await submit();
    } catch (err) {
      ntfyPending.delete(tabId);
      ntfyNote('ntfyCommandNote', errorText(err), 'error');
    }
    return;
  }
  // A command for a chat that is not on screen goes straight to its tab: there
  // is no composer to stage it in, and bringing that chat to the front would
  // take the window away from what the reader is doing.
  try {
    const res = await api.sendPrompt(tabId, text);
    if (res && res.ok === false) throw new Error(res.error || t('ntfyFailed'));
  } catch (err) {
    ntfyPending.delete(tabId);
    ntfyNote('ntfyCommandNote', errorText(err), 'error');
  }
}

/**
 * Send a finished turn's answer to the room.
 *
 * The transcript is read from the main process rather than from the DOM: the tab
 * may have been in the background while the turn ran, and a background tab's
 * bubbles are not what the reader was looking at either.
 */
/**
 * The last thing the agent said, from either side of the IPC boundary.
 *
 * Main's projection is the authority, but it can lag a beat behind the settle
 * event, so the view's own copy is the fallback. Reading only one of the two is
 * how a reply silently went missing: the settle arrived, the read came back
 * empty, and the answer was never published anywhere.
 */
function lastAssistantText(messages) {
  const list = Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const m = list[i];
    if (m && m.kind === 'assistant' && String(m.text || '').trim()) return String(m.text);
  }
  return '';
}

/**
 * The last thing the agent said, retried: main's projection can lag the settle
 * event by a beat, and the view's own copy is the fallback.
 */
async function ntfyReadAnswer(tabId) {
  const view = views.get(tabId) || null;
  let text = '';
  for (let attempt = 0; attempt < 3 && !text; attempt += 1) {
    if (attempt) await new Promise((r) => setTimeout(r, 400));
    try {
      const state = await api.getTabState(tabId);
      text = lastAssistantText(state?.messages);
    } catch (err) {
      api.uiLog?.(`[ntfy] read failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!text) text = lastAssistantText(view?.messages);
  }
  return text;
}

/**
 * The text that goes to the phone: a real summary when the panel asks for one,
 * the answer itself for "ทั้งหมด", and a marked cut when no summarizer answered.
 */
async function ntfyComposeBody(text, tabId) {
  const summaryMode = ntfyState?.summary?.enabled !== false;
  const limit = ntfyState?.summary?.limit || 200;
  if (!summaryMode) return { body: text, via: 'full' };
  const res = await api.ntfySummarize({ text, limit, source: ntfyState?.summary?.source || 'local', tabId });
  if (res?.ok && res.summary) {
    return { body: String(res.summary).trim().slice(0, Math.max(40, limit * 2)), via: res.via || 'model' };
  }
  api.uiLog?.(`[ntfy] summary fell back to cutting: ${res?.error || 'no answer'}`);
  return { body: FPProvider.ntfySummary(text, { mode: 'summary', limit }), via: 'cut' };
}

async function ntfyReplyWithAnswer(tabId) {
  ntfyPending.delete(tabId);

  const text = await ntfyReadAnswer(tabId);
  if (!text) {
    api.uiLog?.('[ntfy] reply skipped: the turn produced no assistant text');
    ntfyNote('ntfyCommandNote', t('ntfyNoAnswer'), 'error');
    return;
  }

  const summaryMode = ntfyState?.summary?.enabled !== false;
  const limit = ntfyState?.summary?.limit || 200;
  // "สรุป" asks a model for a short version; "ทั้งหมด" sends the answer as it is.
  // If no summarizer answers, the text is shortened by cutting it and the note
  // says so, so a truncated answer is never mistaken for a summary.
  const { body, via } = await ntfyComposeBody(text, tabId);
  const res = await ntfyCall(() =>
    api.ntfyPublish({ message: body, title: t('ntfyReplyTitle'), priority: 3, tags: ['ntapi-reply'], tabId })
  );
  api.uiLog?.(`[ntfy] reply ${res?.ok ? 'sent' : 'failed'} (${body.length} chars, ${via})${res?.ok ? '' : ' — ' + (res?.error || 'unknown')}`);
  if (res?.id) {
    ntfySentIds.add(res.id);
    // A long session publishes many answers; only the recent ids can still be
    // in flight on the stream.
    if (ntfySentIds.size > 500) ntfySentIds.delete(ntfySentIds.values().next().value);
  }
  ntfyNote(
    'ntfyCommandNote',
    res?.ok
      ? via === 'cut'
        ? t('ntfyRepliedCut')
        : t('ntfyReplied')
      : res?.error || t('ntfyFailed'),
    res?.ok ? 'ok' : 'error'
  );
}

/**
 * When a turn ends, one line goes to the phone — if the panel's switch is on.
 *
 * The reply above only ever answered a turn that came *from* the room, which is
 * why a job typed in the window never reached the phone: the switch is what makes
 * it work for every turn, without anyone having to ask for it each session.
 */
async function ntfyNotifySettled(tabId, payload = {}) {
  const cfg = ntfyState?.notify;
  if (!cfg?.onSettle || ntfyPending.has(tabId)) return;
  const key = ntfyKeyOfView(views.get(tabId)) || '';
  // One room per chat, and only a room this chat's own switch opened: a notice
  // must never be pushed through another chat's topic.
  if (ntfyRoomsOn.get(key.toLowerCase()) !== true) return;
  // 'away' means this chat is not the one in front of the reader — another tab
  // or another window is.
  const inFront = tabId === activeTabId && document.visibilityState === 'visible' && document.hasFocus();
  if (cfg.mode === 'away' && inFront) return;

  const text = await ntfyReadAnswer(tabId);
  if (!text) return;
  const { body, via } = await ntfyComposeBody(text, tabId);
  const res = await ntfyCall(() =>
    api.ntfyPublish({
      message: body,
      title: payload.failed ? t('ntfyNotifyFailed') : t('ntfyNotifyDone'),
      priority: 3,
      tags: ['ntapi-done'],
      tabId,
    })
  );
  if (res?.id) {
    ntfySentIds.add(res.id);
    if (ntfySentIds.size > 500) ntfySentIds.delete(ntfySentIds.values().next().value);
  }
  api.uiLog?.(`[ntfy] settle notification ${res?.ok ? 'sent' : 'failed'} (${body.length} chars, ${via})`);
}

api.onSettled?.((payload = {}) => {
  if (!payload.tabId) return;
  if (ntfyPending.has(payload.tabId)) {
    void ntfyReplyWithAnswer(payload.tabId);
    return;
  }
  void ntfyNotifySettled(payload.tabId, payload);
});

for (const option of el('ntfyPower')?.querySelectorAll('.ntfy-slide-opt') || []) {
  option.addEventListener('click', async () => {
    const on = option.dataset.on === '1';
    const res = await ntfyCall(() => api.ntfySetEnabled(on));
    // Switching a session on makes its room; the link is handed over ready to
    // paste into the phone app, which is the only way that name is ever used.
    if (on && res?.ok) await copyNtfyTopic();
  });
}

for (const option of el('ntfyNotify')?.querySelectorAll('.ntfy-slide-opt') || []) {
  option.addEventListener('click', () => ntfyCall(() => api.ntfySetNotify({ onSettle: option.dataset.on === '1' })));
}

for (const option of el('ntfyNotifyWhen')?.querySelectorAll('.ntfy-slide-opt') || []) {
  option.addEventListener('click', () => ntfyCall(() => api.ntfySetNotify({ mode: option.dataset.mode })));
}

for (const option of el('ntfySource')?.querySelectorAll('.ntfy-slide-opt') || []) {
  option.addEventListener('click', () =>
    ntfyCall(() => api.ntfySetSummary(undefined, undefined, option.dataset.source))
  );
}

el('ntfySaveServer')?.addEventListener('click', async () => {
  const res = await ntfyCall(() => api.ntfySetServer(el('ntfyServer').value.trim()));
  ntfyNote('ntfyAccountNote', res?.ok ? t('ntfySaved') : res?.error || t('ntfyFailed'), res?.ok ? 'ok' : 'error');
});

// Everything the main process reports arrives here: a message, the stream going
// up or down, the account, what the server offers.
api.onNtfyEvent?.(({ type, payload } = {}) => {
  if (type === 'message') {
    if (payload?.state) {
      ntfyState = payload.state;
      ntfyRememberRooms(payload.state);
      paintNtfy();
    }
    // Every switched-on session has a stream, so a message names the room it
    // arrived in and is run in that chat.
    const message = payload?.message || null;
    if (!message || ntfyIsOwnReply(message) || !ntfyCommandsOn()) return;
    const tabId = ntfyTabForKey(payload?.sessionKey);
    if (tabId) {
      void ntfyRunCommand(tabId, message);
      return;
    }
    // The room's chat is not open in a tab. It used to be dropped here — and the
    // room had already marked it read, so the command was gone for good. Open
    // the chat in the background (the reader's own chat stays on screen) and run
    // it there.
    void ntfyOpenChatAndRun(payload?.sessionKey, message);
    return;
  }
  if (type === 'status' && ntfyState) {
    // A status for another session's room is not what this panel is showing.
    if (!payload?.sessionKey || payload.sessionKey === ntfyState.sessionKey) {
      ntfyState = { ...ntfyState, status: payload };
    }
  }
  if (type === 'account' && ntfyState) ntfyState = { ...ntfyState, account: payload?.account || null };
  if (type === 'config' && ntfyState) ntfyState = { ...ntfyState, config: payload };
  paintNtfy();
});

// The panel is on screen from boot; the stream is started once, not when a
// reader happens to open it, so a notification arrives while the chat is idle.
(async () => {
  try {
    ntfyState = (await api.ntfyState()) || null;
    ntfyRememberRooms(ntfyState);
    paintNtfy();
    const started = await api.ntfyInit();
    if (started?.state) {
      ntfyState = started.state;
      ntfyRememberRooms(started.state);
      paintNtfy();
    }
  } catch {}
})();

/*
 * The tile grid.
 *
 * Settings shows one tile per company and exactly one form below it: the list of
 * full cards had grown past the point where anybody could find the key they came
 * to fix. A tick on the logo's corner marks a company whose key is saved and
 * readable here — unreadable (copied from another machine) is not a tick, because
 * the picker cannot use it either.
 */
// A-Z by the name each tile shows — Claude, Cloudflare, Coarena, DeepSeek,
// FreePi, Gemini, Kilo, LLM7.io, NVIDIA, OpenRouter, Token Harbor, z.ai, Zro.
// llama.cpp is the local card above the grid, not a key tile. The order is the
// same in the grid markup; this list is what picks the first configured tile to
// open.
const PROVIDER_TILE_ORDER = [
  'anthropic',
  'cloudflare',
  'coarena',
  'deepseek',
  'freepi',
  'google',
  'grok',
  'kilo',
  'llm7',
  'mistral',
  'nvidia',
  'openai',
  'openrouter',
  'pollinations',
  'tokenharbor',
  'tokenrouter',
  'zro',
];

/** Which provider's form is open under the grid (null = only the tiles). */
let providerTileSelected = null;

/** Last-catalog information merged onto a provider's key status for display. */
function catalogInfoFor(id) {
  const counts = lastCatalogData?.counts || {};
  const ids = probeIdsOf(id);
  const listed = ids.filter((p) => typeof counts[p] === 'number');
  const errors = Array.isArray(lastCatalogData?.errors) ? lastCatalogData.errors : [];
  const error = errors.find((e) => ids.includes(e.provider));
  return {
    modelCount: listed.length ? listed.reduce((n, p) => n + counts[p], 0) : undefined,
    error: error ? String(error.error || '') : undefined,
    hidden: ids.reduce((n, p) => n + (Number(lastCatalogData?.hidden?.[p]) || 0), 0),
  };
}

/** Append model count and per-provider error to a status line. */
function appendCatalogInfo(text, id) {
  const info = catalogInfoFor(id);
  if (info.modelCount !== undefined) {
    text += ` · ${info.modelCount} ${t('providerModels')}`;
  }
  if (info.error) {
    text += ` · ${t('providerErrorLabel')} ${info.error}`;
  }
  return text;
}

function providerStatusOf(id) {
  const base =
    ({
      // FreePi has a session rather than a key: signed in is what "usable" means,
      // the same thing the tile tick says for a readable key.
      freepi: accountData
        ? { configured: Boolean(accountData.hasToken), readable: Boolean(accountData.hasToken) }
        : null,
      coarena: coarenaStatus,
      zro: zroStatus,
      nvidia: nvidiaStatus,
      tokenharbor: tokenharborStatus,
      tokenrouter: tokenrouterStatus,
      llm7: llm7Status,
      deepseek: deepseekStatus,
      anthropic: anthropicStatus,
      google: googleStatus,
      zai: zaiStatus,
      openrouter: openrouterStatus,
      kilo: kiloStatus,
      cloudflare: cloudflareStatus,
      mistral: mistralStatus,
      grok: grokStatus,
      pollinations: pollinationsStatus,
      openai: openaiStatus,
      // A local model has no key: "usable" means installed and switched on — the
      // tick must not blink just because the model is idle between pictures.
      llamacpp: llamacppStatus
        ? {
            configured: Boolean(llamacppStatus.installed) && llamacppStatus.enabled !== false,
            readable: Boolean(llamacppStatus.installed) && llamacppStatus.enabled !== false,
          }
        : null,
    }[id]) || null;

  if (!base) return null;
  return { ...base, ...catalogInfoFor(id) };
}

/** A tick means "the picker can use this key", so unreadable is not enough. */
function providerTileHasKey(status) {
  return Boolean(status && status.configured && status.readable);
}

function ensureTileBadge(tile, cls, text, title) {
  let badge = tile.querySelector(`.${cls}`);
  if (!text) {
    if (badge) badge.remove();
    return;
  }
  if (!badge) {
    badge = document.createElement('span');
    badge.className = cls;
    tile.appendChild(badge);
  }
  badge.textContent = text;
  if (title) badge.setAttribute('title', title);
  else badge.removeAttribute('title');
}

function paintProviderGrid() {
  const grid = el('providerGrid');
  if (!grid) return;

  for (const tile of grid.querySelectorAll('.provider-tile')) {
    const id = tile.dataset.provider;
    const status = providerStatusOf(id);
    const has = providerTileHasKey(status);
    const active = id === providerTileSelected;
    tile.classList.toggle('configured', has);
    tile.classList.toggle('active', active);
    tile.setAttribute('aria-pressed', String(active));
    const tick = tile.querySelector('.provider-tile-tick');
    if (tick) tick.hidden = !has;
    const name = tile.querySelector('.provider-tile-name');
    const label = name ? name.textContent.trim() : id;

    // Model badge: usable of listed once this key was checked, else the list size.
    const modelCount = status?.modelCount;
    const usable = usableSummary(id);
    const checked = usable.checked > 0 && modelCount !== undefined;
    ensureTileBadge(
      tile,
      'provider-tile-models',
      checked ? `${usable.ok}/${modelCount}` : modelCount !== undefined ? String(modelCount) : null,
      checked
        ? t('probeTileTitle', { ok: usable.ok, listed: modelCount })
        : modelCount !== undefined
          ? `${t('providerModelsLabel')} ${modelCount}`
          : null
    );

    // Error indicator: the provider's catalog could not be read.
    const err = status?.error;
    ensureTileBadge(
      tile,
      'provider-tile-error',
      err ? '⚠' : null,
      err ? `${t('providerErrorLabel')} ${err}` : null
    );

    tile.setAttribute(
      'aria-label',
      has
        ? `${label} — ${t('providerTileHasKey')}${status?.modelCount !== undefined ? ` · ${status.modelCount} ${t('providerModels')}` : ''}${status?.error ? ` · ${t('providerErrorLabel')} ${status.error}` : ''}`
        : label
    );
  }

  for (const card of document.querySelectorAll('#providerDetail .provider-card')) {
    const cardId = card.dataset.provider;
    const cardStatus = providerStatusOf(cardId);
    card.classList.toggle('has-provider-error', Boolean(cardStatus?.error));
    card.hidden = cardId !== providerTileSelected;
  }
  const detail = el('providerDetail');
  if (detail) detail.hidden = !providerTileSelected;
}

/** Add (or refresh) a per-provider "test connection" button on one detail card. */
function ensureProviderRefreshButton(id) {
  const card = document.querySelector(`#providerDetail .provider-card[data-provider="${id}"]`);
  if (!card) return;
  const actions = card.querySelector('.provider-actions');
  if (!actions) return;
  let btn = actions.querySelector('.provider-refresh');
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ghost small provider-refresh';
    btn.setAttribute('data-provider', id);
    actions.appendChild(btn);
  }
  btn.textContent = t('providerRefresh');
  btn.title = t('providerRefreshTitle');
  btn.onclick = async () => {
    btn.disabled = true;
    btn.textContent = t('providerRefreshBusy');
    try {
      const res = await api.providerRefresh(id);
      if (res?.ok) {
        showNotice(`${t('providerSaved')} ${t('providerRefreshed')}`, 2000);
      } else {
        showNotice(`${t('providerRefreshFailed')}: ${res?.error || ''}`, 3000);
      }
    } catch (err) {
      showNotice(`${t('providerRefreshFailed')}: ${err instanceof Error ? err.message : String(err)}`, 3000);
    } finally {
      btn.disabled = false;
      btn.textContent = t('providerRefresh');
      // Repaint so any new catalog data shows on tiles and cards.
      try {
        const res = await api.modelsRefresh();
        if (res?.counts) lastCatalogData.counts = res.counts;
        if (Array.isArray(res?.errors)) lastCatalogData.errors = res.errors;
        if (res?.hidden) lastCatalogData.hidden = res.hidden;
        lastCatalogData.at = Date.now();
      } catch {}
      paintProviderGrid();
      const paint = (() => {
        const map = {
          coarena: paintCoarenaSettings,
          zro: paintZroSettings,
          nvidia: paintNvidiaSettings,
          tokenharbor: paintTokenharborSettings,
          tokenrouter: paintTokenrouterSettings,
          llm7: paintLlm7Settings,
          deepseek: paintDeepSeekSettings,
          anthropic: paintAnthropicSettings,
          google: paintGoogleSettings,
          zai: paintZaiSettings,
          openrouter: paintOpenRouterSettings,
          kilo: paintKiloSettings,
          cloudflare: paintCloudflareSettings,
          mistral: paintMistralSettings,
          grok: paintGrokSettings,
          pollinations: paintPollinationsSettings,
          openai: paintOpenaiSettings,
        };
        return map[id];
      })();
      if (paint) paint();
    }
  };
}

/** Open one company's form; a second click on the same tile closes it. */
function selectProviderTile(id) {
  providerTileSelected = providerTileSelected === id ? null : id;
  paintProviderGrid();
  if (!providerTileSelected) return;
  const card = document.querySelector(
    `#providerDetail .provider-card[data-provider="${providerTileSelected}"]`
  );
  const input = card ? card.querySelector('input') : null;
  if (input) input.focus();
}

el('providerGrid')?.addEventListener('click', (e) => {
  const tile = e.target.closest('.provider-tile');
  if (!tile) return;
  selectProviderTile(tile.dataset.provider);
});

async function refreshGoogleStatus() {
  try {
    googleStatus = await api.googleStatus();
  } catch {
    googleStatus = null;
  }
  paintGoogleSettings();
  return googleStatus;
}

/**
 * Tell the person when a saved key is on disk but unreadable.
 *
 * A provider whose key cannot be decrypted is treated as absent everywhere else
 * (it cannot be sent to an API it cannot open), so without this the only visible
 * result is a model list that got shorter: the provider folders are simply gone
 * and nothing says why. The usual cause is the OS keystore behind safeStorage —
 * a recreated login keyring, a data folder copied from another machine — and the
 * cure is re-entering the key, which only the person can do.
 */
async function warnUnreadableKeys() {
  let broken = [];
  try {
    broken = await api.providerKeyHealth();
  } catch {
    return;
  }
  if (!Array.isArray(broken) || !broken.length) return;
  const names = broken.map((item) => item.label || item.provider).filter(Boolean).join(', ');
  if (!names) return;
  // Long enough to read twice: this is state, not a passing confirmation.
  showNotice(t('keysUnreadable', { names }), 30000, activeTabId);
}

/**
 * Keep messages that were sent locally but are not in the session yet.
 *
 * submit() shows a message immediately and marks it `pending`. The agent only
 * writes it into `session.messages` a moment later (it runs input handlers and
 * templates first). `applyTabState` replaces the whole list with what main
 * reports, so an `agent:history` landing inside that gap — from compact, undo,
 * a key change or a model switch — used to erase the message you just sent, and
 * nothing in the UI remembered it.
 *
 * So: whatever the session already has wins, and any pending local message the
 * session does not have yet is appended after it. Once the session does have the
 * message, the pending copy is dropped instead of being shown twice.
 *
 * `pending` is only ever set on messages this renderer just sent, so a real
 * history change (undo, compact) still removes everything it should: those
 * messages were never pending.
 */
function mergeIncomingMessages(view, incoming, base = 0) {
  // `incoming` is the newest window of the chat, which starts at `base` in the
  // whole chat. Pending slots are whole-chat positions, so they are made relative.
  const next = Array.isArray(incoming) ? incoming.slice() : [];
  const local = (view && Array.isArray(view.messages) ? view.messages : []).filter((m) => m && m.pending);
  if (!local.length) return next;

  // A message counts as "already in the session" when the session holds an entry
  // of the same kind whose text starts with the text we sent.
  //
  // It cannot be an exact match: main turns attachments into a rewritten prompt
  // before it reaches the session — "[Attached image saved to: …]" is appended
  // and the base64 images are replaced by that path. Comparing the literal text
  // therefore never matched a message with an attachment, so the pending copy
  // was kept forever and the message appeared twice. Prefix matching also covers
  // `/skill:` and template expansion, which rewrite the front of the text.
  //
  // Windowed, not a set: two identical questions sent in a row each consume one
  // session entry, so neither is swallowed.
  const localText = (m) => String(m.text || '').trim();
  const same = (a, b) => {
    if (a.kind !== b.kind) return false;
    const mine = localText(a);
    const theirs = localText(b);
    // An image-only message has no text to compare; count it as matching the
    // first user entry that has none.
    if (!mine) return !theirs;
    if (theirs === mine) return true;
    // Only a rewrite counts as the same message when what follows is a boundary.
    // A bare prefix would swallow a genuinely different question that happens to
    // start the same way ("สวัสดี" vs "สวัสดีครับ ผมชื่อ…").
    if (!theirs.startsWith(mine)) return false;
    const nextChar = theirs.charAt(mine.length);
    return nextChar === '\n' || nextChar === ' ' || nextChar === '\t';
  };

  const kept = [];
  const claimed = new Set();
  for (const m of local) {
    const at = next.findIndex((candidate, i) => !claimed.has(i) && same(m, candidate));
    if (at !== -1) {
      claimed.add(at);
      continue;
    }
    // The slot this copy was written into already holds a user entry: main wrote
    // this very prompt there, however it rewrote the words. Text matching cannot
    // see a rewrite that changes the front of the text (or an image-only prompt
    // that gains a saved-path note), and when it missed, the leftover copy fell
    // through to the tail — a second copy of the question, printed under the
    // answer it had already caused.
    const slot = Number.isInteger(m.pendingAt) ? m.pendingAt - base : -1;
    if (slot >= 0 && !claimed.has(slot) && next[slot] && next[slot].kind === 'user') {
      claimed.add(slot);
      continue;
    }
    kept.push(m);
  }
  if (!kept.length) return next;

  /*
   * A message the session does not have yet goes back to the slot it was written
   * in, not to the end.
   *
   * Appending it was visibly wrong: the reply that the message caused was already
   * streaming, so the transcript ended with the answer and then the question under
   * it. It looked right while the turn was live — the message had been drawn before
   * that reply existed — and only broke on the repaint that a tab switch performs,
   * which is exactly how it was reported.
   */
  const out = next.slice();
  for (const m of kept) {
    const wanted = Number.isInteger(m.pendingAt) ? m.pendingAt - base : out.length;
    out.splice(Math.max(0, Math.min(wanted, out.length)), 0, m);
  }
  return out;
}

/**
 * The renderer's copy of a chat, at its whole-chat positions.
 *
 * Entries live at the index they have in the stored chat, so `pendingAt`, the
 * drawn index and "My messages" all agree. Positions before the newest window stay
 * empty until the reader scrolls up and that chunk is fetched. `keepOlder` keeps
 * the chunks already fetched; it is only safe while the chat is the same one that
 * they came from (a compaction or a switch moves every index).
 */
function historyFromState(view, state, keepOlder) {
  const base = Number.isInteger(state.messagesFrom) && state.messagesFrom > 0 ? state.messagesFrom : 0;
  const keep = Boolean(keepOlder) && view && Array.isArray(view.messages);
  if (view && !keep) view.historyEpoch = (view.historyEpoch || 0) + 1;
  const merged = mergeIncomingMessages(view, state.messages, base);
  const out = keep ? view.messages.slice(0, base) : [];
  out.length = base;
  for (let k = 0; k < merged.length; k += 1) out[base + k] = merged[k];
  return out;
}

/**
 * How many questions the chat has. Main counts the whole chat; the view may hold
 * only its newest window, so the count comes from main plus any message still
 * being sent (it exists only in the view until main stores it).
 */
function userMessageCount(view) {
  const users = (view.messages || []).filter((m) => m && m.kind === 'user');
  if (!Number.isInteger(view.userCount)) return users.length;
  return view.userCount + users.filter((m) => m.pending).length;
}

/** Whether the chat a state describes is the one the view already holds. */
function sameHistory(view, state) {
  return (
    Boolean(view) &&
    view.sessionId === state.sessionId &&
    (view.archivedCount || 0) === (state.archivedCount || 0)
  );
}

/**
 * Combine the history with the turn that is still running.
 *
 * While a turn streams, the session file gains a step only once it is finished
 * (a text block ends, a tool returns). The block that is being typed right now
 * — and everything typed before the reader switched chats and came back —
 * exists only in `view.liveMessages`. Both lists describe the same turn in the
 * same order, so they are paired step by step: the longer text wins, tool calls
 * are united by id, and nothing either side has is dropped.
 *
 * Tool *result* entries are left out of the pairing: the live cards already
 * draw their result from `view.toolResults`, and pairing them would shift every
 * later step by one.
 */
function mergeLiveTurn(messages, live) {
  const history = Array.isArray(messages) ? messages : [];
  if (!live || !live.length) return history;

  // Everything after the last user message belongs to this turn.
  let from = history.length;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i] && history[i].kind === 'user') {
      from = i + 1;
      break;
    }
  }
  const head = history.slice(0, from);
  const tail = history.slice(from).filter((m) => m && m.kind === 'assistant');
  const out = [];
  const n = Math.max(tail.length, live.length);
  for (let i = 0; i < n; i += 1) {
    const a = tail[i];
    const b = live[i];
    if (!a) out.push(b);
    else if (!b) out.push(a);
    else if (a.kind !== b.kind) out.push(b);
    else {
      const text = (a.text || '').length >= (b.text || '').length ? a.text : b.text;
      const thinking = (a.thinking || '').length >= (b.thinking || '').length ? a.thinking : b.thinking;
      const tools = [...(a.tools || [])];
      for (const t of b.tools || []) if (!tools.some((x) => x && x.id === t.id)) tools.push(t);
      out.push({ ...a, ...b, text, thinking, tools });
    }
  }
  return [...head, ...out];
}

/*
 * Which conversation the window is on, remembered across launches.
 *
 * Written as a path into `prefs.json` (the main process validates it): the tab
 * id changes on every launch, the session file does not. `restoringTabs` mutes
 * the writes while the previous launch's tabs are being reopened, so the last
 * tab restored cannot become the one that is "active".
 */
let restoringTabs = false;
/**
 * Restored conversations still waiting for their turn.
 *
 * The window used to open only after every saved tab had built its session —
 * four chats meant four session builds before anything was on screen, which is
 * the slowness reported on 2026-11-26. Only the conversation the window was on
 * is built now; the rest follow once the window is up and are still applied
 * without painting, exactly as before.
 */
let pendingRestoreTabs = [];
let rememberedSessionFile = '';

function rememberActiveTab(view) {
  if (restoringTabs) return;
  const file = view && view.sessionFile ? String(view.sessionFile) : '';
  if (!file || file === rememberedSessionFile) return;
  rememberedSessionFile = file;
  api.setPrefs({ activeSession: file }).catch(() => {});
}

/**
 * Which tab the window reopens on.
 *
 * The remembered conversation when it is still open, otherwise the first tab —
 * a session deleted from disk must not leave the window with nothing active.
 * Paths are compared lower-cased because Windows reports the same file with
 * different case depending on how the tab was opened.
 */
function pickRestoreTarget(tabs, wanted) {
  const list = Array.isArray(tabs) ? tabs : [];
  if (!list.length) return null;
  const key = (p) => String(p || '').toLowerCase();
  const match = wanted ? list.find((tab) => key(tab.sessionFile) === key(wanted)) : null;
  return match || list[0];
}

function applyTabState(state, options = {}) {  if (!state) return;
  let view = views.get(state.tabId);
  if (!view) view = createView(state.tabId);

  /*
   * The tab on screen already shows everything the turn streamed. Rebuilding the
   * whole transcript at the end of every turn was the flicker/jank after each
   * answer (and the moment bubbles jumped around an error line), so a settle only
   * refreshes the data and the side panels; the DOM is left as drawn.
   */
  if (options.soft && state.tabId === activeTabId) {
    Object.assign(view, {
      cwd: state.cwd || view.cwd,
      sessionId: state.sessionId,
      sessionFile: state.sessionFile,
      name: state.name,
      model: state.model,
      models: state.models || view.models || [],
      guest: state.guest,
      busy: Boolean(state.busy),
      // Same chat: the chunks already fetched stay where they are.
      messages: historyFromState(view, state, sameHistory(view, state)),
      archivedCount: state.archivedCount || 0,
      userCount: state.userCount,
      liveTurnStart: Number.isInteger(state.liveTurnStart) ? state.liveTurnStart : null,
      modelFallback: state.modelFallback || null,
      usage: state.usage || null,
    });
    if (!state.busy) {
      view.liveMessages = [];
      // The numbers arrive with this very state, and nothing is rebuilt here: the
      // lines go onto the turn that is already drawn (2026-12-01).
      paintSettledTokens(view);
    }
    if (state.cwd) lastWorkspace = state.cwd;
    if (state.name && sessionTitle.value !== state.name && document.activeElement !== sessionTitle) {
      sessionTitle.value = state.name;
    }
    if (typeof setBusy === 'function') setBusy(Boolean(state.busy));
    renderSessions(lastWorkspace);
    paintContext(state.stats || null, { clear: false });
    renderTodos(state.todos || []);
    paintThinking(state.thinking || null);
    view.changes = state.changes || [];
    renderChangesBar(view.changes);
    if (statusPopoverOpen()) paintTokenUsage(view);
    return;
  }

  /*
   * History for a chat that is not on screen must not pull the window to it.
   *
   * `agent:history` reports one tab at a time — compact, undo/redo, a key
   * change — and this function used to make the reporter the active tab every
   * time. Nothing on screen had asked for that chat, so the conversation the
   * reader was in simply vanished and another took its place. The listener that
   * knows why says `show: false`; the tab's own data is still stored, so
   * switching to it later is instant and correct.
   */
  if (options.show === false) {
    Object.assign(view, {
      cwd: state.cwd || view.cwd,
      sessionId: state.sessionId,
      sessionFile: state.sessionFile,
      name: state.name,
      model: state.model,
      models: state.models || view.models || [],
      guest: state.guest,
      busy: Boolean(state.busy),
      messages: historyFromState(view, state, false),
      archivedCount: state.archivedCount || 0,
      userCount: state.userCount,
      liveTurnStart: Number.isInteger(state.liveTurnStart) ? state.liveTurnStart : null,
      modelFallback: state.modelFallback || null,
      usage: state.usage || null,
    });
    if (!state.busy) view.liveMessages = [];
    if (state.cwd) lastWorkspace = state.cwd;
    if (!view.label) view.label = state.name || deriveLabel(state);
    view.changes = state.changes || [];
    return;
  }

  // A composer that is leaving goes back to the chat it belongs to before the
  // arriving chat's own words and pictures take its place. Its notice goes too:
  // one chat's “กำลังย่อบทสนทนา…” must not stare back from the chat it switched to.
  const tabChanged = activeTabId !== state.tabId;
  if (tabChanged) {
    stashComposer(views.get(activeTabId));
    hideNoticeNow();
  }

  Object.assign(view, {
    cwd: state.cwd,
    sessionId: state.sessionId,
    sessionFile: state.sessionFile,
    name: state.name,
    model: state.model,
    models: state.models || view.models || [],
    guest: state.guest,
    busy: Boolean(state.busy),
    messages: historyFromState(view, state, false),
    archivedCount: state.archivedCount || 0,
    userCount: state.userCount,
    modelFallback: state.modelFallback || null,
    // Which entry the running turn starts at, as main computed it. Null means
    // "not running", and null is also what an older state carries.
    liveTurnStart: Number.isInteger(state.liveTurnStart) ? state.liveTurnStart : null,
    liveAssistant: null,
    liveTools: null,
    // Token accounting, computed in the main process from the same messages.
    usage: state.usage || null,
    // What was typed here and never sent. Kept by main against this session's
    // file, so it comes back after the window was closed mid-sentence.
    draft: typeof state.draft === 'string' ? state.draft : view.draft || '',
  });
  // A turn that just ended is the session's business now: the real history is
  // about to arrive (or has), so the live overlay is no longer the truth.
  if (!state.busy) view.liveMessages = [];
  if (state.cwd) lastWorkspace = state.cwd;
  if (!view.label) view.label = state.name || deriveLabel(state);
  // The chat being left was read while it was on screen, so its finish mark goes with it.
  const leaving = views.get(activeTabId);
  if (leaving && leaving !== view) leaving.doneUnseen = null;
  activeTabId = state.tabId;
  // Opening a chat is how its "finished" dot is seen, so the dot goes with it.
  view.doneUnseen = null;
  if (tabChanged) {
    loadComposer(view);
    restoreTabNotice(view);
  }
  renderActiveTab();
  rememberActiveTab(view);
  void ntfyFollowActiveView();
  // A turn may still be running in this tab: after a window reload the renderer
  // is new but the agent in the main process never stopped. Without this the
  // Send button comes back looking idle, and pressing it would start a second
  // turn on the same conversation.
  if (typeof setBusy === 'function') setBusy(Boolean(state.busy));
  renderSessions(lastWorkspace);
  paintContext(state.stats || null, { clear: tabChanged });
  renderTodos(state.todos || []);
  paintThinking(state.thinking || null);
  view.changes = state.changes || [];
  renderChangesBar(view.changes);

  // A resumed chat can remember a model this account no longer has. Say it once
  // instead of leaving a dropdown entry that cannot be used.
  if (state.modelFallback && !view.fallbackNotified) {
    view.fallbackNotified = true;
    const to = state.modelFallback.to;
    showNotice(`${t('coarenaModelSwitched')} ${to ? `${to.provider}/${to.id}` : '—'}`);
  }
  syncProviderChrome(view);
  // A turn that just finished changes the figures; repaint only if the panel
  // is actually open, so a long run costs nothing on screen.
  if (statusPopoverOpen()) paintTokenUsage(view);
}

function deriveLabel(state) {
  // The first question of the whole chat comes from main; the window may not hold it.
  const firstUser = (state.messages || []).find((m) => m && m.kind === 'user' && m.text);
  const firstText = state.firstUserText || (firstUser && firstUser.text) || '';
  if (firstText) return MD.toPlainText(firstText).slice(0, 42) || firstText.slice(0, 42);
  return state.cwd ? state.cwd.split(/[\\/]/).pop() : 'New session';
}

async function activate(tabId) {
  if (tabId === activeTabId) return;
  const state = await api.activateTab(tabId);
  applyTabState(state);
}

async function closeTab(tabId) {
  const res = await api.closeTab(tabId);
  views.delete(tabId);
  if (activeTabId === tabId) {
    // The closed chat takes its composer with it: staged pictures and half-typed
    // words must not reappear in the chat that replaces it.
    pendingImages = [];
    input.value = '';
    updateSendState();
    renderAttachments();
    if (res.activeTabId && views.has(res.activeTabId)) {
      // activeTabId is left pointing at the closed tab on purpose, so applyTabState
      // sees the change and restores the arriving chat's own composer.
      await activateTabDirect(res.activeTabId);
      return;
    }
    activeTabId = res.activeTabId || null;
    renderActiveTab();
  }
}

async function activateTabDirect(tabId) {  // A held message belongs to the tab the user is looking at. Switching away
  // must not fire a send they can no longer see, and must not leave a timer
  // ticking behind their back — the text goes back to that tab's composer.
  cancelAllHolds(tabId);
  // Shown on screen, so this chat's dock badge goes away (the recovery reads
  // elsewhere keep using getTabState and deliberately leave the count alone).
  const state = await api.readTabState(tabId);
  applyTabState(state);
}

async function openNewTab(cwd, sessionId) {
  const view = await api.openTab({ cwd, sessionId });
  applyTabState(view.state);
  return view;
}

/* ------------------------------ sessions ------------------------------ */

/**
 * Pins and colours set in this window.
 *
 * The store of record is `prefs.json` in the main process (see
 * session-marks.js). This mirror exists for one reason: a click must show up
 * immediately, and the IPC reply is asynchronous. Entries are replaced, never
 * merged, so a local copy can never contradict what the main process saved.
 */
const sessionMarksLocal = new Map();

/** Colour keys, matching `COLORS` in src/session-marks.js. */
const SESSION_COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'];

/** Normalised path key, so two spellings of one file share a mark. */
function sessionMarkKey(sessionPath) {
  if (!sessionPath || typeof sessionPath !== 'string') return null;
  return sessionPath.replace(/\\/g, '/').toLowerCase();
}

/**
 * The mark to draw for a chat.
 *
 * `set` says whether this window has an opinion (a click happened here). When it
 * does not, the caller's `pinned`/`color` from the main process is used as-is,
 * so we never overwrite a value we did not set.
 */
function sessionMarkOf(sessionPath) {
  const key = sessionMarkKey(sessionPath);
  if (key && sessionMarksLocal.has(key)) return { ...sessionMarksLocal.get(key), set: true };
  return { pinned: false, color: null, set: false };
}

/** Apply a pin/colour change to one chat and redraw the sidebar. */
async function setSessionMark(sessionPath, patch, cwd) {
  const key = sessionMarkKey(sessionPath);
  if (!key) {
    showNotice(t('pinNeedsFile'));
    return;
  }
  try {
    const res = await api.setSessionMark(sessionPath, patch);
    if (!res?.ok) throw new Error(res?.error || 'could not save');
    sessionMarksLocal.set(key, {
      pinned: Boolean(res.mark?.pinned),
      color: res.mark?.color || null,
    });
    await renderSessions(cwd || lastWorkspace);
  } catch (err) {
    showNotice(errorText(err));
  }
}

/*
 * The sidebar is asked for from many places (a tab paint, a settle, a rename),
 * often several times in one burst. Each ask is an IPC round trip plus a full
 * list rebuild, so bursts are folded into one refresh with the newest folder.
 */
let sessionsRefresh = null;
let sessionsRunning = null;
let sessionsCwd = null;
function renderSessions(cwd) {
  sessionsCwd = cwd;
  if (sessionsRefresh) return sessionsRefresh;
  sessionsRefresh = (async () => {
    if (sessionsRunning) await sessionsRunning.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    sessionsRefresh = null;
    sessionsRunning = renderSessionsNow(sessionsCwd);
    try {
      return await sessionsRunning;
    } finally {
      sessionsRunning = null;
    }
  })();
  return sessionsRefresh;
}

/**
 * Whether two folders are the same workspace for the sidebar. A chat folder
 * (`<folder>/chat-…`) belongs to the folder it sits in.
 */
function sameWorkspaceFolder(a, b) {
  const base = (p) =>
    String(p || '')
      .replace(/[\\/]+$/, '')
      .replace(/[\\/]chat-\d{4}-\d{2}-\d{2}-\d{4}-[0-9a-f]{6}$/, '');
  return Boolean(a) && Boolean(b) && base(a) === base(b);
}

async function renderSessionsNow(cwd) {
  const list = el('sessionList');
  let sessions = await api.listSessions(cwd);
  
  // Include open chats that are not on disk yet. A chat has no file until its
  // first message is written, so a freshly opened tab used to be missing from
  // the sidebar unless it was the one on screen — a second new tab looked like
  // it had vanished.
  const opened = [];
  for (const v of views.values()) {
    if (!v.sessionId || sessions.some((s) => s.id === v.sessionId)) continue;
    // A chat open in another folder belongs to that folder, not to this list.
    if (!sameWorkspaceFolder(v.cwd, cwd)) continue;
    const known = sessionMarkOf(v.sessionFile);
    opened.push({
      id: v.sessionId,
      path: v.sessionFile || '',
      created: new Date().toISOString(),
      modified: new Date().toISOString(),
      firstMessage: v.name || v.label || t('untitled'),
      messageCount: userMessageCount(v),
      pinned: known.pinned,
      color: known.color,
    });
  }
  if (opened.length) sessions = [...opened, ...sessions];

  // Marks set in this window are mirrored to the main process, but the reply may
  // not have caught up with the render that follows it. Overlay the local copy
  // so the row you just pinned never blinks back to unpinned.
  sessions = sessions.map((s) => {
    const local = sessionMarkOf(s.path);
    return local.set ? { ...s, pinned: local.pinned, color: local.color } : s;
  });

  // Newest conversation on top, by creation time, with `id` as a deterministic
  // tie-break. Creation never changes, so the order does not shuffle while you
  // chat — only a newly started chat appears above the rest.
  sessions = sessions.slice().sort((a, b) => {
    const ta = new Date(a.created || a.modified).getTime() || 0;
    const tb = new Date(b.created || b.modified).getTime() || 0;
    return tb - ta || String(b.id).localeCompare(String(a.id));
  });

  // Pinned chats move to the top; everything else keeps the order above. The
  // main process already does this, but the "active session not yet on disk"
  // row is added here, so sorting has to be applied to the merged list.
  sessions = [
    ...sessions.filter((s) => s.pinned),
    ...sessions.filter((s) => !s.pinned),
  ];
  
  /*
   * The search box above the list. The title is enough for most finds and costs
   * nothing; anything longer also looks inside the saved files, which the main
   * process does because the files are on its side. A chat whose body matched
   * shows the line that matched — two chats can share a title prefix, and the
   * snippet is what tells them apart.
   */
  const sessionSnippets = new Map();
  const query = sessionQuery.trim().toLowerCase();
  if (query) {
    if (query.length >= 2) {
      const token = ++sessionSearchSeq;
      let hits = [];
      try {
        hits = (await api.searchSessions(cwd, query)) || [];
      } catch {
        hits = [];
      }
      // A newer keystroke started another render while this one read files.
      if (token !== sessionSearchSeq) return;
      for (const hit of hits) sessionSnippets.set(hit.id, hit.snippet);
    }
    const keep = (s) =>
      sessionSnippets.has(s.id) ||
      String(s.name || s.firstMessage || '').toLowerCase().includes(query);
    sessions = sessions.filter(keep);
  }

  list.innerHTML = '';
  if (!sessions.length) {
    const p = document.createElement('div');
    p.style.cssText = 'font-size:11.5px;padding:6px 4px';
    // A literal grey here ignored the theme: in light mode this empty-state line
    // was pale on pale. The token follows whichever palette is in force.
    p.style.color = 'var(--muted)';
    p.textContent = query ? t('noSessionMatches') : t('noSessions');
    list.appendChild(p);
    return;
  }
  for (const s of sessions) {
    const btn = document.createElement('button');
    const open = [...views.entries()].find(([, v]) => v.sessionId === s.id);
    const isActive = open && open[0] === activeTabId;
    btn.className = 'session-item' + (open ? ' open' : '') + (isActive ? ' active' : '');
    // refreshSessionBusy() finds the row by this attribute. Without it every
    // busy/settled repaint missed the row until a re-render.
    btn.dataset.sessionId = s.id;
    if (isActive) btn.setAttribute('aria-current', 'true');
    // The colour is drawn as a stripe down the left edge, so it shows for every
    // chat in the group at a glance instead of only on the one being hovered.
    if (s.color) btn.dataset.color = s.color;
    if (s.pinned) btn.classList.add('pinned');

    const busy = open?.[1]?.busy;
    const title = open?.[1]?.titleDraft !== undefined
      ? open[1].titleDraft.trim() || t('untitled')
      : s.name || s.firstMessage || t('untitled');
    // The active chat has its own badge. Background work belongs beside the
    // date so it doesn't compete with the title or replace the pin.
    if (busy) btn.classList.add('busy');
    const marker = rowSlotHtml(open?.[1], s.pinned);
    btn.innerHTML = `
      <span class="s-row">
        <span class="s-pin-slot" aria-hidden="true">${marker}</span>
        <span class="s-title">${escapeHtml(title)}</span>
        ${isActive ? `<span class="s-current${busy ? ' is-busy' : ''}">${t(busy ? 'workingBadge' : 'currentBadge')}</span>` : ''}
      </span>
      <span class="s-meta">
        <span class="s-date">${escapeHtml(formatSessionDate(new Date(s.created || s.modified)))}</span>
        <span class="s-background-work">${t('workingBadge')}</span>
      </span>
      ${sessionSnippets.has(s.id) ? `<span class="s-snippet">${escapeHtml(sessionSnippets.get(s.id))}</span>` : ''}
    `;
    btn.title = isActive
      ? `${title} \u2014 ${t('currentBadge')}`
      : t('sessionMenuHint');
    btn.addEventListener('click', async () => {
      const already = [...views.entries()].find(([, v]) => v.sessionId === s.id);
      if (already) {
        await activate(already[0]);
        return;
      }
      await openNewTab(cwd, s.path);
    });

    // Right-click opens Open / Rename / Delete for the session file.
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openSessionMenu(e.clientX, e.clientY, cwd, s, btn);
    });

    list.appendChild(btn);
  }
}

/* ------------------------- search saved chats ------------------------- */

/** The words in the box above the list, and a counter that out-runs `renderSessions`. */
let sessionQuery = '';
let sessionSearchSeq = 0;
let sessionSearchTimer = 0;

/*
 * Titles immediately, chat bodies after a pause.
 * Waiting for the pause keeps a five-letter word from reading every saved file
 * five times.
 */
const sessionSearchInput = el('sessionSearch');
sessionSearchInput?.addEventListener('input', () => {
  sessionQuery = sessionSearchInput.value;
  clearTimeout(sessionSearchTimer);
  sessionSearchTimer = setTimeout(() => renderSessions(lastWorkspace), 220);
});

sessionSearchInput?.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  sessionSearchInput.value = '';
  sessionQuery = '';
  renderSessions(lastWorkspace);
});

/* --------------------------- context menu --------------------------- */

let openMenuEl = null;

function closeSessionMenu() {
  const el = openMenuEl;
  if (!el) return;
  openMenuEl = null;
  // Fade out instead of vanishing. The node stays one transition long, and
  // pointer-events is off immediately so it cannot swallow the next click.
  el.classList.add('is-closing');
  setTimeout(() => el.remove(), 130);
}

function openSessionMenu(x, y, cwd, session, itemEl) {
  closeSessionMenu();
  // A menu still fading out from a moment ago would sit on top of the new one.
  for (const stale of document.querySelectorAll('.ctx-menu.is-closing')) stale.remove();

  const menu = document.createElement('div');
  menu.className = 'ctx-menu';
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;

  const openItem = document.createElement('button');
  openItem.textContent = t('open');
  openItem.addEventListener('click', async () => {
    closeSessionMenu();
    const already = [...views.entries()].find(([, v]) => v.sessionId === session.id);
    if (already) await activate(already[0]);
    else await openNewTab(cwd, session.path);
  });
  menu.appendChild(openItem);

  // Pin / unpin. Sits second because it is the reason most people open this
  // menu: "keep this chat where I can find it".
  const pinItem = document.createElement('button');
  pinItem.textContent = session.pinned ? t('unpinChat') : t('pinChat');
  pinItem.addEventListener('click', () => {
    closeSessionMenu();
    setSessionMark(session.path, { pinned: !session.pinned }, cwd);
  });
  menu.appendChild(pinItem);

  // Colour swatches, one row. Clicking the colour that is already set clears it,
  // because a separate "no colour" entry is one more thing to read for a
  // decision you make with your eyes.
  const colorRow = document.createElement('div');
  colorRow.className = 'ctx-colors';
  colorRow.setAttribute('role', 'group');
  colorRow.setAttribute('aria-label', t('chatColor'));
  for (const color of SESSION_COLORS) {
    const swatch = document.createElement('button');
    swatch.className = 'ctx-color';
    swatch.dataset.color = color;
    swatch.title = t(`color_${color}`);
    swatch.setAttribute('aria-label', t(`color_${color}`));
    if (session.color === color) swatch.setAttribute('aria-pressed', 'true');
    swatch.addEventListener('click', (e) => {
      e.stopPropagation();
      closeSessionMenu();
      // Clicking the active colour removes it.
      setSessionMark(session.path, { color: session.color === color ? null : color }, cwd);
    });
    colorRow.appendChild(swatch);
  }
  const clearColors = document.createElement('button');
  clearColors.className = 'ctx-color ctx-color-none';
  clearColors.title = t('colorNone');
  clearColors.setAttribute('aria-label', t('colorNone'));
  clearColors.addEventListener('click', (e) => {
    e.stopPropagation();
    closeSessionMenu();
    setSessionMark(session.path, { color: null }, cwd);
  });
  colorRow.appendChild(clearColors);
  menu.appendChild(colorRow);

  // Export the chat as a file the user owns. It reads the stored session, so a
  // chat that is not open exports the same way the one on screen does.
  const exportItem = document.createElement('button');
  exportItem.textContent = t('exportChat');
  exportItem.addEventListener('click', async () => {
    closeSessionMenu();
    try {
      const res = await api.exportSessionFile({
        cwd,
        sessionPath: session.path,
        title: session.name || session.firstMessage || '',
      });
      if (res?.ok) showNotice(t('exportSaved', { path: res.path }));
    } catch (err) {
      showNotice(errorText(err));
    }
  });
  menu.appendChild(exportItem);

  const renameItem = document.createElement('button');
  renameItem.textContent = t('rename');
  renameItem.addEventListener('click', () => {
    closeSessionMenu();
    beginSessionRename(itemEl, cwd, session);
  });
  menu.appendChild(renameItem);

  const delItem = document.createElement('button');
  delItem.className = 'danger';
  delItem.textContent = t('deleteFromDisk');
  delItem.addEventListener('click', () => {
    closeSessionMenu();
    showConfirmDelete(cwd, session);
  });
  menu.appendChild(delItem);

  document.body.appendChild(menu);
  openMenuEl = menu;

  // Keep the menu inside the window.
  const rect = menu.getBoundingClientRect();
  if (rect.right > window.innerWidth) menu.style.left = `${window.innerWidth - rect.width - 8}px`;
  if (rect.bottom > window.innerHeight) menu.style.top = `${window.innerHeight - rect.height - 8}px`;
}

/**
 * Rename a saved session in place. Electron never implemented
 * `window.prompt()` — the renderer throws `prompt() is not supported.` — so
 * swapping the list item for an input is the supported way to ask for a name.
 * Committing opens the session first when it is not in a tab yet, because the
 * `session:rename` IPC addresses a tab.
 */
function beginSessionRename(itemEl, cwd, session) {
  if (!itemEl || itemEl.dataset.renaming === '1') return;
  const currentName = session.name || session.firstMessage || t('untitled');

  const wrap = document.createElement('div');
  wrap.className = 'session-item renaming';
  wrap.dataset.renaming = '1';
  const input = document.createElement('input');
  input.className = 's-rename';
  input.type = 'text';
  input.value = currentName;
  input.spellcheck = false;
  input.setAttribute('aria-label', t('rename'));
  wrap.appendChild(input);
  itemEl.replaceWith(wrap);

  let settled = false;
  const finish = async (commit) => {
    if (settled) return;
    settled = true;
    const next = input.value.trim();
    if (!commit || !next || next === currentName) {
      await renderSessions(cwd);
      return;
    }
    try {
      // Match by id or by file path: a tab restored from prefs can carry a
      // different id shape, and opening a second tab for the same file used to
      // rebuild the transcript and drop messages that were still streaming.
      const existing = [...views.entries()].find(
        ([, v]) =>
          v.sessionId === session.id ||
          (v.sessionFile && session.path && v.sessionFile === session.path)
      );
      const tabId = existing?.[0];
      if (tabId) {
        const summary = await api.renameSession(tabId, next);
        const view = views.get(tabId);
        if (view) {
          view.name = summary?.name || next;
          view.label = summary?.name || next;
        }
        // Update the header in place — never rebuild the transcript on rename.
        if (activeTabId === tabId) sessionTitle.value = view?.name || next;
      } else {
        const res = await api.renameSessionFile(cwd, session.path, next);
        if (!res?.ok) throw new Error(res?.error || 'rename failed');
      }
      await renderSessions(cwd);
    } catch (err) {
      showNotice(errorText(err));
      await renderSessions(cwd);
    }
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  });
  input.addEventListener('blur', () => finish(true));
  input.focus();
  input.select();
}

window.addEventListener('click', () => closeSessionMenu());
window.addEventListener('blur', () => closeSessionMenu());
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeSessionMenu();
});

/* ------------------------- delete confirmation ------------------------- */

let confirmState = null;

function showConfirmDialog({ kind, title, sub, target = '', meta = '', path = '', action, state = {} }) {
  confirmState = { kind, ...state };
  el('confirmTitle').textContent = title;
  el('deleteSub').textContent = sub;
  el('confirmDelete').textContent = action;
  // Starting a fetch is not a delete: it gets the plain primary style.
  el('confirmDelete').className = kind === 'fetchAll' ? 'primary-btn' : 'danger-btn';
  el('confirmText').textContent = target;
  el('confirmMeta').textContent = meta;
  el('confirmTarget').hidden = !target && !meta;
  el('confirmPath').textContent = path;
  el('confirmPath').hidden = !path;
  el('confirmOverlay').hidden = false;
  el('confirmDelete').focus();
}

async function showConfirmDelete(cwd, session) {
  const own = await api.deletePreview(cwd, session.path).catch(() => null);
  showConfirmDialog({
    kind: 'delete',
    state: { cwd, session },
    title: t('deleteTitle'),
    sub: own?.folder ? t('deleteSubFolder', { count: own.files }) : t('deleteSub'),
    target: session.name || session.firstMessage || t('untitled'),
    meta: formatSessionDate(new Date(session.modified)),
    path: own?.folder || session.path || '',
    action: t('delete'),
  });
}

/** `/clear`: delete the session text and its attached images, not skills/files. */
async function showConfirmClear(tabId) {
  const view = views.get(tabId);
  if (!view) return;
  // A chat with its own folder loses the files too, so the dialog has to say so.
  const own = await api.clearPreview(tabId).catch(() => null);
  showConfirmDialog({
    kind: 'clear',
    state: { tabId },
    title: t('clearTitle'),
    sub: own?.folder ? t('clearSubFolder', { count: own.files }) : t('clearSub'),
    target: view.label || view.name || t('untitled'),
    meta: t('clearMeta'),
    path: own?.folder || view.sessionFile || t('clearNoFile'),
    action: t('clearAction'),
  });
}

/** Rename the open profile: a name field under the buttons, then Save or Cancel. */
function openProfileRename() {
  const row = el('accountRenameRow');
  const input = el('accountRenameInput');
  if (!row || !input) return;
  input.value = localAccount?.name || '';
  setProfileRenameMsg('', false);
  row.hidden = false;
  input.focus();
  input.select();
}

function closeProfileRename() {
  const row = el('accountRenameRow');
  if (row) row.hidden = true;
  setProfileRenameMsg('', false);
}

function setProfileRenameMsg(text, isError) {
  const msg = el('accountRenameMsg');
  if (!msg) return;
  msg.textContent = text;
  msg.className = `settings-hint account-msg${isError ? ' error' : ''}`;
}

/** Only the registry name changes; the main process checks length and duplicates. */
async function saveProfileRename() {
  const input = el('accountRenameInput');
  if (!input) return;
  const name = input.value.trim();
  if (!name) {
    setProfileRenameMsg(t('accountRenameInvalid'), true);
    input.focus();
    return;
  }
  if (localAccount && name === localAccount.name) {
    closeProfileRename();
    return;
  }
  let res = null;
  try {
    res = await api.accountRename(name);
  } catch {
    res = null;
  }
  if (res?.ok) {
    localAccount = { ...(localAccount || {}), ...res.user };
    paintLocalAccount();
    closeProfileRename();
    showNotice(t('accountRenamed'));
    return;
  }
  const key =
    res?.error === 'invalid-name' ? 'accountRenameInvalid' : res?.error === 'name-taken' ? 'accountRenameTaken' : 'accountRenameFailed';
  setProfileRenameMsg(t(key), true);
  input.focus();
}

/** Deleting a profile: its password first (if it has one), then a themed confirmation. */
function showConfirmDeleteProfile() {
  const pw = el('accountDeletePw');
  const msg = el('accountPasswordMsg');
  if (pw && !pw.hidden && !pw.value) {
    if (msg) {
      msg.textContent = t('profileDeleteNeedPw');
      msg.className = 'settings-hint account-msg error';
    }
    pw.focus();
    return;
  }
  showConfirmDialog({
    kind: 'deleteProfile',
    title: t('profileDeleteTitle'),
    sub: t('profileDeleteSub'),
    target: t('profileDeleteMeta'),
    action: t('profileDeleteAction'),
  });
}

/** Themed replacement for window.confirm on Sign out. */
function showConfirmSignOut() {
  showConfirmDialog({
    kind: 'signOut',
    title: t('signOutTitle'),
    sub: t('signOutSub'),
    target: t('signOutMeta'),
    action: t('signOut'),
  });
}

async function clearSession(tabId) {
  const view = views.get(tabId);
  if (!view) return;
  const cwd = view.cwd;
  // `/clear` deletes this chat's file, so its pin and colour must go with it.
  // Keeping them would leave an orphan entry that the next prune would drop
  // anyway — better to forget it now than to have the sidebar briefly disagree.
  const oldKey = sessionMarkKey(view.sessionFile);
  try {
    const res = await api.clearSession(tabId);
    if (oldKey) sessionMarksLocal.delete(oldKey);
    views.delete(tabId);
    if (res?.state) {
      // The new session is genuinely empty (no carried-over context); only the
      // name and model come back, so the header must follow the state.
      const next = views.get(res.state.tabId);
      if (next) next.label = res.state.name || '';
      applyTabState(res.state);
    } else {
      // No state came back for the new empty session, so there is no composer to
      // restore: clear this one before drawing, or the cleared chat's pictures and
      // words would still be on screen.
      pendingImages = [];
      input.value = '';
      updateSendState();
      renderAttachments();
      activeTabId = [...views.keys()][0] || null;
      renderActiveTab();
      renderSessions(cwd);
    }
    updateSendState();
    renderAttachments();
    input.value = '';
    updateSendState();
    showNotice(
      res?.warningKey
        ? t(res.warningKey, res.warningParams || null)
        : res?.keptName
          ? t('clearKeptName')
          : t('clearDone'),
    );
    setTimeout(() => showNotice(null), 3200);
  } catch (err) {
    showNotice(errorText(err));
  }
}

function hideConfirm() {
  confirmState = null;
  el('confirmOverlay').hidden = true;
}

/* ------------------------------ settings ------------------------------ */

const FOLDER_LABELS = {
  images: { en: 'Generated images', th: 'รูปที่ AI สร้าง' },
  attachments: { en: 'Chat attachments', th: 'ไฟล์/รูปที่แนบในแชท' },
  downloads: { en: 'Downloads', th: 'ไฟล์ที่ดาวน์โหลด' },
};

let settingsData = null;

/** Every provider panel, painted from what is known now. */
function paintSettingsPanels() {
  paintCoarenaSettings();
  paintZroSettings();
  paintNvidiaSettings();
  paintTokenharborSettings();
  paintLlm7Settings();
  paintDeepSeekSettings();
  paintAnthropicSettings();
  paintGoogleSettings();
  paintZaiSettings();
  paintOpenRouterSettings();
  paintKiloSettings();
  paintCloudflareSettings();
  paintMistralSettings();
  paintGrokSettings();
  paintPollinationsSettings();
  paintLlamaCppSettings();
  paintVisionControl();
}

const CATALOG_REREAD_MS = 10 * 60 * 1000;
/** Re-read the model lists at most every ten minutes, never on top of a read in progress. */
function refreshCatalogsBehind() {
  if (Date.now() - lastCatalogData.at < CATALOG_REREAD_MS) return;
  lastCatalogData.at = Date.now();
  api
    .modelsRefresh()
    .then((res) => {
      if (res?.counts) lastCatalogData.counts = res.counts;
      if (Array.isArray(res?.errors)) lastCatalogData.errors = res.errors;
      if (res?.hidden) lastCatalogData.hidden = res.hidden;
      if (!el('settingsOverlay').hidden) {
        paintSettingsPanels();
        paintProviderChecks();
      }
    })
    // Non-fatal: the cards still show key status; the next open tries again.
    .catch(() => {
      lastCatalogData.at = 0;
    });
}

async function openSettings() {
  if (!settingsSectionsInited) {
    initSettingsSections();
    settingsSectionsInited = true;
  }
  // The overlay is modal: remember what had focus and hide the rest of the app
  // from focus and the accessibility tree while it is open.
  settingsReturnFocus = document.activeElement;
  setBackgroundInert(true);
  showSettingsSection(settingsSection);
  const view = activeView();
  settingsData = await api.getSettings(view?.cwd);
  coarenaStatus = settingsData?.coarena || null;
  zroStatus = settingsData?.zro || null;
  nvidiaStatus = settingsData?.nvidia || null;
  tokenharborStatus = settingsData?.tokenharbor || null;
  tokenrouterStatus = settingsData?.tokenrouter || null;
  llm7Status = settingsData?.llm7 || null;
  deepseekStatus = settingsData?.deepseek || null;
  anthropicStatus = settingsData?.anthropic || null;
  googleStatus = settingsData?.google || null;
  zaiStatus = settingsData?.zai || null;
  openrouterStatus = settingsData?.openrouter || null;
  kiloStatus = settingsData?.kilo || null;
  cloudflareStatus = settingsData?.cloudflare || null;
  mistralStatus = settingsData?.mistral || null;
  grokStatus = settingsData?.grok || null;
  pollinationsStatus = settingsData?.pollinations || null;
  llamacppStatus = settingsData?.llamacpp || null;
  visionMode = settingsData?.visionMode || 'model';

  // The model counts come from a network read of every provider: it runs behind
  // the window, so the settings open at once and repaint when the counts land.
  refreshCatalogsBehind();

  const perChat = el('chatFolders');
  if (perChat) {
    perChat.checked = Boolean(settingsData?.chatFolders);
    perChat.disabled = !settingsData?.hasWorkspace;
  }
  paintSettingsPanels();
  // Nothing chosen yet: open the first company that already has a key, so the
  // panel does not start on an empty form.
  if (!providerTileSelected) {
    providerTileSelected =
      PROVIDER_TILE_ORDER.find((id) => providerTileHasKey(providerStatusOf(id))) || null;
  }
  paintProviderGrid();
  paintMcpSettings();
  paintProviderMeter(activeView());
  renderSettings();
  renderAccount();

  // Add a per-provider "test connection / refresh catalog" button to every detail card.
  for (const id of PROVIDER_TILE_ORDER) ensureProviderRefreshButton(id);
  paintProviderChecks();

  el('settingsOverlay').hidden = false;
  el('settingsClose').focus();
}

/** Pull the saved profile into the title bar and the window title. */
async function loadProfile() {
  const boot = await api.boot();
  const prof = boot.profile || {};
  profile = prof;
  // Auto-compaction ships on; only an explicit `false` in prefs turns it off.
  autoCompactOn = !(boot.prefs?.compaction?.enabled === false);
  paintAutoCompact();
  askModelChosen = Array.isArray(boot.prefs?.askModelProviders) ? boot.prefs.askModelProviders : null;
  helperPick = boot.prefs?.helperPick || null;
  paintHelperButton();
  paintAskModel();
  const brandEl = document.querySelector('.tb-brand');
  if (brandEl) brandEl.textContent = prof.brand || 'NTAPI';
  document.title = prof.brand || 'NTAPI';
  const verEl = el('aboutVersion');
  if (verEl) verEl.textContent = `v${boot.version || '0.1.0'}`;
}

function closeSettings() {
  el('settingsOverlay').hidden = true;
  setBackgroundInert(false);
  if (settingsReturnFocus && typeof settingsReturnFocus.focus === 'function') {
    settingsReturnFocus.focus();
  }
  settingsReturnFocus = null;
}

let settingsReturnFocus = null;

/** Keep the app behind the settings overlay out of the focus order. */
function setBackgroundInert(on) {
  for (const id of ['titlebar', 'sidebar', 'main']) {
    const node = el(id);
    if (!node) continue;
    if (on) node.setAttribute('inert', '');
    else node.removeAttribute('inert');
  }
}

/* ------------------------------- MCP -------------------------------- */

// Opt-in MCP servers, configured from <data>/mcp.json right in Settings. The
// bridge reads the same file when a new session starts.
let mcpData = null;

function mcpStatus(text, isError) {
  const node = el('mcpStatus');
  if (!node) return;
  node.textContent = text || '';
  node.classList.toggle('warn', Boolean(isError));
}

async function paintMcpSettings() {
  const enabled = el('mcpEnabled');
  const config = el('mcpConfig');
  if (!enabled || !config) return;
  try {
    mcpData = await api.mcpGet();
  } catch {
    mcpData = null;
  }
  enabled.checked = Boolean(mcpData?.enabled);
  config.value = mcpData?.content || '';
  const pathEl = el('mcpPath');
  if (pathEl) pathEl.textContent = mcpData?.path || '';
  mcpStatus('');
}

async function saveMcpSettings() {
  const enabled = Boolean(el('mcpEnabled')?.checked);
  const content = el('mcpConfig')?.value || '';
  mcpStatus(t('mcpSaving'));
  let res;
  try {
    res = await api.mcpSet({ enabled, content });
  } catch (err) {
    res = { ok: false, error: err?.message || String(err) };
  }
  if (res?.ok) {
    mcpData = { enabled, content, path: mcpData?.path };
    mcpStatus(t('mcpSaved'));
  } else {
    mcpStatus(res?.error || t('mcpSaveFailed'), true);
  }
}

el('mcpSave')?.addEventListener('click', saveMcpSettings);

/* -------------------- system info & crash notice -------------------- */

/** The last failure the window saw, kept until a report is copied. */
let lastCrash = null;
/**
 * What the window complained about.
 *
 * The main process only ever sees its own console; a failure inside the page
 * never got that far, so the report showed an empty log for the failures people
 * actually hit (2026-11-26).
 */
const uiLog = [];
for (const level of ['warn', 'error']) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    try {
      uiLog.push(`[ui:${level}] ${args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ')}`.slice(0, 300));
      if (uiLog.length > 20) uiLog.shift();
    } catch {
      /* ignore */
    }
    original(...args);
  };
}
/** The last thing the person pressed that could plausibly have broken. */
let lastAction = '';

async function copySystemInfo(btn) {
  let text = '';
  try {
    const view = activeView();
    const context = {
      screen: el('settingsOverlay') && !el('settingsOverlay').hidden ? 'Settings' : 'Chat',
      workspace: view?.cwd || '',
      model: view?.model ? `${view.model.provider || ''} ${view.model.id || ''}`.trim() : '',
      busy: Boolean(view?.busy),
      lastAction,
      lastTool: view?.actTool || '',
    };
    const info = await api.systemInfo({ error: lastCrash || '', context, logLines: uiLog.slice(-10) });
    text = info?.text || '';
    await navigator.clipboard.writeText(text);
    if (btn) {
      const original = btn.textContent;
      btn.textContent = t('systemInfoCopied');
      setTimeout(() => {
        btn.textContent = original;
      }, 2000);
    }
  } catch {
    showNotice(t('systemInfoFailed'));
  }
}

/** One visible banner at a time; the user can copy the info, retry or dismiss it. */
function showCrashNotice(reason) {
  const box = el('crashNotice');
  const text = el('crashText');
  if (!box || !text || !box.hidden) return;
  const msg = reason && reason.message ? reason.message : typeof reason === 'string' ? reason : '';
  lastCrash = { message: msg, stack: reason && reason.stack ? reason.stack : '' };
  text.textContent = `${t('crashNotice')}${msg ? ` — ${msg}` : ''}`;
  box.hidden = false;
  // It stays put: the message is the one clue a bug report gets, so it leaves
  // only when the reader closes it or retries.
}

// Chromium reports "ResizeObserver loop completed with undelivered notifications"
// as a window error when a resize callback changes layout in the same frame. It
// is a harmless layout note, not a crash, so it must not raise the red banner.
const BENIGN_WINDOW_ERROR = /^ResizeObserver loop/;
window.addEventListener('error', (e) => {
  const msg = typeof e.message === 'string' ? e.message : '';
  if (!e.error && BENIGN_WINDOW_ERROR.test(msg)) return;
  showCrashNotice(e.error || e.message);
});
window.addEventListener('unhandledrejection', (e) => showCrashNotice(e.reason));
el('crashCopy')?.addEventListener('click', (e) => copySystemInfo(e.currentTarget));
// A renderer-level failure has no turn to resume, so Retry starts the page over —
// the one move that clears a wedged renderer.
el('crashRetry')?.addEventListener('click', () => location.reload());
el('crashClose')?.addEventListener('click', () => {
  el('crashNotice').hidden = true;
});

// Settings section navigation (left list, right panel)
function initSettingsSections() {
  const nav = document.querySelector('.settings-nav');
  if (!nav) return;

  nav.addEventListener('click', (event) => {
    const item = event.target.closest('.settings-nav-item');
    if (!item) return;
    showSettingsSection(item.dataset.section);
  });

  // Arrow keys move between sections, like a tab list.
  nav.addEventListener('keydown', (event) => {
    const items = [...nav.querySelectorAll('.settings-nav-item')];
    const index = items.indexOf(document.activeElement);
    if (index === -1) return;
    let next = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = items[(index + 1) % items.length];
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = items[(index - 1 + items.length) % items.length];
    else if (event.key === 'Home') next = items[0];
    else if (event.key === 'End') next = items[items.length - 1];
    if (!next) return;
    event.preventDefault();
    next.focus();
    showSettingsSection(next.dataset.section);
  });
}

function showSettingsSection(name) {
  const target = name || 'workspace';
  settingsSection = target;
  for (const item of document.querySelectorAll('.settings-nav-item')) {
    const on = item.dataset.section === target;
    item.setAttribute('aria-selected', String(on));
    item.tabIndex = on ? 0 : -1;
  }
  for (const panel of document.querySelectorAll('.settings-panel')) {
    panel.setAttribute('aria-hidden', String(panel.dataset.section !== target));
  }
  fitSettingsDialog();
  watchSettingsPanel();
}

/**
 * Size the settings window to the tab that is open.
 *
 * One fixed height served every tab, which made a short tab leave a tall empty
 * column and made the About tab — the longest page, and the one people read in
 * full rather than scan — need a scrollbar. Sizing to the open panel shows the
 * whole page at once and shrinks back when a shorter tab is chosen.
 *
 * Content height, not `scrollHeight`: the scroll container is currently taller
 * than its content, and `scrollHeight` would report the container and never
 * shrink the window.
 */
function fitSettingsDialog() {
  const dlg = document.querySelector('.settings-dialog');
  const panels = dlg?.querySelector('.settings-panels');
  const panel = dlg?.querySelector('.settings-panel[aria-hidden="false"]');
  if (!dlg || !panels || !panel) return;
  // Closed (or not laid out yet): every measurement would be zero.
  if (!panel.getBoundingClientRect().height) return;

  const header = dlg.querySelector('.settings-header');
  const footer = dlg.querySelector('.settings-footer');
  const cs = getComputedStyle(panels);
  const paddingY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const needed =
    (header?.getBoundingClientRect().height || 0) +
    (footer?.getBoundingClientRect().height || 0) +
    panel.getBoundingClientRect().height +
    paddingY;

  // Never taller than the window, and never so short the header and footer
  // collide.
  const max = Math.round(window.innerHeight * 0.92);
  // Floor so a short tab still looks like a window rather than a slip.
  const height = Math.max(420, Math.min(Math.round(needed), max));
  dlg.style.height = `${height}px`;

  // One correction pass. `scrollHeight` reports a few pixels more than the sum of
  // the parts (the leading of a trailing line), and those few pixels are exactly
  // what raises a scrollbar — so grow by whatever the container still reports as
  // overflowing instead of guessing a fixed slack.
  const overflow = panels.scrollHeight - panels.clientHeight;
  if (overflow > 0 && height < max) {
    dlg.style.height = `${Math.min(height + overflow, max)}px`;
  }

  dlg.dataset.fitted = dlg.style.height;
}

/** Refit when the open panel grows or shrinks (a warning, an update row, …). */
let settingsPanelObserver = null;
function watchSettingsPanel() {
  settingsPanelObserver?.disconnect();
  const panel = document.querySelector('.settings-panel[aria-hidden="false"]');
  if (!panel || typeof ResizeObserver !== 'function') return;
  settingsPanelObserver = new ResizeObserver(() => fitSettingsDialog());
  settingsPanelObserver.observe(panel);
}

window.addEventListener('resize', () => {
  if (document.querySelector('.settings-dialog')) fitSettingsDialog();
});

// Call on first settings open
let settingsSectionsInited = false;
let settingsSection = 'workspace';

function renderSettings() {
  const list = el('settingsFolders');
  list.innerHTML = '';
  if (!settingsData) return;

  if (!settingsData.workspace) {
    const hint = document.createElement('p');
    hint.className = 'settings-hint';
    hint.textContent = t('noWorkspaceHint');
    list.appendChild(hint);
  } else {
    for (const [kind, info] of Object.entries(settingsData.folders)) {
      const row = document.createElement('div');
      row.className = 'settings-row';

    const top = document.createElement('div');
    top.className = 'settings-row-top';

    const label = document.createElement('span');
    label.className = 'settings-label';
    const names = FOLDER_LABELS[kind];
    label.textContent = names ? names[lang] || names.en : kind;
    top.appendChild(label);

    if (info.isDefault) {
      const badge = document.createElement('span');
      badge.className = 'settings-badge';
      badge.textContent = t('defaultTag');
      top.appendChild(badge);
    }
    row.appendChild(top);

    // Relative paths are shown as-is; the resolved absolute path sits underneath.
    const value = document.createElement('div');
    value.className = 'settings-value mono';
    value.textContent = info.value;
    row.appendChild(value);

    const resolved = document.createElement('div');
    resolved.className = 'settings-resolved';
    resolved.textContent = info.resolved;
    resolved.title = info.resolved;
    row.appendChild(resolved);

    const actions = document.createElement('div');
    actions.className = 'settings-actions';

    const pick = document.createElement('button');
    pick.className = 'ghost small';
    pick.textContent = t('chooseFolder');
    pick.addEventListener('click', async () => {
      const dir = await api.pickSettingsFolder();
      if (!dir) return;
      const folders = { ...(settingsData.folders) };
      folders[kind] = dir; // absolute override
      await saveFolders(folders, kind, dir);
    });
    actions.appendChild(pick);

    const reveal = document.createElement('button');
    reveal.className = 'ghost small';
    reveal.textContent = t('openFolder');
    reveal.addEventListener('click', () => api.revealPath(info.resolved));
    actions.appendChild(reveal);

    row.appendChild(actions);
    list.appendChild(row);
  }
  }

  const sys = el('settingsSystem');
  sys.innerHTML = '';
  const sysRows = [
    ...(settingsData.sessionsDir ? [[t('sessionsFolder'), settingsData.sessionsDir]] : []),
    ...(settingsData.skillsDirs || []).map((p) => [t('skillsFolder'), p]),
    [t('prefsFile'), settingsData.prefsPath],
  ];

  // Lead with the data folder: it is the one path a user needs in order to back
  // the app up or hand it to someone else.
  if (settingsData.dataRoot) {
    const band = document.createElement('div');
    band.className = 'settings-datadir';
    const lbl = document.createElement('span');
    lbl.className = 'settings-scope-label';
    lbl.textContent = t('dataRootLabel');
    const val = document.createElement('span');
    val.className = 'mono';
    val.textContent = settingsData.dataRoot;
    val.title = settingsData.dataRoot;
    const open = document.createElement('button');
    open.className = 'ghost small';
    open.textContent = t('openFolder');
    open.addEventListener('click', () => api.revealPath(settingsData.dataRoot));
    band.append(lbl, val, open);
    sys.appendChild(band);
  }

  // Remind which workspace this panel is describing — chat history is per
  // workspace, so the same row means different folders in another tab.
  if (settingsData.workspace) {
    const scope = document.createElement('div');
    scope.className = 'settings-scope';
    const lbl = document.createElement('span');
    lbl.className = 'settings-scope-label';
    lbl.textContent = t('scopeFor');
    const val = document.createElement('span');
    val.className = 'mono';
    val.textContent = settingsData.workspace;
    scope.append(lbl, val);
    sys.appendChild(scope);
  } else {
    const hint = document.createElement('p');
    hint.className = 'settings-hint';
    hint.textContent = t('noWorkspaceChat');
    sys.appendChild(hint);
  }
  for (const [name, dir] of sysRows) {
    const row = document.createElement('div');
    row.className = 'settings-row compact';
    const label = document.createElement('span');
    label.className = 'settings-label';
    label.textContent = name;
    row.appendChild(label);
    const resolved = document.createElement('div');
    resolved.className = 'settings-resolved';
    resolved.textContent = dir;
    resolved.title = dir;
    row.appendChild(resolved);
    const actions = document.createElement('div');
    actions.className = 'settings-actions';
    const reveal = document.createElement('button');
    reveal.className = 'ghost small';
    reveal.textContent = t('openFolder');
    reveal.addEventListener('click', () => api.revealPath(dir));
    actions.appendChild(reveal);
    row.appendChild(actions);
    sys.appendChild(row);
  }
}

/** Persist one folder override, then refresh the panel. */
async function saveFolders(current, kind, value) {
  const view = activeView();
  await api.setPrefs({ folders: { [kind]: value }, workspace: view?.cwd });
  settingsData = await api.getSettings(view?.cwd);
  renderSettings();
  showNotice(null);
}

el('settingsBtn').addEventListener('click', openSettings);

// First-run empty state: three ways to start without hunting for the sidebar.
el('emptyPickFolder')?.addEventListener('click', () => el('pickFolder')?.click());
el('emptyNewChat')?.addEventListener('click', () => el('newSession')?.click());
el('emptySettings')?.addEventListener('click', openSettings);

// Keep Tab inside the modal while it is open (the background is inert, so this
// only needs to wrap from the last control back to the first).
el('settingsOverlay').addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  const overlay = el('settingsOverlay');
  const focusable = [
    ...overlay.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
  ].filter((n) => !n.disabled && n.getClientRects().length > 0);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
});

// ---- custom title bar ----
el('winMin').addEventListener('click', () => api.minimize());
el('winMax').addEventListener('click', () => api.toggleMaximize());
el('winClose').addEventListener('click', () => api.closeWindow());

function applyWinState(state) {
  const maxed = Boolean(state && (state.maximized || state.fullScreen));
  const btn = el('winMax');
  btn.title = maxed ? 'Restore' : 'Maximize';
  btn.setAttribute('aria-label', btn.title);
  // Swap the square for the overlapping-squares "restore" glyph.
  btn.innerHTML = maxed
    ? '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect x="2" y="4.2" width="5.8" height="5.8" rx="1.1" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M4.4 4.2V3.5a1.1 1.1 0 0 1 1.1-1.1h4a1.1 1.1 0 0 1 1.1 1.1v4a1.1 1.1 0 0 1-1.1 1.1h-.7" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>'
    : '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect x="2.6" y="2.6" width="6.8" height="6.8" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>';
}

api.getWinState().then(applyWinState);
api.onWinState(applyWinState);

// ---- resizable sidebar ----
const SIDEBAR_MIN = 200;
const SIDEBAR_MAX = 520;
const SIDEBAR_DEFAULT = 268;

/**
 * How narrow the sidebar may become: wide enough for its widest row.
 *
 * The top row (icon, name, badges, chips) used to slide under itself at a fixed
 * 200px, so its natural width is measured — every child reports its own content
 * width through `scrollWidth` even while flex squeezes it — and the row's own
 * `scrollWidth` covers anything that still overflows (the presence badge, which
 * can appear after the first measurement).
 */
function sidebarMinWidth() {
  const brand = document.querySelector('#sidebar .brand');
  // 12px padding each side, 1px border, and a little breathing room.
  const chrome = 24 + 2 + 6;
  if (!brand) return SIDEBAR_MIN;
  const root = document.documentElement;
  // Measure while the column is as narrow as it can be. A wide column stretches
  // its flex children, and a stretched child reports the stretched size through
  // scrollWidth just as happily as its content width — measuring there made the
  // floor climb a little on every reset that started from a wide sidebar.
  const prev = root.style.getPropertyValue('--sidebar-w');
  root.style.setProperty('--sidebar-w', `${SIDEBAR_MIN}px`);
  let row = 0;
  try {
    const gap = parseFloat(getComputedStyle(brand).columnGap) || 0;
    const kids = [...brand.children].filter((n) => !n.hidden);
    row = kids.length
      ? kids.reduce((sum, n) => sum + Math.max(n.scrollWidth, n.offsetWidth), 0) + gap * (kids.length - 1)
      : 0;
    // The row can overflow the column once the presence badge appears (the sum
    // above is taken while it is still hidden). Its own scrollWidth is the
    // width it really needs, so the last chip is never clipped below the edge.
    row = Math.max(row, brand.scrollWidth);
  } finally {
    if (prev) root.style.setProperty('--sidebar-w', prev);
    else root.style.removeProperty('--sidebar-w');
  }
  // The approval note used to set this floor. It lives in a fixed-width popover
  // now, so it no longer decides how narrow the column may be.
  return Math.max(SIDEBAR_MIN, Math.ceil(row) + chrome);
}

/**
 * The sidebar's width is fixed at the narrowest the column's own content allows.
 *
 * It used to be a drag handle, and that cost more than it looked: the sponsor
 * creative is cropped to the column, so two people with two widths saw two
 * different crops of the same ad. The width now comes from `sidebarMinWidth()` —
 * the longest line the column must show — and nothing in the UI can move it. A
 * saved `prefs.sidebarWidth` from an older build is ignored on purpose.
 */
function applySidebarWidth() {
  const w = Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, sidebarMinWidth())));
  document.documentElement.style.setProperty('--sidebar-w', `${w}px`);
  return w;
}

(function lockSidebarWidth() {
  applySidebarWidth();

  // A late-loading font and a language switch both change the floor, so the
  // column re-measures itself instead of keeping a number that no longer fits.
  // Debounced: each measurement forces two layouts of the whole window, and a
  // drag-resize fires dozens of events a second.
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => applySidebarWidth(), 150);
  });
  document.fonts?.ready.then(() => applySidebarWidth());
})();
el('settingsClose').addEventListener('click', closeSettings);

/* The licence notice the installer must be able to show (MIT condition), and the
   documents the licence points at: terms, privacy notice, the licence itself. One
   delegated handler, because the buttons are a list and a list grows.
   The first-run card offers the same two documents, so it shares the handler. */
for (const button of [
  ...document.querySelectorAll('.about-legal-links .link-btn'),
  ...document.querySelectorAll('.terms-legal-links .link-btn'),
]) {
  button.addEventListener('click', () => {
    const doc = button.dataset.doc;
    if (!doc) return;
    api.openDoc?.(doc).catch(() => {});
  });
}

/* --------------------------- Coarena key --------------------------- */

el('coarenaSave')?.addEventListener('click', async () => {
  const inputEl = el('coarenaKeyInput');
  const button = el('coarenaSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.coarenaSetKey(key);
    if (res?.ok) {
      // Never keep the raw key in the DOM once it is stored.
      if (inputEl) inputEl.value = '';
      coarenaStatus = res.status || null;
      paintCoarenaSettings();
      paintProviderMeter(activeView());
      showNotice(res.unverified ? t('coarenaUnverified') : t('coarenaSaved'));
    } else {
      showNotice(`${t('coarenaSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('coarenaSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('coarenaRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'coarenaRemove',
    title: t('coarenaRemoveTitle'),
    sub: t('coarenaRemoveSub'),
    action: t('coarenaRemove'),
  });
});

el('coarenaGetKey')?.addEventListener('click', () => {
  api.openExternal('https://coarena.ai/developers').catch(() => {});
});

/* The same card carries where to top up: people who like it and run out of credits
   should not have to hunt for the shop that sells them. */
el('coarenaBuy')?.addEventListener('click', () => {
  api.openExternal('https://coarena.ai/account/api').catch(() => {});
});

/* ----------------------------- Zro key ----------------------------- */

el('zroSave')?.addEventListener('click', async () => {
  const inputEl = el('zroKeyInput');
  const button = el('zroSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.zroSetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      zroStatus = res.status || null;
      paintZroSettings();
      paintProviderMeter(activeView());
      showNotice(res.unverified ? t('zroUnverified') : t('zroSaved'));
    } else {
      showNotice(`${t('zroSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('zroSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('zroRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'zroRemove',
    title: t('zroRemoveTitle'),
    sub: t('zroRemoveSub'),
    action: t('zroRemove'),
  });
});

el('zroGetKey')?.addEventListener('click', () => {
  api.openExternal('https://zro.moonmath.ai/api-keys').catch(() => {});
});

el('zroBuy')?.addEventListener('click', () => {
  api.openExternal('https://zro.moonmath.ai/pricing').catch(() => {});
});

/* ---------------------------- NVIDIA key ---------------------------- */

el('nvidiaSave')?.addEventListener('click', async () => {
  const inputEl = el('nvidiaKeyInput');
  const button = el('nvidiaSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.nvidiaSetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      nvidiaStatus = res.status || null;
      paintNvidiaSettings();
      paintProviderMeter(activeView());
      if (res.modelMissing) showNotice(t('nvidiaModelMissing'));
      else showNotice(res.unverified ? t('nvidiaUnverified') : t('nvidiaSaved'));
    } else {
      showNotice(`${t('nvidiaSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('nvidiaSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('nvidiaRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'nvidiaRemove',
    title: t('nvidiaRemoveTitle'),
    sub: t('nvidiaRemoveSub'),
    action: t('nvidiaRemove'),
  });
});

el('nvidiaGetKey')?.addEventListener('click', () => {
  api.openExternal('https://build.nvidia.com/settings/api-keys').catch(() => {});
});

el('nvidiaBuy')?.addEventListener('click', () => {
  api.openExternal('https://build.nvidia.com/pricing').catch(() => {});
});

/* ------------------------- Token Harbor key ------------------------- */

el('tokenharborSave')?.addEventListener('click', async () => {
  const inputEl = el('tokenharborKeyInput');
  const button = el('tokenharborSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.tokenharborSetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      tokenharborStatus = res.status || null;
      paintTokenharborSettings();
      paintProviderMeter(activeView());
      if (res.modelMissing) showNotice(t('tokenharborModelMissing'));
      else showNotice(res.unverified ? t('tokenharborUnverified') : t('tokenharborSaved'));
    } else {
      showNotice(`${t('tokenharborSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('tokenharborSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('tokenharborRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'tokenharborRemove',
    title: t('tokenharborRemoveTitle'),
    sub: t('tokenharborRemoveSub'),
    action: t('tokenharborRemove'),
  });
});

el('tokenharborGetKey')?.addEventListener('click', () => {
  api.openExternal('https://tokenharbor.ai/login?invite=TH-XRW7-TQCX').catch(() => {});
});

el('tokenharborBuy')?.addEventListener('click', () => {
  api.openExternal('https://tokenharbor.ai/pricing').catch(() => {});
});

/* ------------------------- TokenRouter key ------------------------- */

el('tokenrouterSave')?.addEventListener('click', async () => {
  const inputEl = el('tokenrouterKeyInput');
  const button = el('tokenrouterSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.tokenrouterSetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      tokenrouterStatus = res.status || null;
      paintTokenrouterSettings();
      paintProviderMeter(activeView());
      showNotice(res.unverified ? t('tokenrouterUnverified') : t('tokenrouterSaved'));
    } else {
      showNotice(`${t('tokenrouterSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('tokenrouterSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('tokenrouterRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'tokenrouterRemove',
    title: t('tokenrouterRemoveTitle'),
    sub: t('tokenrouterRemoveSub'),
    action: t('tokenrouterRemove'),
  });
});

el('tokenrouterGetKey')?.addEventListener('click', () => {
  api.openExternal('https://tokenrouter.com/console/token').catch(() => {});
});

el('tokenrouterBuy')?.addEventListener('click', () => {
  api.openExternal('https://tokenrouter.com/console/topup').catch(() => {});
});

/* ------------------------- LLM7.io token ------------------------- */

el('llm7Save')?.addEventListener('click', async () => {
  const inputEl = el('llm7KeyInput');
  const button = el('llm7Save');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.llm7SetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      llm7Status = res.status || null;
      paintLlm7Settings();
      paintProviderMeter(activeView());
      showNotice(res.unverified ? t('llm7Unverified') : t('llm7Saved'));
    } else {
      showNotice(`${t('llm7SaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('llm7SaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('llm7Remove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'llm7Remove',
    title: t('llm7RemoveTitle'),
    sub: t('llm7RemoveSub'),
    action: t('llm7Remove'),
  });
});

el('llm7GetKey')?.addEventListener('click', () => {
  // The owner's referral link (2026-12-12): signing up through it credits them.
  api.openExternal('https://dash.llm7.io/?r=4Dv').catch(() => {});
});

el('llm7Buy')?.addEventListener('click', () => {
  api.openExternal('https://dash.llm7.io/').catch(() => {});
});

el('deepseekSave')?.addEventListener('click', async () => {
  const inputEl = el('deepseekKeyInput');
  const button = el('deepseekSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.deepseekSetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      deepseekStatus = res.status || null;
      paintDeepSeekSettings();
      paintProviderMeter(activeView());
      showNotice(res.unverified ? t('deepseekUnverified') : t('deepseekSaved'));
    } else {
      showNotice(`${t('deepseekSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('deepseekSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('deepseekRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'deepseekRemove',
    title: t('deepseekRemoveTitle'),
    sub: t('deepseekRemoveSub'),
    action: t('deepseekRemove'),
  });
});

el('deepseekGetKey')?.addEventListener('click', () => {
  api.openExternal('https://platform.deepseek.com/api_keys').catch(() => {});
});

el('deepseekBuy')?.addEventListener('click', () => {
  api.openExternal('https://platform.deepseek.com/top_up').catch(() => {});
});

el('openaiSave')?.addEventListener('click', async () => {
  const inputEl = el('openaiKeyInput');
  const button = el('openaiSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.openaiSetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      openaiStatus = res.status || null;
      paintOpenaiSettings();
      paintProviderMeter(activeView());
      showNotice(res.unverified ? t('openaiUnverified') : t('openaiSaved'));
    } else {
      showNotice(`${t('openaiSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('openaiSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('openaiRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'openaiRemove',
    title: t('openaiRemoveTitle'),
    sub: t('openaiRemoveSub'),
    action: t('openaiRemove'),
  });
});

el('openaiGetKey')?.addEventListener('click', () => {
  api.openExternal('https://platform.openai.com/api-keys').catch(() => {});
});

el('openaiBuy')?.addEventListener('click', () => {
  api.openExternal('https://platform.openai.com/settings/organization/billing').catch(() => {});
});

/* ------------------------- Claude key ------------------------- */

el('anthropicSave')?.addEventListener('click', async () => {
  const inputEl = el('anthropicKeyInput');
  const button = el('anthropicSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.anthropicSetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      anthropicStatus = res.status || null;
      paintAnthropicSettings();
      paintProviderMeter(activeView());
      showNotice(res.unverified ? t('anthropicUnverified') : t('anthropicSaved'));
    } else {
      showNotice(`${t('anthropicSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('anthropicSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('anthropicRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'anthropicRemove',
    title: t('anthropicRemoveTitle'),
    sub: t('anthropicRemoveSub'),
    action: t('anthropicRemove'),
  });
});

el('anthropicGetKey')?.addEventListener('click', () => {
  api.openExternal('https://platform.claude.com/settings/keys').catch(() => {});
});

el('anthropicBuy')?.addEventListener('click', () => {
  api.openExternal('https://platform.claude.com/settings/billing').catch(() => {});
});

/* ------------------------- Gemini key ------------------------- */


el('zaiSave')?.addEventListener('click', async () => {
  const inputEl = el('zaiKeyInput');
  const button = el('zaiSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.zaiSetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      zaiStatus = res.status || null;
      paintZaiSettings();
      paintProviderMeter(activeView());
      showNotice(res.unverified ? t('zaiUnverified') : t('zaiSaved'));
    } else {
      showNotice(`${t('zaiSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('zaiSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('zaiRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'zaiRemove',
    title: t('zaiRemoveTitle'),
    sub: t('zaiRemoveSub'),
    action: t('zaiRemove'),
  });
});

el('zaiGetKey')?.addEventListener('click', () => {
  api.openExternal('https://z.ai/subscribe?ic=ILPKQMZON6').catch(() => {});
});
el('zaiBuy')?.addEventListener('click', () => {
  api.openExternal('https://z.ai/subscribe?ic=ILPKQMZON6').catch(() => {});
});

el('openrouterSave')?.addEventListener('click', async () => {
  const inputEl = el('openrouterKeyInput');
  const button = el('openrouterSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.openrouterSetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      openrouterStatus = res.status || null;
      paintOpenRouterSettings();
      paintProviderMeter(activeView());
      showNotice(res.unverified ? t('openrouterUnverified') : t('openrouterSaved'));
    } else {
      showNotice(`${t('openrouterSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('openrouterSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('openrouterRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'openrouterRemove',
    title: t('openrouterRemoveTitle'),
    sub: t('openrouterRemoveSub'),
    action: t('openrouterRemove'),
  });
});

el('openrouterGetKey')?.addEventListener('click', () => {
  api.openExternal('https://openrouter.ai/keys').catch(() => {});
});
el('openrouterBuy')?.addEventListener('click', () => {
  api.openExternal('https://openrouter.ai/credits').catch(() => {});
});

el('kiloSave')?.addEventListener('click', async () => {
  const inputEl = el('kiloKeyInput');
  const button = el('kiloSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.kiloSetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      kiloStatus = res.status || null;
      paintKiloSettings();
      paintProviderMeter(activeView());
      showNotice(res.unverified ? t('kiloUnverified') : t('kiloSaved'));
    } else {
      showNotice(`${t('kiloSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('kiloSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('kiloRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'kiloRemove',
    title: t('kiloRemoveTitle'),
    sub: t('kiloRemoveSub'),
    action: t('kiloRemove'),
  });
});

el('kiloGetKey')?.addEventListener('click', () => {
  // The owner's referral link (2026-12-12): signing up through it earns the
  // Kilo Pass bonus described on app.kilo.ai/subscriptions/kilo-pass/refer.
  api.openExternal('https://share.kilo.ai/mzZJQDC').catch(() => {});
});
el('kiloBuy')?.addEventListener('click', () => {
  api.openExternal('https://app.kilo.ai/').catch(() => {});
});

el('cloudflareSave')?.addEventListener('click', async () => {
  const keyEl = el('cloudflareKeyInput');
  const accountEl = el('cloudflareAccountInput');
  const button = el('cloudflareSave');
  const key = (keyEl?.value || '').trim();
  const accountId = (accountEl?.value || '').trim();
  if (!key) {
    showNotice(t('cloudflareKeyMissing'));
    return;
  }

  button.disabled = true;
  try {
    const res = await api.cloudflareSetKey(key, accountId);
    if (res?.ok) {
      if (keyEl) keyEl.value = '';
      if (accountEl) accountEl.value = '';
      cloudflareStatus = res.status || null;
      paintCloudflareSettings();
      paintProviderMeter(activeView());
      showNotice(res.unverified ? t('cloudflareUnverified') : t('cloudflareSaved'));
    } else {
      showNotice(`${t('cloudflareSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(
      `${t('cloudflareSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim()
    );
  } finally {
    button.disabled = false;
  }
});

el('cloudflareRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'cloudflareRemove',
    title: t('cloudflareRemoveTitle'),
    sub: t('cloudflareRemoveSub'),
    action: t('cloudflareRemove'),
  });
});

el('cloudflareGetKey')?.addEventListener('click', () => {
  api.openExternal('https://dash.cloudflare.com/profile/api-tokens').catch(() => {});
});
el('cloudflareBuy')?.addEventListener('click', () => {
  api.openExternal('https://dash.cloudflare.com/').catch(() => {});
});

el('mistralSave')?.addEventListener('click', async () => {
  const inputEl = el('mistralKeyInput');
  const button = el('mistralSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.mistralSetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      mistralStatus = res.status || null;
      paintMistralSettings();
      paintProviderMeter(activeView());
      showNotice(res.unverified ? t('mistralUnverified') : t('mistralSaved'));
    } else {
      showNotice(`${t('mistralSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('mistralSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('mistralRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'mistralRemove',
    title: t('mistralRemoveTitle'),
    sub: t('mistralRemoveSub'),
    action: t('mistralRemove'),
  });
});

el('mistralGetKey')?.addEventListener('click', () => {
  api.openExternal('https://console.mistral.ai/').catch(() => {});
});

el('grokSave')?.addEventListener('click', async () => {
  const inputEl = el('grokKeyInput');
  const button = el('grokSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.grokSetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      grokStatus = res.status || null;
      paintGrokSettings();
      paintProviderMeter(activeView());
      showNotice(
        res.restricted
          ? `${t('grokSaveRestricted')} ${res.detail || ''}`.trim()
          : res.unverified
            ? t('grokUnverified')
            : t('grokSaved')
      );
    } else {
      showNotice(`${t('grokSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('grokSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('grokRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'grokRemove',
    title: t('grokRemoveTitle'),
    sub: t('grokRemoveSub'),
    action: t('grokRemove'),
  });
});

el('grokGetKey')?.addEventListener('click', () => {
  api.openExternal('https://console.x.ai/').catch(() => {});
});

el('pollinationsSave')?.addEventListener('click', async () => {
  const inputEl = el('pollinationsKeyInput');
  const button = el('pollinationsSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.pollinationsSetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      pollinationsStatus = res.status || null;
      paintPollinationsSettings();
      paintProviderMeter(activeView());
      showNotice(res.unverified ? t('pollinationsUnverified') : t('pollinationsSaved'));
    } else {
      showNotice(`${t('pollinationsSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('pollinationsSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('pollinationsRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'pollinationsRemove',
    title: t('pollinationsRemoveTitle'),
    sub: t('pollinationsRemoveSub'),
    action: t('pollinationsRemove'),
  });
});

el('pollinationsGetKey')?.addEventListener('click', () => {
  api.openExternal('https://enter.pollinations.ai/keys').catch(() => {});
});

el('googleSave')?.addEventListener('click', async () => {
  const inputEl = el('googleKeyInput');
  const button = el('googleSave');
  const key = (inputEl?.value || '').trim();
  if (!key) return;

  button.disabled = true;
  try {
    const res = await api.googleSetKey(key);
    if (res?.ok) {
      if (inputEl) inputEl.value = '';
      googleStatus = res.status || null;
      paintGoogleSettings();
      paintProviderMeter(activeView());
      showNotice(res.unverified ? t('googleUnverified') : t('googleSaved'));
    } else {
      showNotice(`${t('googleSaveFailed')} ${res?.error || ''}`.trim());
    }
  } catch (err) {
    showNotice(`${t('googleSaveFailed')} ${err instanceof Error ? err.message : String(err)}`.trim());
  } finally {
    button.disabled = false;
  }
});

el('googleRemove')?.addEventListener('click', () => {
  showConfirmDialog({
    kind: 'googleRemove',
    title: t('googleRemoveTitle'),
    sub: t('googleRemoveSub'),
    action: t('googleRemove'),
  });
});

el('googleGetKey')?.addEventListener('click', () => {
  api.openExternal('https://aistudio.google.com/apikey').catch(() => {});
});

el('googleBuy')?.addEventListener('click', () => {
  api.openExternal('https://aistudio.google.com/apikey').catch(() => {});
});

el('settingsReset').addEventListener('click', async () => {
  const view = activeView();
  const cleared = {};
  for (const kind of Object.keys(settingsData?.folders || {})) cleared[kind] = '';
  await api.setPrefs({ folders: cleared, workspace: view?.cwd, compaction: {} });
  settingsData = await api.getSettings(view?.cwd);
  renderSettings();
});

// ---- updates (GitHub Releases) ----

/**
 * The card that blocks the app when this install is past the update window.
 *
 * `mandatory` is only ever set by counting published releases newer than this
 * build, and it stays false when GitHub cannot be asked — so being offline, or
 * a rate-limited API, never locks anyone out of the app.
 */
function paintForcedUpdate(st) {
  const layer = el('forcedUpdate');
  if (!layer) return;
  // A timer-driven check downloads quietly and says nothing: news about a new
  // version never interrupts someone mid-conversation. The card is reserved for
  // the launch check and for a press of "check now" in Settings.
  const quiet = st?.origin === 'timer';
  const active =
    !quiet &&
    st?.mandatory === true &&
    ['available', 'downloading', 'ready', 'installing'].includes(st?.status);
  layer.hidden = !active;
  if (!active) return;

  const line = el('forcedUpdateLine');
  const btn = el('forcedUpdateBtn');
  const wrap = el('forcedUpdateProgressWrap');
  const bar = el('forcedUpdateBar');
  const pct = el('forcedUpdatePct');

  if (line) {
    const base = Number.isFinite(st.behind)
      ? t('forcedUpdateLine', { n: st.behind })
      : t('forcedUpdateLinePlain');
    // The download comes before the choice here, so the size is part of the
    // sentence rather than something the progress bar has to reveal later.
    const size = st.size ? ` ${t('forcedUpdateSize', { s: st.size })}` : '';
    line.textContent = `${base}${size}`;
  }
  if (wrap) wrap.hidden = st.status !== 'downloading';
  if (st.status === 'downloading') {
    const p = Math.max(0, Math.min(100, Math.round(Number(st.progress) || 0)));
    if (bar) bar.style.width = `${p}%`;
    if (pct) pct.textContent = `${p}%`;
  }
  if (btn) {
    btn.hidden = st.status === 'downloading' || st.status === 'installing';
    btn.disabled = false;
    btn.textContent = st.status === 'ready' ? t('updateInstall') : t('forcedUpdateStart');
    btn.onclick = async () => {
      if (st.status === 'ready') {
        btn.disabled = true;
        await api.installUpdate();
        return;
      }
      btn.disabled = true;
      const res = await api.downloadUpdate();
      btn.disabled = false;
      if (!res?.ok && line) line.textContent = t('updateError', { e: res?.error || '' });
    };
  }
}

function paintUpdate(state) {
  const st = state || {};
  paintForcedUpdate(st);
  const verEl = el('updateVersion');
  const statusEl = el('updateStatus');
  const actionBtn = el('updateActionBtn');
  const checkBtn = el('updateCheckBtn');
  const barWrap = el('updateProgressWrap');
  const barEl = el('updateBar');
  const pctEl = el('updatePct');
  if (!verEl || !statusEl || !actionBtn) return;

  if (st.current) verEl.textContent = `v${st.current}`;
  actionBtn.hidden = true;
  actionBtn.disabled = false;
  actionBtn.onclick = null;
  if (checkBtn) {
    checkBtn.disabled = ['checking', 'downloading', 'ready', 'installing'].includes(st.status);
  }
  if (barWrap) barWrap.hidden = true;

  /** Paint the progress bar; `slow` stretches the fill over the install step. */
  const setBar = (pct, slow) => {
    if (!barWrap || !barEl || !pctEl) return;
    const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    barWrap.hidden = false;
    barEl.style.transition = slow ? 'width 1.9s ease' : 'width .25s ease';
    barEl.style.width = `${p}%`;
    pctEl.textContent = `${p}%`;
  };

  const showAction = (label, handler) => {
    actionBtn.textContent = label;
    actionBtn.hidden = false;
    actionBtn.onclick = handler;
  };

  switch (st.status) {
    case 'checking':
      statusEl.textContent = t('updateChecking');
      break;
    case 'available': {
      // The size is shown before anything is fetched: “181 MB” is the number
      // that decides whether someone updates now or later.
      const size = st.size ? ` · ${t('updateSizeFull', { s: st.size })}` : '';
      statusEl.textContent = t('updateAvailable', { v: st.version || '' }) + size;
      showAction(t('updateDownload'), async () => {
        actionBtn.disabled = true;
        const res = await api.downloadUpdate();
        actionBtn.disabled = false;
        if (!res?.ok) statusEl.textContent = t('updateError', { e: res?.error || '' });
      });
      break;
    }
    case 'downloading':
      // A delta of 6 MB and a full installer of 181 MB must not read the same.
      statusEl.textContent =
        st.got && st.total
          ? t('updateDownloadingBytes', { got: st.got, total: st.total, p: st.progress || 0 })
          : t('updateDownloading', { p: st.progress || 0 });
      setBar(st.progress || 0);
      break;
    case 'latest':
      statusEl.textContent = t('updateLatest');
      break;
    case 'ready': {
      const size = st.size ? ` · ${t('updateReadySize', { s: st.size })}` : '';
      statusEl.textContent = t('updateReady', { v: st.version || '' }) + size;
      setBar(100);
      showAction(t('updateInstall'), async () => {
        actionBtn.disabled = true;
        await api.installUpdate();
      });
      break;
    }
    case 'installing':
      statusEl.textContent = t('updateInstalling');
      // The window is about to disappear for 20-60 s while the installer swaps
      // the .exe. Say so across the whole window, not just in a settings line.
      el('updateOverlay').hidden = false;
      actionBtn.hidden = true;
      if (checkBtn) checkBtn.disabled = true;
      // Start near zero, then let the bar fill just as the app closes so the
      // step reads as "installing" instead of a sudden quit.
      setBar(6);
      setTimeout(() => setBar(100, true), 80);
      break;
    case 'error':
      el('updateOverlay').hidden = true;
      statusEl.textContent = t('updateError', { e: st.error || '' });
      break;
    default:
      statusEl.textContent = st.packaged === false ? t('updateDev') : t('updateIdle');
  }
}

let updateStateCache = null;

async function initUpdates() {
  const checkBtn = el('updateCheckBtn');
  if (!checkBtn) return;
  try {
    updateStateCache = await api.getUpdateState();
  } catch {
    updateStateCache = { status: 'idle', packaged: false };
  }
  paintUpdate(updateStateCache);

  checkBtn.addEventListener('click', async () => {
    paintUpdate({ ...updateStateCache, status: 'checking' });
    const res = await api.checkForUpdates();
    if (!res?.ok) {
      const devBuild = res?.error === 'not-packaged';
      paintUpdate({
        ...updateStateCache,
        status: devBuild ? 'idle' : 'error',
        error: res?.error,
        packaged: res?.packaged,
      });
    }
  });

  // The app relaunches itself after an update and otherwise looks unchanged.
if (typeof api.onAppUpdated === 'function') {
  api.onAppUpdated((p) => {
    showToast({ title: `NTAPI v${p.to}`, body: t('updatedToast', { v: p.to }) });
    // Once, right after the build changed: thank them and put the coffee QR on
    // screen. It is the same image About shows, so nothing new to trust.
    const line = el('updateThanksLine');
    if (line) line.textContent = t('updateThanksLine');
    const layer = el('updateThanks');
    if (layer) layer.hidden = false;
  });
}

el('updateThanksClose')?.addEventListener('click', () => {
  const layer = el('updateThanks');
  if (layer) layer.hidden = true;
});

el('forcedUpdateQuitBtn')?.addEventListener('click', () => api.quitApp());

api.onUpdateStatus?.((s) => {
    updateStateCache = s;
    paintUpdate(s);
  });
}

// ---- presence (online right now) ----

/** "2 online" / "2 คน" — one place so the label follows the language. */
function onlineLabel(n) {
  return lang === 'th' ? `${n.toLocaleString()} คน` : `${n.toLocaleString()} online`;
}

/** Repaint the "online now" pill from a presence snapshot. */
function paintPresence(s) {
  const badge = el('brandOnline');
  if (!badge || !s || !Number.isFinite(s.online)) return;
  badge.dataset.count = String(s.online);
  badge.textContent = onlineLabel(s.online);
  badge.title =
    lang === 'th'
      ? `ออนไลน์ตอนนี้ ${s.online.toLocaleString()} คน`
      : `${s.online.toLocaleString()} online now`;
  badge.hidden = false;
  // The badge is part of the top row's width. Measuring the column before it
  // appears made the row overflow its own padding by a few pixels once it did,
  // so the chips below looked off by that much. Re-measure now that it is real.
  applySidebarWidth();
}

// ---- account panel ----
/**
 * The FreePi row: one status line and a row of buttons, exactly like the keyed
 * providers below it. The account details that used to sit in their own labelled
 * grid (kind, credits, lane, token path) are folded into that one line, so the
 * free lane stops looking more important than the paid ones.
 */
async function renderAccount() {
  const status = el('accountStatus');
  if (!status) return;
  const note = el('accountNote');
  note.hidden = true;

  const st = await api.accountStatus();
  accountData = st;
  // FreePi's tick comes from this answer, so the grid has to be painted again
  // once it arrives — otherwise it stays wrong until the next repaint.
  paintProviderGrid();

  // Reset sessions needs a sign-in: with no token it has nothing to clear.
  const resetBtn = el('accountResetSession');
  if (resetBtn) resetBtn.hidden = !st.hasToken;

  const kind = !st.hasToken ? 'none' : st.guest ? 'guest' : 'member';
  status.replaceChildren();
  const kindSpan = document.createElement('span');
  kindSpan.className = `acct-${kind}`;
  kindSpan.textContent = t(kind === 'none' ? 'acctNone' : kind === 'guest' ? 'acctGuest' : 'acctMember');
  status.appendChild(kindSpan);
  if (st.credits !== null) status.append(` · ${t('accountCredits')} ${st.credits}`);
  if (st.lane) status.append(` · ${t('accountLane')} ${st.lane}`);

  const tokenDisplay = st.hasToken
    ? st.credentialsPath.startsWith(st.home)
      ? `%USERPROFILE%${st.credentialsPath.slice(st.home.length)}`
      : st.credentialsPath
    : t('accountTokenMissing');

  // The token path keeps its place, just as a muted footnote with the full path
  // in the tooltip instead of a row of its own.
  const tokenNote = el('accountTokenNote');
  tokenNote.textContent = t('accountTokenNote');
  tokenNote.title = `${t('accountFile')}: ${tokenDisplay}`;

  const folder = el('accountFolder');
  folder.hidden = !(st.hasToken && st.credentialsDir);

  el('accountSignOut').disabled = !st.hasToken;

  const signInBtn = el('accountSignIn');
  if (signInBtn) signInBtn.textContent = st.hasToken ? t('refreshAccount') : t('signIn');

  if (st.error) {
    note.hidden = false;
    note.textContent = `${t('accountError')}: ${st.error}`;
  }
}

/** After a sign-in, open the most recent chat if the window has no tab yet. */
async function ensureSessionOpen() {
  if (views.size > 0) {
    showNotice(null);
    return true;
  }
  const boot = await api.boot();
  if (!boot.lastCwd) return false;
  try {
    const resumed = await api.resumeRecent(boot.lastCwd);
    applyTabState(resumed.state);
    showNotice(null);
    return true;
  } catch (err) {
    showNotice(errorText(err));
    return false;
  }
}

/** Refresh the account panel and open the most recent chat. */
async function refreshAccountAndOpen() {
  await renderAccount();
  const note = el('accountNote');
  if (note) {
    note.hidden = false;
    note.textContent = t('signedIn');
  }
  const opened = await ensureSessionOpen();
  if (opened) closeSettings();
}

let loginActive = false;

function closeLoginModal() {
  if (loginOverlay) loginOverlay.hidden = true;
  loginActive = false;
}

async function startInAppLogin() {
  if (loginActive) return;
  const res = await api.authStart();
  if (res?.alreadySignedIn) {
    await refreshAccountAndOpen();
    return;
  }
  if (!res?.ok) {
    showNotice(res?.error || t('loginError'));
    return;
  }

  loginActive = true;
  if (loginError) {
    loginError.hidden = true;
    loginError.textContent = '';
  }
  if (loginStatus) loginStatus.hidden = false;
  if (loginStatusText) {
    loginStatusText.textContent = res.browserOpened ? t('loginWaiting') : t('loginOpenHint');
  }
  if (loginCodeEl) loginCodeEl.textContent = res.confirmCode || '----';
  if (loginCopy) loginCopy.textContent = t('loginCopy');
  if (loginOpen) {
    loginOpen.textContent = t('loginOpen');
    loginOpen.disabled = false;
  }
  loginOverlay.hidden = false;
  // Keep the focus on the primary action; focusing Copy gives it a warning-like
  // ring that reads as an error.
  loginOpen?.focus();
}

el('accountSignIn').addEventListener('click', async () => {
  const st = await api.accountStatus();
  if (st.hasToken) {
    await refreshAccountAndOpen();
    return;
  }
  await startInAppLogin();
});

el('accountResetSession')?.addEventListener('click', async () => {
  const res = await api.resetNtapiSession();
  if (!res?.ok) {
    showNotice(t(res?.code === 'signed_out' ? 'resetSessionSignedOut' : 'resetSessionFailed'), 5000);
    return;
  }
  showNotice(t(res.released ? 'resetSessionDone' : 'resetSessionNone'), 5000);
});

loginOpen?.addEventListener('click', async () => {
  if (!loginActive) {
    await startInAppLogin();
    return;
  }
  const res = await api.authOpenBrowser();
  if (res?.ok && loginStatusText) loginStatusText.textContent = t('loginOpened');
});

loginCopy?.addEventListener('click', async () => {
  const res = await api.authCopyCode();
  if (res?.ok) {
    loginCopy.textContent = t('loginCopied');
    setTimeout(() => {
      if (loginCopy) loginCopy.textContent = t('loginCopy');
    }, 1500);
  }
});

loginCancel?.addEventListener('click', async () => {
  await api.authCancel();
  closeLoginModal();
});

loginTerminal?.addEventListener('click', async () => {
  await api.authCancel();
  closeLoginModal();
  const res = await api.accountSignIn();
  if (res?.ok && res.alreadySignedIn) {
    await refreshAccountAndOpen();
    return;
  }
  const note = el('accountNote');
  if (note) {
    note.hidden = false;
    note.textContent = res?.ok ? t('signInOpened') : res?.error || t('loginError');
  }
});

api.onAuthStatus(async (p) => {
  if (!p) return;
  if (p.status === 'pending') {
    if (loginStatusText) {
      loginStatusText.textContent = p.opened ? t('loginOpened') : t('loginWaiting');
    }
    return;
  }
  if (p.status === 'done') {
    closeLoginModal();
    await refreshAccountAndOpen();
    showNotice(t('loginSuccess'));
    return;
  }
  if (p.status === 'error') {
    loginActive = false;
    if (loginStatus) loginStatus.hidden = true;
    if (loginError) {
      loginError.hidden = false;
      loginError.textContent = p.message || t('loginError');
    }
    if (loginOpen) loginOpen.textContent = t('loginRetry');
  }
});

el('accountSignOut').addEventListener('click', () => {
  showConfirmSignOut();
});

// "Open" reveals the folder holding the login token; "Sign in at freepi.ai" is
// the link-style row the other providers use for their key pages.
el('accountFolder')?.addEventListener('click', () => {
  const dir = accountData?.credentialsDir;
  if (dir) api.revealPath(dir);
});
el('accountGetKey')?.addEventListener('click', () => {
  api.openExternal('https://freepi.ai/?ref=3tygm5kd').catch(() => {});
});

el('confirmCancel').addEventListener('click', hideConfirm);

el('confirmDelete').addEventListener('click', async () => {
  const state = confirmState;
  if (!state) return;
  hideConfirm();

  // The two "AI is working" warnings: both need the tab that asked, because the
  // reader may have switched tabs while the dialog was open.
  if (state.kind === 'undoBusy') {
    await undoWhileBusy(state.tabId);
    return;
  }

  if (state.kind === 'fetchAll') {
    startFetchAll();
    return;
  }

  if (state.kind === 'modelBusy') {
    applyModelChoice(state.provider, state.id);
    return;
  }

  if (state.kind === 'system') {
    await setSystemControl(true);
    return;
  }

  if (state.kind === 'clear') {
    await clearSession(state.tabId);
    return;
  }

  if (state.kind === 'llamacppRemove') {
    await llamaCppCall(() => api.llamacppRemove());
    return;
  }

  if (state.kind === 'deleteProfile') {
    const pw = el('accountDeletePw');
    const res = await api.accountDelete(pw && !pw.hidden ? pw.value : '');
    if (res?.ok) {
      showNotice(t('profileDeleteDone'));
      return;
    }
    const msg = el('accountPasswordMsg');
    if (msg) {
      msg.textContent = res?.error === 'invalid-password' ? t('profileDeleteWrongPw') : t('profileDeleteFailed');
      msg.className = 'settings-hint account-msg error';
    }
    if (pw) pw.value = '';
    return;
  }

  if (state.kind === 'signOut') {
    await api.accountSignOut();
    await renderAccount();
    return;
  }

  if (state.kind === 'coarenaRemove') {
    const res = await api.coarenaClearKey();
    if (res?.ok) {
      coarenaStatus = res.status || null;
      paintCoarenaSettings();
      paintProviderMeter(activeView());
      showNotice(t('coarenaRemoved'));
    } else {
      showNotice(`${t('coarenaSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'zroRemove') {
    const res = await api.zroClearKey();
    if (res?.ok) {
      zroStatus = res.status || null;
      paintZroSettings();
      paintProviderMeter(activeView());
      showNotice(t('zroRemoved'));
    } else {
      showNotice(`${t('zroSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'nvidiaRemove') {
    const res = await api.nvidiaClearKey();
    if (res?.ok) {
      nvidiaStatus = res.status || null;
      paintNvidiaSettings();
      paintProviderMeter(activeView());
      showNotice(t('nvidiaRemoved'));
    } else {
      showNotice(`${t('nvidiaSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'tokenharborRemove') {
    const res = await api.tokenharborClearKey();
    if (res?.ok) {
      tokenharborStatus = res.status || null;
      paintTokenharborSettings();
      paintProviderMeter(activeView());
      showNotice(t('tokenharborRemoved'));
    } else {
      showNotice(`${t('tokenharborSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'tokenrouterRemove') {
    const res = await api.tokenrouterClearKey();
    if (res?.ok) {
      tokenrouterStatus = res.status || null;
      paintTokenrouterSettings();
      paintProviderMeter(activeView());
      showNotice(t('tokenrouterRemoved'));
    } else {
      showNotice(`${t('tokenrouterSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'llm7Remove') {
    const res = await api.llm7ClearKey();
    if (res?.ok) {
      llm7Status = res.status || null;
      paintLlm7Settings();
      paintProviderMeter(activeView());
      showNotice(t('llm7Removed'));
    } else {
      showNotice(`${t('llm7SaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'deepseekRemove') {
    const res = await api.deepseekClearKey();
    if (res?.ok) {
      deepseekStatus = res.status || null;
      paintDeepSeekSettings();
      paintProviderMeter(activeView());
      showNotice(t('deepseekRemoved'));
    } else {
      showNotice(`${t('deepseekSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'openaiRemove') {
    const res = await api.openaiClearKey();
    if (res?.ok) {
      openaiStatus = res.status || null;
      paintOpenaiSettings();
      paintProviderMeter(activeView());
      showNotice(t('openaiRemoved'));
    } else {
      showNotice(`${t('openaiSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'anthropicRemove') {
    const res = await api.anthropicClearKey();
    if (res?.ok) {
      anthropicStatus = res.status || null;
      paintAnthropicSettings();
      paintProviderMeter(activeView());
      showNotice(t('anthropicRemoved'));
    } else {
      showNotice(`${t('anthropicSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'googleRemove') {
    const res = await api.googleClearKey();
    if (res?.ok) {
      googleStatus = res.status || null;
      paintGoogleSettings();
      paintProviderMeter(activeView());
      showNotice(t('googleRemoved'));
    } else {
      showNotice(`${t('googleSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'zaiRemove') {
    const res = await api.zaiClearKey();
    if (res?.ok) {
      zaiStatus = res.status || null;
      paintZaiSettings();
      paintProviderMeter(activeView());
      showNotice(t('zaiRemoved'));
    } else {
      showNotice(`${t('zaiSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'openrouterRemove') {
    const res = await api.openrouterClearKey();
    if (res?.ok) {
      openrouterStatus = res.status || null;
      paintOpenRouterSettings();
      paintProviderMeter(activeView());
      showNotice(t('openrouterRemoved'));
    } else {
      showNotice(`${t('openrouterSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'kiloRemove') {
    const res = await api.kiloClearKey();
    if (res?.ok) {
      kiloStatus = res.status || null;
      paintKiloSettings();
      paintProviderMeter(activeView());
      showNotice(t('kiloRemoved'));
    } else {
      showNotice(`${t('kiloSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'cloudflareRemove') {
    const res = await api.cloudflareClearKey();
    if (res?.ok) {
      cloudflareStatus = res.status || null;
      paintCloudflareSettings();
      paintProviderMeter(activeView());
      showNotice(t('cloudflareRemoved'));
    } else {
      showNotice(`${t('cloudflareSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'mistralRemove') {
    const res = await api.mistralClearKey();
    if (res?.ok) {
      mistralStatus = res.status || null;
      paintMistralSettings();
      paintProviderMeter(activeView());
      showNotice(t('mistralRemoved'));
    } else {
      showNotice(`${t('mistralSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'grokRemove') {
    const res = await api.grokClearKey();
    if (res?.ok) {
      grokStatus = res.status || null;
      paintGrokSettings();
      paintProviderMeter(activeView());
      showNotice(t('grokRemoved'));
    } else {
      showNotice(`${t('grokSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }

  if (state.kind === 'pollinationsRemove') {
    const res = await api.pollinationsClearKey();
    if (res?.ok) {
      pollinationsStatus = res.status || null;
      paintPollinationsSettings();
      paintProviderMeter(activeView());
      showNotice(t('pollinationsRemoved'));
    } else {
      showNotice(`${t('pollinationsSaveFailed')} ${res?.error || ''}`.trim());
    }
    return;
  }


  const res = await api.deleteSession(state.cwd, state.session.path);
  if (!res?.ok) {
    showNotice(t('deleteFailed', { error: res?.error || t('unknownError') }));
    return;
  }

  // If the deleted session had a tab open, drop it from the UI.
  for (const [tabId, view] of [...views.entries()]) {
    if (view.sessionId === state.session.id) {
      views.delete(tabId);
      if (activeTabId === tabId) {
        // The deleted chat's composer goes with it, and activeTabId keeps pointing
        // at it so applyTabState restores the next chat's own composer.
        pendingImages = [];
        input.value = '';
        updateSendState();
        renderAttachments();
        const next = res.activeTabId || [...views.keys()][0] || null;
        if (next) await activateTabDirect(next);
        else {
          activeTabId = null;
          renderActiveTab();
        }
      }
    }
  }

  showNotice(t('deletedFromDisk'));

  // The chat is gone, so its pin/colour has nothing left to mark.
  const deletedKey = sessionMarkKey(state.session.path);
  if (deletedKey) sessionMarksLocal.delete(deletedKey);

  const active = activeView();
  await renderSessions(active?.cwd || state.cwd);
});

/* ---------------------------- attachments ---------------------------- */

function renderAttachments() {
  attachBar.innerHTML = '';
  if (!pendingImages.length) {
    attachBar.hidden = true;
    updateSendState();
    return;
  }
  attachBar.hidden = false;
  pendingImages.forEach((att, i) => {
    const box = document.createElement('div');
    box.className = 'attachment' + (att.kind === 'file' ? ' file' : '');

    if (att.kind === 'file') {
      const icon = document.createElement('div');
      icon.className = 'file-icon';
      const ext = (att.name.split('.').pop() || 'file').slice(0, 4).toUpperCase();
      icon.textContent = ext;
      box.appendChild(icon);
      box.title = att.path;
      const label = document.createElement('div');
      label.className = 'file-name';
      label.textContent = att.name;
      box.appendChild(label);
    } else {
      const thumb = document.createElement('img');
      thumb.src = att.dataUri;
      thumb.title = att.name || 'image';
      box.appendChild(thumb);
    }

    const rm = document.createElement('button');
    rm.textContent = '×';
    rm.title = t('removeTitle');
    rm.addEventListener('click', () => {
      pendingImages.splice(i, 1);
      renderAttachments();
    });
    box.appendChild(rm);
    attachBar.appendChild(box);
  });
  updateSendState();
}

function updateSendState() {
  const view = activeView();
  sendBtn.disabled = Boolean(view?.busy) || Boolean(view?.compacting) || (!input.value.trim() && pendingImages.length === 0);
}

/**
 * Attachments come in two kinds:
 *   image → base64 data URI, saved to the workspace and viewed via look_at_image
 *   file  → just the path, so the agent can use its own read/grep tools on it
 * Dropped paths only work inside Electron's renderer when the file comes from the
 * OS; the path is available on `file.path` (Electron adds it).
 *
 * Only the raster formats the model can actually open are inlined. An SVG, a
 * video or anything with no type of its own goes by path — that is the whole
 * point of dropping a .mp4 in: the agent opens it with its own tools instead of
 * the app trying to draw it.
 */
const INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp']);

async function addAttachmentsFromFiles(files) {
  for (const file of files) {
    if (INLINE_IMAGE_TYPES.has(file.type)) {
      const dataUri = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
      });
      if (!dataUri) continue;
      pendingImages.push({ kind: 'image', dataUri, mimeType: file.type, name: file.name });
      continue;
    }

    // Non-image: resolve the real path through the preload (File.path is gone in Electron 32+).
    const fullPath = api.pathForFile(file);
    if (!fullPath) {
      showNotice(t('attachPathFailed', { name: file.name }));
      continue;
    }
    pendingImages.push({
      kind: 'file',
      path: fullPath,
      name: file.name,
      bytes: file.size,
    });
  }
  renderAttachments();
}

/* ---------------------------- image viewer --------------------------- */

/**
 * One picture, opened on top of the chat instead of in another program.
 *
 * Three ways out, because none of them is guessable on its own: the × in the
 * corner, a click anywhere that is not the picture, and Escape.
 */
const imageViewer = el('imageViewer');
const imageViewerImg = el('imageViewerImg');
const imageViewerCaption = el('imageViewerCaption');
const imageViewerClose = el('imageViewerClose');
/** The control to hand focus back to when the picture closes. */
let viewerReturnFocus = null;

function openImageViewer(src, caption = '') {
  if (!src || !imageViewer) return;
  viewerReturnFocus = document.activeElement;
  imageViewer.setAttribute('aria-label', t('imageViewerLabel'));
  imageViewerClose?.setAttribute('aria-label', t('imageViewerClose'));
  imageViewerImg.src = src;
  imageViewerImg.alt = caption || '';
  imageViewerCaption.textContent = caption || '';
  imageViewerCaption.hidden = !caption;
  imageViewer.hidden = false;
  // Focus lands on the close button: the picture is a dialog, and a dialog that
  // leaves focus behind it is one you can only leave with a mouse.
  imageViewerClose?.focus();
}

/**
 * Show a picture the reply named, here instead of in another program.
 *
 * The menu could already hand the file to the desktop's own viewer, which meant
 * leaving the app to look at a screenshot the agent had just mentioned
 * (2026-12-01).
 */
async function showImageHere(cwd, p) {
  const shown = await api.readImage(cwd, p).catch(() => null);
  if (!shown?.ok) return false;
  openImageViewer(shown.dataUri, p);
  return true;
}

function closeImageViewer() {
  if (!imageViewer || imageViewer.hidden) return;
  imageViewer.hidden = true;
  // Drop the data URI: a full-size screenshot is megabytes, and keeping it after
  // the picture is gone holds that memory for the rest of the session.
  imageViewerImg.removeAttribute('src');
  imageViewerCaption.textContent = '';
  const back = viewerReturnFocus;
  viewerReturnFocus = null;
  if (back && typeof back.focus === 'function' && document.contains(back)) back.focus();
}

imageViewerClose?.addEventListener('click', closeImageViewer);

// Anywhere that is not the picture closes it: the dimmed space around it, the
// caption, the padding. The picture itself stays.
imageViewer?.addEventListener('click', (e) => {
  if (e.target === imageViewerImg) return;
  closeImageViewer();
});

document.addEventListener(
  'keydown',
  (e) => {
    if (!imageViewer || imageViewer.hidden) return;
    if (e.key !== 'Escape' && e.key !== 'Esc') return;
    // Capture phase, so the chat's own Escape handlers do not also act on the
    // keypress that was meant to close the picture.
    e.preventDefault();
    e.stopPropagation();
    closeImageViewer();
  },
  true
);

/**
 * Any picture in the transcript or the composer opens the viewer.
 *
 * Delegated rather than attached per image: thumbnails are created in five
 * places — a message being sent, a replayed message, a tool result, an image a
 * message mentions by path, and the pending attachment strip — and the one that
 * was forgotten is exactly the one that does nothing when clicked.
 */
document.addEventListener('click', (e) => {
  const target = e.target;
  if (!target || target.tagName !== 'IMG') return;
  if (target.id === 'imageViewerImg') return;
  if (!target.closest('#transcript, #attachments')) return;
  const src = target.currentSrc || target.src;
  if (!src) return;
  e.preventDefault();
  openImageViewer(src, target.title || target.alt || '');
});

/* --------------------------- jump to newest --------------------------- */

/**
 * The reader decides when to follow new output.
 *
 * Two things happen here: the button appears and disappears as you scroll, and a
 * click puts you back at the newest message. The jump is instant: an animated
 * glide across a chat that is thousands of pixels long reads as wasted motion,
 * and the same scroll event that a programmatic jump fires hides the button, so
 * no timer is needed and nothing can race.
 */
jumpToBottom?.addEventListener('click', () => {
  // The smooth scroll fires many scroll events on the way down. None of them means
  // the reader moved, so the follow state is held until it lands.
  jumpingToBottom = true;
  scrollToBottom(true);
  const settle = () => {
    jumpingToBottom = false;
    syncFollow();
    transcript.removeEventListener('scrollend', settle);
  };
  transcript.addEventListener('scrollend', settle, { once: true });
  // Fallback for engines without scrollend, and for a click when the transcript
  // is already at the bottom (no scroll event is going to arrive at all).
  setTimeout(() => {
    if (!jumpingToBottom) return;
    jumpingToBottom = false;
    syncFollow();
  }, 420);
});

transcript.addEventListener('scroll', syncFollow, { passive: true });
// A real gesture means the reader is taking over, so a forced jump stops fighting
// them. Passive: none of these handlers change the event.
for (const ev of ['wheel', 'touchmove', 'pointerdown']) {
  transcript.addEventListener(ev, releaseBottomHold, { passive: true });
}
transcript.addEventListener('keydown', releaseBottomHold);

// A resize can make the transcript short enough that there is nothing below to
// jump to, so the button has to be re-checked rather than left showing.
window.addEventListener('resize', syncJumpToBottom);

/* ------------------------------ actions ------------------------------ */

/**
 * The sponsor strip at the floor of the sidebar.
 *
 * Everything about it — who it is, where it goes, and which creative to show —
 * belongs to the main process, which reads the live feed. The renderer paints
 * what it is handed and asks for one creative at a time, so eight sponsors never
 * mean eight downloads before the window is usable.
 */
let sponsorTimer = null;
let sponsorSlotIndex = 0;

/*
 * Sound is off until the reader asks for it.
 *
 * A clip that starts talking by itself is the fastest way to be uninstalled, and
 * Chromium refuses to autoplay with audio anyway — so the default has to be
 * muted, and unmuting has to be a click. The choice is remembered for the
 * session and re-applied on every rotation, because each slot builds a fresh
 * <video> element.
 */
let sponsorSoundOn = false;
// id -> { type, url, poster }. The address is kept once fetched: rotating back to
// a slot that was already shown must not hit the network again. The bytes stay on
// disk — a creative is streamed over `ntapi-sponsor://`, never held as base64.
const sponsorMediaCache = new Map();
const sponsorMediaPending = new Map();

function sponsorPrefersReducedMotion() {
  try {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

async function initSponsor() {
  try {
    const cfg = await api.sponsorGet();
    sponsor = cfg && cfg.enabled ? cfg : null;
  } catch {
    sponsor = null;
  }
  sponsorSlotIndex = 0;
  paintSponsor();
  scheduleSponsorRotation();
}

/**
 * A publish landed after the window had already drawn the cached strip.
 *
 * The bytes go too: the main process emptied its media folder on a change, and a
 * slot keeps its id across publishes while the file behind it is replaced — so a
 * kept data URL would be yesterday's picture under today's caption.
 */
function reloadSponsor() {
  sponsorMediaCache.clear();
  sponsorMediaPending.clear();
  initSponsor();
}

function sponsorMediaFor(id) {
  if (sponsorMediaCache.has(id)) return Promise.resolve(sponsorMediaCache.get(id));
  if (sponsorMediaPending.has(id)) return sponsorMediaPending.get(id);
  const pending = api
    .sponsorMedia(id)
    .then((res) => {
      const value = res && res.ok ? { type: res.type, url: res.url, poster: res.poster || '' } : null;
      if (value) sponsorMediaCache.set(id, value);
      return value;
    })
    .catch(() => null)
    .finally(() => sponsorMediaPending.delete(id));
  sponsorMediaPending.set(id, pending);
  return pending;
}

/**
 * A sponsor's creative fills a 2:1 box whatever shape it arrives in — the frame
 * is fixed, so a square logo and a wide banner read as the same size of ad.
 */
function sponsorCreative(slot, value) {
  const alt = (slot.media && slot.media.alt) || (slot.text.th && slot.text.th.title) || 'Sponsor';
  const reduced = sponsorPrefersReducedMotion();

  if (value.type === 'video') {
    // Reduced motion gets the still frame, never a loop. That also means a user
    // who asked for less motion downloads 40KB of poster instead of a video.
    if (reduced && value.poster) {
      const still = document.createElement('img');
      still.src = value.poster;
      still.alt = alt;
      still.decoding = 'async';
      return still;
    }
    const video = document.createElement('video');
    video.src = value.url;
    if (value.poster) video.poster = value.poster;
    // Muted unless the reader turned sound on: an unmuted clip cannot autoplay,
    // and a banner that talks to a room is not decoration.
    video.muted = !sponsorSoundOn;
    video.loop = true;
    video.autoplay = !reduced;
    video.playsInline = true;
    if (!sponsorSoundOn) video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('aria-label', alt);
    return video;
  }

  const img = document.createElement('img');
  img.src = value.url;
  img.alt = alt;
  img.loading = 'lazy';
  img.decoding = 'async';
  return img;
}

/**
 * The creative, wrapped in a frame shaped like the creative itself.
 *
 * Drawing every sponsor into one band cropped whatever did not match it: a 1:1
 * image in a 4:5 band lost its left and right edges, and that is where a sponsor
 * puts its wording, so the words vanished. The publisher's own preview frames
 * each creative at its own ratio — this makes the strip agree with it.
 *
 * The band takes the shape of the creative that is on screen right now — not the
 * tallest shape in the feed. Reserving the tallest left a hole under a smaller
 * banner: the strip's top edge stayed high and the copy drifted away from the
 * creative. Following the slot keeps the divider and the label attached to it.
 */
function sponsorMediaNode(slot, value) {
  const frame = document.createElement('span');
  frame.className = 'sponsor-frame';
  frame.style.setProperty('--slot-r', String(sponsorRatio(slot)));
  frame.appendChild(sponsorCreative(slot, value));
  return frame;
}

/**
 * A clip is paused whenever the strip cannot be seen or is not being read: a
 * banner that keeps decoding frames behind a minimised window is a battery leak
 * with no audience.
 */
function syncSponsorPlayback() {
  const host = el('sponsorMedia');
  const video = host && host.querySelector('video');
  if (!video) return;
  const visible = !document.hidden && document.hasFocus() && !sponsorPrefersReducedMotion();
  if (visible) video.play().catch(() => {});
  else video.pause();
}

/**
 * Width per height for each published frame, mirrored from the publisher.
 * A slot without a ratio — an older feed, or the bundled fallback — is 2:1.
 */
const SPONSOR_RATIOS = { '2:1': 2, '16:9': 16 / 9, '1:1': 1, '4:5': 4 / 5, '9:16': 9 / 16 };

/**
 * Width per height. A custom frame the publisher allowed is parsed from its
 * own `w:h`; anything unreadable falls back to 2:1 so the band can never be
 * sized by NaN.
 */
function sponsorRatio(slot) {
  const name = slot && slot.media ? slot.media.ratio : '';
  const known = SPONSOR_RATIOS[name];
  if (known > 0) return known;
  const match = /^(\d{1,3}):(\d{1,3})$/.exec(String(name || ''));
  if (match) {
    const w = Number(match[1]);
    const h = Number(match[2]);
    if (w > 0 && h > 0) return w / h;
  }
  return 2;
}

function paintSponsorMedia(slot) {
  const host = el('sponsorMedia');
  if (!host) return;
  /*
   * One band, one shape: the shape of the creative this slot carries.
   *
   * The band used to reserve the tallest ratio in the whole feed so the column
   * would never jump between slots. The cost was visible on the strip itself:
   * after a tall creative rotated away to a smaller one, the band kept the tall
   * slot's height, so the divider above the strip stayed up where the tall banner
   * had put it and the remaining space fell between the creative and its label.
   * The user's report — "the divider does not come back down" and "the banner
   * does not sit near ผู้สนับสนุน" — is exactly that leftover.
   *
   * Measured from the slot, not from the feed, and set before any byte arrives so
   * the band still holds its height while the creative downloads.
   */
  const own = slot && slot.media ? sponsorRatio(slot) : 2;
  host.style.aspectRatio = String(own);
  // The stylesheet caps the band by width: without this number it cannot know how
  // tall the frame wants to be, and a 9:16 clip was squashed into a 2:1 band.
  host.style.setProperty('--sponsor-r', String(own));
  host.replaceChildren();
  const hasMedia = Boolean(slot && slot.media);
  host.hidden = !hasMedia;
  if (!hasMedia) return;

  const known = sponsorMediaCache.get(slot.id);
  if (known) {
    host.appendChild(sponsorMediaNode(slot, known));
    syncSponsorPlayback();
    return;
  }

  host.classList.add('is-loading');
  sponsorMediaFor(slot.id).then((value) => {
    host.classList.remove('is-loading');
    // The rotation may have moved on while this was in flight; painting now
    // would put the previous sponsor over the current one's text.
    const current = sponsor && sponsor.slots && sponsor.slots[sponsorSlotIndex];
    if (!value || !current || current.id !== slot.id) return;
    host.replaceChildren(sponsorMediaNode(slot, value));
    syncSponsorPlayback();
  });
}

function paintSponsor() {
  const wrap = el('sponsorSlot');
  if (!wrap) return;
  const slot = sponsor && sponsor.slots ? sponsor.slots[sponsorSlotIndex] : null;
  const text = slot && (slot.text?.[lang] || slot.text?.th);
  if (!slot || !text) {
    wrap.hidden = true;
    return;
  }
  el('sponsorLabel').textContent = text.label;
  el('sponsorText').textContent = text.title;
  const card = el('sponsorCard');
  const hasUrl = Boolean(slot.url);
  // The arrow after the text is CSS decoration, so the accessible name has to be
  // spelled out here or it would be announced as "greater than". A sponsor with
  // no url is shown but is not a link, so the accessible name never promises a
  // page will open and the tooltip stays empty.
  card.setAttribute('aria-label', `${text.label}: ${text.title}`);
  card.title = hasUrl ? slot.url : '';
  card.classList.toggle('no-link', !hasUrl);
  wrap.hidden = false;
  paintSponsorMedia(slot);
  updateSponsorSoundButton(slot);
}

/**
 * The sound switch is only meaningful for a clip, so it is not drawn at all for
 * an image. `aria-pressed` carries the state, because a speaker glyph alone reads
 * as "sound is on" whichever way it points.
 */
function updateSponsorSoundButton(slot) {
  const btn = el('sponsorSound');
  if (!btn) return;
  const isVideo = Boolean(slot && slot.media && slot.media.type === 'video');
  btn.hidden = !isVideo;
  if (!isVideo) return;
  const label = sponsorSoundOn ? t('sponsorSoundOff') : t('sponsorSoundOn');
  btn.setAttribute('aria-pressed', sponsorSoundOn ? 'true' : 'false');
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.textContent = sponsorSoundOn ? '\u{1F50A}' : '\u{1F507}';
}

/**
 * Pushes the current choice into whatever clip is on screen, and into the button.
 * Called by the switch itself and, indirectly, by every repaint.
 */
function applySponsorSound() {
  const host = el('sponsorMedia');
  const video = host && host.querySelector('video');
  if (video) {
    video.muted = !sponsorSoundOn;
    if (sponsorSoundOn) {
      video.removeAttribute('muted');
      // The click is the user gesture Chromium wants before audio may play.
      video.play().catch(() => {});
    } else {
      video.setAttribute('muted', '');
    }
  }
  const slot = sponsor && sponsor.slots ? sponsor.slots[sponsorSlotIndex] : null;
  updateSponsorSoundButton(slot);
}

/**
 * Rotation is a timer over the feed's own interval; one slot means no timer at
 * all. It does not advance while the window is hidden — coming back to a window
 * should show the sponsor that was on screen, not a random one.
 */
function scheduleSponsorRotation() {
  if (sponsorTimer) {
    clearInterval(sponsorTimer);
    sponsorTimer = null;
  }
  if (!sponsor || !Array.isArray(sponsor.slots) || sponsor.slots.length < 2) return;
  const seconds = Math.max(5, Number(sponsor.rotateSeconds) || 15);
  sponsorTimer = setInterval(() => {
    if (!sponsor || document.hidden) return;
    sponsorSlotIndex = (sponsorSlotIndex + 1) % sponsor.slots.length;
    paintSponsor();
  }, seconds * 1000);
}

el('sponsorCard').addEventListener('click', () => {
  const slot = sponsor && sponsor.slots ? sponsor.slots[sponsorSlotIndex] : null;
  if (!slot || !slot.url) return;
  api.sponsorClick(slot.id).catch(() => {});
});

el('sponsorSound').addEventListener('click', (event) => {
  // The card underneath is the link to the sponsor: a click on the switch must
  // not also open a browser window.
  event.preventDefault();
  event.stopPropagation();
  sponsorSoundOn = !sponsorSoundOn;
  applySponsorSound();
});

document.addEventListener('visibilitychange', syncSponsorPlayback);
window.addEventListener('focus', syncSponsorPlayback);
window.addEventListener('blur', syncSponsorPlayback);

/*
 * The date printed at the top of TERMS.md and PRIVACY.md ("ปรับปรุงล่าสุด").
 * Storing it in prefs after someone accepts is what turns "we changed the
 * wording" into a reason to ask again — and keeps anything else from asking
 * twice. Change this string in the same commit as the documents' date line;
 * `selftest-legal-docs.js` fails if the two disagree.
 */
const TERMS_VERSION = '2026-12-01';

function termsAccepted() {
  return appPrefs?.termsAccepted === TERMS_VERSION;
}

function showTerms() {
  const overlay = el('termsOverlay');
  if (!overlay) return;
  overlay.hidden = false;
  paintTermsLang();
  el('termsAccept')?.focus();
}

/**
 * Mark which language the terms card is showing.
 *
 * The card can be the very first thing a new install paints, so its wording has
 * to be switchable without leaving it — the title-bar switch is behind it.
 */
function paintTermsLang() {
  const th = el('termsLangTh');
  const en = el('termsLangEn');
  if (th) th.setAttribute('aria-pressed', String(lang === 'th'));
  if (en) en.setAttribute('aria-pressed', String(lang === 'en'));
}

el('termsLangTh')?.addEventListener('click', () => setLanguage('th'));
el('termsLangEn')?.addEventListener('click', () => setLanguage('en'));

function acceptTerms() {
  const overlay = el('termsOverlay');
  if (overlay) overlay.hidden = true;
  // Only the date may be written, and only one the main process will accept.
  api.setPrefs({ termsAccepted: TERMS_VERSION }).catch(() => {});
  // The first-run guide measures real controls, so it must not start while
  // this card is still covering them.
  maybeShowGuide();
}

el('termsAccept')?.addEventListener('click', acceptTerms);

/*
 * Refusing is a real answer, so it has a real effect: the program closes.
 * Nothing was accepted, so nothing behind the card has a reason to stay open —
 * the presence timer included. Both buttons are disarmed so a second click
 * cannot race the quit.
 */
el('termsDecline')?.addEventListener('click', () => {
  for (const id of ['termsAccept', 'termsDecline']) {
    const button = el(id);
    if (button) button.disabled = true;
  }
  api.quitApp?.().catch(() => {});
});

/* --------------------------- chat background --------------------------- */

/** Draw the picture the user chose behind the chat, or take it away. */
function applyChatBackground(background) {
  const url = background && background.dataUri ? `url("${background.dataUri}")` : 'none';
  const on = url !== 'none';
  document.documentElement.style.setProperty('--chat-bg', url);
  document.documentElement.classList.toggle('has-chat-bg', on);
  const preview = el('chatBgPreview');
  if (preview) {
    preview.hidden = !on;
    if (on) preview.src = background.dataUri;
    else preview.removeAttribute('src');
  }
  const clear = el('chatBgClear');
  if (clear) clear.hidden = !on;
}

/** A picture is a preference: a refusal here must never break the window. */
async function pickChatBackground() {
  let res = null;
  try {
    res = await api.pickChatBackground();
  } catch {}
  if (!res || res.canceled) return;
  if (res.error) {
    const key =
      res.error === 'size' ? 'backgroundTooBig' : res.error === 'type' ? 'backgroundUnsupported' : 'backgroundFailed';
    showToast({ title: t('chatBackground'), body: t(key) });
    return;
  }
  applyChatBackground(res.background);
  showToast({ title: t('chatBackground'), body: t('backgroundSet') });
}

async function clearChatBackground() {
  try {
    await api.clearChatBackground();
  } catch {}
  applyChatBackground(null);
  showToast({ title: t('chatBackground'), body: t('backgroundRemoved') });
}

/**
 * The window's decorations: which providers have a key, how many people are
 * online, and the sponsor strip.
 *
 * Kept together so `boot()` can queue them behind the first conversation instead
 * of ahead of it — see the comment at the call site.
 */
function paintProviderStatuses() {
  refreshCoarenaStatus().catch(() => {});
  refreshZroStatus().catch(() => {});
  refreshNvidiaStatus().catch(() => {});
  refreshTokenharborStatus().catch(() => {});
  refreshLlm7Status().catch(() => {});
  refreshDeepSeekStatus().catch(() => {});
  refreshOpenaiStatus().catch(() => {});
  refreshAnthropicStatus().catch(() => {});
  refreshGoogleStatus().catch(() => {});
  warnUnreadableKeys().catch(() => {});
  api.getPresence().then(paintPresence).catch(() => {});
  initSponsor();
  if (typeof api.onSponsorChanged === 'function') api.onSponsorChanged(reloadSponsor);
}

async function boot() {
  const bootT0 = performance.now();
  const bootMark = (label) => {
    try {
      api.uiLog?.(`[boot] ${label} (${Math.round(performance.now() - bootT0)}ms)`);
    } catch {}
  };
  bootMark('boot() start');
  const info = await api.boot();
  bootMark('prefs ready');
  appPrefs = info.prefs || info;
  profile = info.profile || {};
  localAccount = info.account || null;
  if (info.lang) lang = info.lang === 'th' ? 'th' : 'en';
  // The attribute is already set by theme-boot.js before the first paint; this
  // keeps the in-memory copy and the button in step with it. Re-applying the same
  // theme is a no-op, so a boot after theme-boot.js does not flash.
  theme = info.theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  paintThemeButton();
  await initProfile();
  applyChatBackground(info.chatBackground);
  if (typeof refreshBrowserStatus === 'function') refreshBrowserStatus();
  applyLanguage();
  // Before anything else: the terms are shown, not just linked. A person who
  // has already accepted this exact wording never sees it again.
  if (!termsAccepted()) showTerms();
  loadProfile();
  initUpdates();
  api.onPresence(paintPresence);
  applySidebarWidth();
  if (info.lastCwd) {
    lastWorkspace = info.lastCwd;
    paintWorkspaceChip(info.lastCwd);
  }
  /*
   * The list first, the conversation second.
   *
   * `renderSessions()` used to run only from `applyTabState`, which happens after
   * the remembered tab has been rebuilt in the main process — its history read,
   * its providers registered, the bridge started. On a big history or a data
   * root on the other side of a VM that is seconds of empty sidebar while a list
   * that costs ~50 ms is already sitting there. The list does not depend on the
   * tab, so it is painted here and the restore below may take as long as it
   * takes; `applyTabState` repaints the same rows when the tab lands.
   */
  if (lastWorkspace) renderSessions(lastWorkspace);
  api.getApprovalMode().then(applyApprovalMode).catch(() => {});
  /*
   * The decorations come last, and on the next tick.
   *
   * Every one of these is a round trip into the main process, and the status
   * reads look at the credential store (two of them go to the network). Firing
   * them at the top of `boot()` put them in front of the conversation the user is
   * actually waiting for, one IPC message at a time. Timed out of the way like
   * this, the tab request is already in flight before they are sent
   * (2026-11-27: "still feels sluggish").
   */
  setTimeout(paintProviderStatuses, 0);

  if (info.openTabs?.length) {
    // While the tabs are being restored every one of them passes through
    // `applyTabState`, so writing "this is the active conversation" here would
    // end up naming whichever tab happened to be restored last. The remembered
    // one is chosen once, below.
    restoringTabs = true;
    // One tab per session file: the same conversation opened twice would be
    // written to by two agents. Cap the restore to the account's session limit
    // as well — the extra sessions stay on disk and open from the list.
    const seen = new Set();
    let restored = 0;
    const wantedTabs = [];
    for (const t of info.openTabs) {
      const key = t.sessionFile || `${t.cwd}::${t.tabId}`;
      if (seen.has(key) || restored >= MAX_RESTORED_TABS) continue;
      seen.add(key);
      wantedTabs.push(t);
      restored += 1;
    }
    /*
     * The remembered conversation first, everything else after the window is up.
     *
     * Opening all of them together (the previous fix) already removed the sum of
     * the waits, but the window still could not appear until the last of the
     * four session builds had finished — a blank app for several seconds. The
     * one tab the user is looking at is built now; the others are queued behind
     * the splash (2026-11-26).
     */
    const remembered = typeof info.prefs?.activeSession === 'string' ? info.prefs.activeSession : '';
    const order = [...wantedTabs].sort((a, b) => {
      const aFirst = a.sessionFile === remembered ? 0 : 1;
      const bFirst = b.sessionFile === remembered ? 0 : 1;
      return aFirst - bFirst;
    });
    let firstOk = false;
    for (const t of order) {
      if (firstOk) {
        pendingRestoreTabs.push(t);
        continue;
      }
      try {
        const res = await api.openTab({ cwd: t.cwd, sessionId: t.sessionFile || undefined, restore: true });
        // Apply the state we were handed. Creating an empty view here threw the
        // state away, so after a reload the window showed a blank tab until
        // the next event happened to refresh it.
        // No paint yet: the remembered tab is activated once, below.
        applyTabState(res.state, { show: false });
        firstOk = true;
      } catch {}
    }
    restoringTabs = false;
    bootMark(`tabs restored (${views.size} views)`);
  }

  // Which conversation the window was on when it was closed. Read before any
  // tab is activated, because activating one overwrites it.
  const wanted = typeof info.prefs?.activeSession === 'string' ? info.prefs.activeSession : '';

  if (views.size === 0 && info.lastCwd) {
    statusHint.textContent = t('restoring');
    try {
      const resumed = await api.resumeRecent(info.lastCwd);
      applyTabState(resumed.state);
      return;
    } catch (err) {
      // Most common cause: no credentials and guest access is disabled, so tell
      // the user to sign in instead of leaving an empty window with no reason.
      showNotice(errorText(err));
    }
  }

  const tabs = await api.listTabs();
  const targetTab = tabs.length ? pickRestoreTarget(tabs, wanted) : null;
  if (targetTab) {
    // Reopen on the conversation the window was on, not on the first tab in the
    // list: with two chats open, closing the app kept jumping back to the other
    // one.
    await activateTabDirect(targetTab.tabId);
  } else {
    statusHint.textContent = info.lastCwd
      ? t('readyHint')
      : t('chooseToBegin');
    renderActiveTab();
  }

  // Last thing in boot: the guide points at real controls, so it must not open
  // while the first tab is still painting over them.
  maybeShowGuide();

  // The other conversations, once this one is on screen and the splash is gone.
  if (pendingRestoreTabs.length) setTimeout(restorePendingTabs, 700);
}

/** Build the restored tabs that were not the remembered one, without painting. */
async function restorePendingTabs() {
  const queue = pendingRestoreTabs;
  pendingRestoreTabs = [];
  const wasRestoring = restoringTabs;
  restoringTabs = true;
  try {
    for (const tab of queue) {
      try {
        const res = await api.openTab({
          cwd: tab.cwd,
          sessionId: tab.sessionFile || undefined,
          restore: true,
        });
        applyTabState(res.state, { show: false });
      } catch {}
    }
  } finally {
    restoringTabs = wasRestoring;
  }
}

el('pickFolder').addEventListener('click', async () => {
  const folder = await api.pickFolder();
  if (!folder) return;
  lastWorkspace = folder;
  try {
    const res = await api.openTab({ cwd: folder });
    applyTabState(res.state);
  } catch (err) {
    showNotice(errorText(err));
  }
});

el('newSession').addEventListener('click', async () => {
  const view = activeView();
  // A folder picked earlier still counts even with no tab open (all tabs
  // closed, or the app just started): reuse the workspace instead of nagging.
  const cwd = view?.cwd || lastWorkspace;
  if (!cwd) {
    showNotice(t('chooseWorkspace'));
    return;
  }
  try {
    const res = await api.openTab({ cwd });
    applyTabState(res.state);
  } catch (err) {
    showNotice(errorText(err));
  }
});

// Preview only the matching row; typing must not rebuild a streaming chat.
function paintSessionName(view) {
  const title = view.titleDraft !== undefined
    ? view.titleDraft.trim() || t('untitled')
    : view.name || view.label || t('untitled');
  for (const row of el('sessionList').querySelectorAll('.session-item')) {
    if (row.dataset.sessionId !== view.sessionId) continue;
    const label = row.querySelector('.s-title');
    if (label) label.textContent = title;
    row.title = view.tabId === activeTabId
      ? `${title} \u2014 ${t('currentBadge')}` : title;
  }
}

sessionTitle.addEventListener('input', () => {
  const view = activeView();
  if (!view) return;
  view.titleDraft = sessionTitle.value;
  view.titleRevision = (view.titleRevision || 0) + 1;
  paintSessionName(view);
});

sessionTitle.addEventListener('change', async () => {
  const view = activeView();
  if (!view) return;
  const name = sessionTitle.value.trim() || null;
  const revision = view.titleRevision;
  // Keep rapid commits in order, even when an earlier IPC reply is slow.
  const save = (view.titleSave || Promise.resolve()).catch(() => {}).then(() =>
    api.renameSession(view.tabId, name));
  view.titleSave = save;
  try {
    const summary = await save;
    if (summary) {
      view.name = summary.name;
      view.label = summary.name || view.label;
    }
  } catch (err) {
    showNotice(errorText(err));
  } finally {
    if (view.titleRevision === revision) {
      delete view.titleDraft;
      if (activeView() === view) sessionTitle.value = view.name || '';
    }
    paintSessionName(view);
    await renderSessions(lastWorkspace || view.cwd);
  }
});

modelSelect.addEventListener('change', async () => {
  const view = activeView();
  if (!view) return;
  const [provider, id] = modelSelect.value.split('||');
  try {
    const m = await api.setModel(view.tabId, provider, id);
    view.model = m;
    paintModelTrigger(m);
    syncModelMenuSelection();
    statusHint.textContent = `Model: ${m.name || m.id}`;
    // Existing replies keep the label of the model that wrote them; the new
    // model only labels the replies that come after this point.
  } catch (err) {
    showNotice(t('modelSwitchFailed', { error: err.message || err }));
  }
});

/**
 * Slash commands shown when the composer starts with "/".
 * Add an entry here and the palette, filtering and keyboard selection work
 * automatically for it.
 */
const SLASH_COMMANDS = [
  {
    name: '/clear',
    en: 'Delete this chat’s messages and attached images',
    th: 'ลบข้อความและรูปที่แนบในแชทนี้',
    run: () => {
      const view = activeView();
      if (view) showConfirmClear(view.tabId);
    },
  },
  {
    name: '/new',
    en: 'Start a new chat in this folder',
    th: 'เริ่มแชทใหม่ในโฟลเดอร์นี้',
    run: () => el('newSession').click(),
  },
  {
    name: '/settings',
    en: 'Open Settings',
    th: 'เปิดหน้าตั้งค่า',
    run: () => openSettings(),
  },
  {
    name: '/stop',
    en: 'Stop the current turn',
    th: 'หยุดงานที่กำลังทำงานอยู่',
    run: () => {
      const view = activeView();
      if (view?.busy) api.abort(view.tabId);
    },
  },
  {
    name: '/usage',
    en: 'Refresh credits and status',
    th: 'อัปเดตเครดิตและสถานะ',
    run: () => el('refreshUsage').click(),
  },
  {
    name: '/reload',
    en: 'Restart the app — picks up skills installed and code updated since launch',
    th: 'รีสตาร์ทโปรแกรม — ให้เห็นสกิลที่ติดตั้งใหม่และโค้ดที่อัปเดต',
    run: () => {
      // A turn lives in the main process and dies with it, so stopping first is
      // the user's call — no silent loss of an answer that is still streaming.
      if ([...views.values()].some((v) => v.busy)) {
        showToast({
          title: lang === 'th' ? 'ยังทำงานอยู่' : 'Still working',
          body: lang === 'th' ? 'กด /stop ก่อนแล้วค่อย /reload' : 'Press /stop first, then /reload',
        });
        return;
      }
      api.relaunch();
    },
  },
  {
    name: '/help',
    en: 'Show this command list',
    th: 'แสดงรายการคำสั่งนี้',
    run: () => {
      input.value = '/';
      updateSendState();
      updateSlashMenu();
      input.focus();
    },
  },
  {
    // Discovery only: once `/skill` is in the box the palette switches to the
    // skill list, so this entry exists to make that reachable without knowing
    // the word in advance.
    name: '/skill',
    en: 'Search the skills installed on this machine',
    th: 'ค้นหารายชื่อทักษะที่ติดตั้งไว้',
    run: () => {
      input.value = '/skill ';
      updateSendState();
      updateSlashMenu();
      input.focus();
    },
  },
];

const slashState = { open: false, index: 0, items: [], edit: null };

function slashDescription(cmd) {
  return (lang === 'th' ? cmd.th : cmd.en) || cmd.en || '';
}

/**
 * `/skill` lists what is installed on this machine, so nobody has to remember
 * the name of all forty-odd of them.
 *
 * Bare `/` stays the command palette: burying twelve commands under forty skills
 * would make both harder to find. `/skill` is the one door to the roster, and it
 * accepts the four spellings people actually type:
 *
 *   /skill    /skill:    /skill cav    /skill:cav
 *
 * The query is whatever was typed after it — any text, any script, no fixed set
 * of letters. Names that start with it come first, then names containing it,
 * then the user's own words and the skill's own description. That last group is
 * what makes "I cannot remember the name" survivable: the word the user does
 * remember finds the skill.
 *
 * Choosing a row puts `/skill:name ` in the composer and stops there — it never
 * sends. Only the first word is replaced, so a sentence already typed after the
 * command survives.
 *
 * Descriptions are shown exactly as the skill's own SKILL.md writes them. They
 * are English because the skills are, and translating them here would need
 * updating every time a skill is installed. The user's own line sits beside
 * them, in whatever language they typed.
 */
// The separator matters: `/skills` and `/skillfoo` are not this command, and a
// sentence after the query is prose (see insertSkillCommand).
const SKILL_SLASH_RE = /^\/skill(?::|\s|$)\s*(\S*)$/is;

/* --------------------------- pins and own words ---------------------- */

/**
 * `{ "<skill name>": { pinned, note } }`, read once from boot prefs.
 *
 * Keyed by the skill's canonical name and stored in the app's own prefs file:
 * a star is an ordering choice for this machine, and a note is a memory aid —
 * neither may reach `SKILL.md`, because that file is what the model reads and
 * what tells every other agent on this machine that the skill is installed.
 */
let skillNotes = null;

function skillNotesMap() {
  if (!skillNotes) {
    const saved = appPrefs && appPrefs.skillNotes;
    skillNotes = saved && typeof saved === 'object' ? { ...saved } : {};
  }
  return skillNotes;
}

/** The user's own line for a skill, or '' when they have not written one. */
function skillNote(name) {
  const entry = skillNotesMap()[name];
  return entry && typeof entry.note === 'string' ? entry.note : '';
}

function isPinnedSkill(name) {
  return Boolean(skillNotesMap()[name] && skillNotesMap()[name].pinned);
}

/** Write the whole map back; the main process is the validator, not us. */
function saveSkillNotes() {
  const map = skillNotesMap();
  if (appPrefs) appPrefs.skillNotes = map;
  if (api && typeof api.setPrefs === 'function') api.setPrefs({ skillNotes: map }).catch(() => {});
}

function setSkillPin(name, pinned) {
  const map = skillNotesMap();
  const entry = { ...(map[name] || {}) };
  if (pinned) entry.pinned = true;
  else delete entry.pinned;
  if (entry.pinned || entry.note) map[name] = entry;
  else delete map[name];
  saveSkillNotes();
}

/** An empty note is a deletion: the row falls back to the skill's own words. */
function setSkillNote(name, note) {
  const map = skillNotesMap();
  const entry = { ...(map[name] || {}) };
  const clean = String(note || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 60);
  if (clean) entry.note = clean;
  else delete entry.note;
  if (entry.pinned || entry.note) map[name] = entry;
  else delete map[name];
  saveSkillNotes();
}

/**
 * How well a row answers this query. Lower is better; -1 is no match at all.
 * Name prefix beats name-contains beats a word inside the note or the skill's
 * own description — so the name you half-remember still outranks a stray hit.
 */
function skillRank(skill, query) {
  if (!query) return 0;
  const name = String(skill.name || '').toLowerCase();
  if (name.startsWith(query)) return 0;
  if (name.includes(query)) return 1;
  const extra = `${skillNote(skill.name)} ${skill.description || ''}`.toLowerCase();
  return extra.includes(query) ? 2 : -1;
}

/** One selectable row for a skill, carrying what the row needs to draw. */
function skillRow(skill) {
  return {
    name: String(skill.name || ''),
    description: skill.description || '',
    note: skillNote(skill.name),
    pinned: isPinnedSkill(skill.name),
    skill,
  };
}

/**
 * Choosing a row: keep the sentence, replace the command and its query.
 *
 * `/skill:caveman` and `@caveman` both end up as `/skill:caveman` on the wire;
 * this only decides what the user sees in the box before sending.
 *
 * The query goes, whether it was glued to the command (`/skill:c`) or typed as
 * its own word (`/skill c`) — that is what the user was narrowing the list with,
 * not part of what they meant to send. Anything after it is kept.
 */
function insertSkillCommand(name) {
  const text = input.value;
  const glued = /^\/skill:\S*/.exec(text);
  const spaced = glued ? null : /^\/skill\s+\S*/.exec(text);
  const rest = text.slice((glued || spaced || /^\S*/.exec(text))[0].length).trim();
  input.value = rest ? `/skill:${name} ${rest}` : `/skill:${name} `;
  hideSlashMenu();
  updateSendState();
  input.focus();
}

/**
 * Where a skill may be dropped, in the short form a tooltip can hold.
 */
function skillSearchHint() {
  const cwd = activeView()?.cwd;
  const local = cwd ? ['skills/', '.claude/skills', '.agents/skills', '.cursor/skills', '.github/skills'] : [];
  return [
    ...local,
    '~/.claude/skills',
    '~/.agents/skills',
    '~/.cursor/skills',
    '~/.codex/skills',
    '~/.copilot/skills',
    '~/.gemini/skills',
    '~/.continue/skills',
    '~/.codeium/windsurf/skills',
    '~/.pi/skills',
    '~/.pi/agent/skills',
    '~/.pi/agent/git/<owner>/<repo>',
    'app-data/skills',
  ].join(', ');
}

function skillSlashItems(query) {
  const q = String(query || '').trim().toLowerCase();
  const all = Array.isArray(skillsCache) ? skillsCache : [];
  //
  // An empty list used to close the menu without a word, which reads exactly
  // like a broken feature — the same "I typed /skill and nothing came up"
  // report that a real user filed. Say which folders were searched, so the
  // answer to "where do I put the skill?" is on screen.
  //
  if (!all.length) {
    return [{ info: true, name: '', en: `${t('skillsNone')} · ${t('skillsNoneWhere', { paths: skillSearchHint() })}` }];
  }
  const matched = all
    .map(skillRow)
    .filter((row) => skillRank(row.skill, q) >= 0)
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        skillRank(a.skill, q) - skillRank(b.skill, q) ||
        a.name.localeCompare(b.name),
    );
  if (!matched.length) return [{ info: true, name: '', en: t('skillsNoneMatch') }];
  // Two groups, and a header is a note rather than a choice: the arrow keys skip
  // it because it carries `info`.
  const pinned = matched.filter((row) => row.pinned);
  const rest = matched.filter((row) => !row.pinned);
  const items = [];
  if (pinned.length) {
    items.push({ info: true, name: '', header: t('skillsPinned') });
    items.push(...pinned);
  }
  if (rest.length) {
    items.push({ info: true, name: '', header: t('skillsAll') });
    items.push(...rest);
  }
  return items;
}

function applySlashItems(items) {
  if (!items.length) {
    hideSlashMenu();
    return;
  }
  // Compared by name, not by identity: the skill entries are rebuilt on every
  // keystroke, so an identity test would reset the highlight each time.
  const same =
    slashState.items.length === items.length &&
    slashState.items.every((cmd, i) => cmd.name === items[i].name);
  slashState.items = items;
  if (!same) slashState.index = firstSelectable(items);
  if (slashState.items[slashState.index]?.info) slashState.index = firstSelectable(items);
  renderSlashMenu();
}

/** The first row the arrow keys may land on, skipping group headers. */
function firstSelectable(items) {
  const at = items.findIndex((cmd) => !cmd.info);
  return at < 0 ? 0 : at;
}

function updateSlashMenu() {
  const text = input.value;
  const skillMatch = SKILL_SLASH_RE.exec(text);
  if (skillMatch) {
    // Rescan when the list is empty or older than a couple of seconds: the menu
    // is where a skill installed a moment ago has to show up, and holding the
    // boot-time list for the life of the window is what hid it. The second pass
    // re-renders once the fresh rows are in hand; `skillsAt` then keeps the next
    // keystroke from scanning again.
    if (!skillsCache || Date.now() - skillsAt > SKILLS_MENU_REFRESH_MS) {
      loadSkills({ force: true }).then(() => {
        if (SKILL_SLASH_RE.test(input.value)) updateSlashMenu();
      });
    }
    applySlashItems(skillSlashItems(skillMatch[1]));
    return;
  }
  if (!text.startsWith('/') || /\s/.test(text)) {
    hideSlashMenu();
    return;
  }
  const query = text.slice(1).toLowerCase();
  applySlashItems(
    SLASH_COMMANDS.filter((cmd) => {
      const name = cmd.name.slice(1).toLowerCase();
      return name.startsWith(query) || slashDescription(cmd).toLowerCase().includes(query);
    }),
  );
}

function renderSlashMenu() {
  slashMenu.innerHTML = '';
  if (slashState.edit) slashMenu.appendChild(buildSkillEditor(slashState.edit));
  slashState.items.forEach((cmd, i) => {
    if (cmd.info) {
      // A note, not a choice: nothing to run, nothing to highlight. A header
      // names a group; a plain note explains an empty list.
      const note = document.createElement('div');
      note.className = cmd.header ? 'slash-head' : 'slash-empty';
      note.textContent = cmd.header || slashDescription(cmd);
      slashMenu.appendChild(note);
      return;
    }
    if (cmd.skill) {
      slashMenu.appendChild(buildSkillRow(cmd, i));
      return;
    }
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'slash-item' + (i === slashState.index ? ' active' : '');
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(i === slashState.index));
    const name = document.createElement('span');
    name.className = 'slash-name';
    name.textContent = cmd.name;
    const desc = document.createElement('span');
    desc.className = 'slash-desc';
    desc.textContent = slashDescription(cmd);
    item.append(name, desc);
    item.addEventListener('mousedown', (e) => e.preventDefault());
    item.addEventListener('click', () => runSlashCommand(cmd));
    slashMenu.appendChild(item);
  });
  // The shortcuts are not discoverable by guessing, and a mouse-first row still
  // needs telling that a star exists. One line at the bottom, translated.
  if (slashState.items.some((cmd) => cmd.skill)) {
    const hint = document.createElement('div');
    hint.className = 'slash-hint';
    hint.textContent = t('skillsHint');
    slashMenu.appendChild(hint);
  }
  slashMenu.hidden = false;
  slashState.open = true;
  slashMenu.children[slashState.index]?.scrollIntoView({ block: 'nearest' });
}

/** One skill row: canonical name, the user's words, the skill's own words, ☆ ✎. */
function buildSkillRow(cmd, i) {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'slash-item skill-row' + (i === slashState.index ? ' active' : '');
  item.setAttribute('role', 'option');
  item.setAttribute('aria-selected', String(i === slashState.index));
  const name = document.createElement('span');
  name.className = 'slash-name';
  // The name is not ours to edit: it is what the AI and every other agent on
  // this machine call the skill, so it stays on screen exactly as written.
  name.textContent = `/${cmd.name}`;
  const desc = document.createElement('span');
  desc.className = 'slash-desc';
  if (cmd.note) {
    desc.textContent = cmd.note;
    if (cmd.description) {
      const own = document.createElement('span');
      own.className = 'slash-own';
      own.textContent = ` · ${cmd.description}`;
      desc.appendChild(own);
    }
  } else {
    desc.textContent = cmd.description;
  }
  const star = document.createElement('span');
  star.className = 'slash-star' + (cmd.pinned ? ' on' : '');
  star.textContent = cmd.pinned ? '★' : '☆';
  star.title = t(cmd.pinned ? 'skillsUnpin' : 'skillsPin');
  star.setAttribute('role', 'button');
  star.addEventListener('mousedown', (e) => e.preventDefault());
  star.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    setSkillPin(cmd.name, !cmd.pinned);
    updateSlashMenu();
  });
  const edit = document.createElement('span');
  edit.className = 'slash-edit-btn';
  edit.textContent = '✎';
  edit.title = t('skillsEditNote');
  edit.setAttribute('role', 'button');
  edit.addEventListener('mousedown', (e) => e.preventDefault());
  edit.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openSkillEditor(cmd.name);
  });
  item.append(name, desc, star, edit);
  item.addEventListener('mousedown', (e) => e.preventDefault());
  item.addEventListener('click', () => insertSkillCommand(cmd.name));
  return item;
}

/**
 * The inline editor for one skill's own line.
 *
 * It sits inside the menu instead of opening a dialog: the row the user wanted
 * is already under the cursor, and a modal would make a one-line change feel
 * like a settings screen. It is not part of `slashState.items`, so the arrow
 * keys never land on it, and it takes focus itself — the composer's own keydown
 * handler is not involved while it is open.
 */
function buildSkillEditor(name) {
  const skill = (skillsCache || []).find((entry) => entry.name === name);
  const box = document.createElement('div');
  box.className = 'slash-edit';

  const head = document.createElement('div');
  head.className = 'slash-edit-name';
  head.textContent = `/${name}`;

  const field = document.createElement('input');
  field.type = 'text';
  field.className = 'slash-edit-input';
  field.maxLength = 60;
  field.value = skillNote(name);
  field.placeholder = t('skillsNotePlaceholder');
  field.setAttribute('aria-label', t('skillsEditNote'));

  const own = document.createElement('div');
  own.className = 'slash-edit-own';
  own.textContent = skill?.description ? `${t('skillsOwnWords')}: ${skill.description}` : '';

  const actions = document.createElement('div');
  actions.className = 'slash-edit-actions';

  const mk = (label, run, primary) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'slash-edit-btn2' + (primary ? ' primary' : '');
    btn.textContent = label;
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      run();
    });
    return btn;
  };
  const close = () => {
    slashState.edit = null;
    updateSlashMenu();
    input.focus();
  };
  const save = () => {
    setSkillNote(name, field.value);
    close();
  };
  if (skillNote(name)) actions.appendChild(mk(t('skillsNoteReset'), () => setSkillNote(name, ''), false));
  actions.appendChild(mk(t('skillsNoteCancel'), close, false));
  actions.appendChild(mk(t('skillsNoteSave'), save, true));

  field.addEventListener('keydown', (e) => {
    // Handled here and nowhere else: the composer must not also see Enter.
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      save();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });

  box.append(head, field, own, actions);
  setTimeout(() => {
    field.focus();
    field.select();
  }, 0);
  return box;
}

function openSkillEditor(name) {
  slashState.edit = name;
  renderSlashMenu();
}

function hideSlashMenu() {
  slashMenu.hidden = true;
  slashState.open = false;
  slashState.items = [];
  slashState.index = 0;
  slashState.edit = null;
}

/**
 * What Tab/Enter/click does to the highlighted row.
 *
 * A skill row inserts its command and leaves the sentence alone; a command row
 * runs as it always has. A note row (a group header, or "nothing matches") runs
 * nothing: the menu closes and the text is exactly as the user typed it, which
 * is what makes `/skill` safe to type as prose.
 */
function chooseSlashItem(cmd) {
  if (!cmd) return;
  if (cmd.info) {
    hideSlashMenu();
    return;
  }
  if (cmd.skill) {
    insertSkillCommand(cmd.skill.name);
    return;
  }
  runSlashCommand(cmd);
}

function moveSlashSelection(delta) {
  if (!slashState.open) return;
  const selectable = slashState.items
    .map((cmd, i) => (cmd.info ? -1 : i))
    .filter((i) => i >= 0);
  if (!selectable.length) return;
  const at = selectable.indexOf(slashState.index);
  const next = selectable[(at + delta + selectable.length) % selectable.length];
  slashState.index = next ?? selectable[0];
  renderSlashMenu();
}

function runSlashCommand(cmd) {
  if (!cmd || typeof cmd.run !== 'function') return;
  hideSlashMenu();
  input.value = '';
  updateSendState();
  cmd.run();
  if (!el('confirmOverlay')?.hidden) return;
  if (!el('settingsOverlay')?.hidden) return;
  input.focus();
}

/**
 * The command a typed line names, if any. Matches on the first word only, so
 * "/compact" and "/compact " both resolve, but "/compact all" does not run the
 * bare command by accident.
 */
function findSlashCommand(text) {
  const first = String(text || '').trim().split(/\s+/)[0];
  if (!first || !first.startsWith('/')) return null;
  return SLASH_COMMANDS.find((cmd) => cmd.name === first) || null;
}

/**
 * Hand the unsent composer to main, so it survives closing the app.
 *
 * Debounced: one write per burst of typing, not one per keystroke, and nothing
 * at all when the text has not changed since the last hand-over.
 */
let draftTimer = null;
let draftSent = '';
function saveDraftSoon() {
  if (draftTimer) return;
  draftTimer = setTimeout(() => {
    draftTimer = null;
    const text = input.value;
    if (text === draftSent || !activeTabId) return;
    draftSent = text;
    api.tabDraft?.(activeTabId, text).catch(() => {});
  }, 600);
}

input.addEventListener('input', () => {
  lastComposerInputAt = performance.now();
  saveDraftSoon();
  updateSendState();
  updateSlashMenu();
});
input.addEventListener('keydown', (e) => {
  // The @ menu must win over the submit shortcut. Both listeners sit on this
  // element, so stopPropagation() would not have prevented the other one from
  // running: this handler has to check the menu itself, before submit().
  if (fileMenuState.open) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const n = fileMenuState.items.length;
      fileMenuState.index = (fileMenuState.index + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      renderFileMenu();
      return;
    }
    if (e.key === 'Tab' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      applyFileMention(fileMenuState.items[fileMenuState.index]);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      hideFileMenu();
      return;
    }
  }
  if (slashState.open) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      moveSlashSelection(1);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      moveSlashSelection(-1);
      return;
    }
    if (e.key === 'Tab' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      chooseSlashItem(slashState.items[slashState.index]);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      hideSlashMenu();
      return;
    }
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey) {
    e.preventDefault();
    e.stopPropagation();
    submit();
    return;
  }
  // Ctrl+Enter is the explicit queue path while the agent works. When idle it
  // sends like Enter: a queue with no running turn would never drain.
  if (e.key === 'Enter' && e.ctrlKey) {
    e.preventDefault();
    e.stopPropagation();
    const view = activeView();
    if (!view) return;
    if (!view.busy) {
      submit();
      return;
    }
    const text = input.value.trim();
    if (!text && pendingImages.length === 0) return;
    // A queued slash command must stay a command. Queuing "/compact" as text
    // would send those eight characters to the model instead of compacting.
    const queuedCmd = text.startsWith('/') ? findSlashCommand(text) : null;
    if (queuedCmd && queuedCmd.name === '/compact') {
      input.value = '';
      updateSendState();
      compactConversation();
      updateSendState();
      return;
    }
    // The helper menu must not be queued as a message to the model.
    if (queuedCmd && queuedCmd.name === '/helper') {
      input.value = '';
      updateSendState();
      queuedCmd.run();
      return;
    }
    queueMessage(text, pendingImages.slice());
    pendingImages = [];
    renderAttachments();
    updateSendState();
  }
});

document.addEventListener('click', (e) => {
  if (!slashState.open) return;
  if (slashMenu.contains(e.target) || e.target === input) return;
  hideSlashMenu();
});

input.addEventListener('paste', async (e) => {
  const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  e.preventDefault();
  await addAttachmentsFromFiles(files);
});

el('attachBtn').addEventListener('click', async () => {
  const picked = await api.pickImages();
  for (const img of picked) pendingImages.push(img);
  renderAttachments();
});

// Drag and drop images anywhere on the app.
const dropOverlay = document.createElement('div');
dropOverlay.className = 'drop-hint-overlay';
dropOverlay.hidden = true;
dropOverlay.textContent = t('dropFiles');
document.body.appendChild(dropOverlay);

let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');

window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth += 1;
  dropOverlay.hidden = false;
});
window.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.hidden = true;
});
window.addEventListener('drop', async (e) => {
  dragDepth = 0;
  dropOverlay.hidden = true;
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  e.stopPropagation();
  await addAttachmentsFromFiles(files);
  input.focus();
});

/**
 * Thumbnails for image files a message mentions.
 *
 * The image bytes come from main as a data URI (the CSP allows only self and
 * data:), and every path is validated against the workspace there. A missing or
 * oversized file simply produces no thumbnail.
 */
async function appendImagePreviews(container, text, cwd) {
  if (!container || !cwd || !text) return;
  const paths = FPProvider.extractImagePaths(text);
  if (!paths.length) return;
  // A grouped turn renders in several passes; only one may add a strip, or
  // concurrent reads race into duplicate thumbnails.
  if (container.querySelector('.msg-images') || container.__fpImagesPending) return;
  container.__fpImagesPending = true;

  const strip = document.createElement('div');
  strip.className = 'msg-images';
  for (const rel of paths) {
    const res = await api.readImage(cwd, rel).catch(() => null);
    if (!res?.ok) continue;
    // No click handler here: every picture in the transcript opens the viewer
    // through the delegated handler below, so one image cannot be left opening
    // Windows Photos while the rest open in place.
    strip.appendChild(imageTile(res.dataUri, rel, cwd));
  }
  if (strip.children.length) container.appendChild(strip);
  container.__fpImagesPending = false;
}

/**
 * A path to a picture, a sound or a video in the words themselves.
 *
 * The reply already says which file it made and where it is, so the path is the
 * control: press it and the three things you can do with that file appear next
 * to it. A strip of players under every reply said the same thing twice and
 * pushed the conversation apart (2026-11-26).
 */
const MEDIA_PATH_RE = /(?:[A-Za-z]:[\\/]|\/)?[^\s"'<>|]+?\.(?:wav|mp3|ogg|m4a|flac|mp4|webm|mov|png|jpe?g|webp|gif)\b/gi;

function mediaKindOf(ext) {
  if (/\.(png|jpe?g|webp|gif)$/i.test(ext)) return 'image';
  if (/\.(mp4|webm|mov)$/i.test(ext)) return 'video';
  return 'audio';
}

/** Put a menu beside the path it belongs to. */
function closeFileMenus() {
  document.querySelectorAll('.file-menu').forEach((m) => m.remove());
}

function openFileMenu(anchor, rel, cwd) {
  closeFileMenus();
  const kind = mediaKindOf(rel);
  const menu = document.createElement('div');
  menu.className = 'file-menu';
  menu.setAttribute('role', 'menu');

  const look = document.createElement('button');
  look.type = 'button';
  look.className = 'file-menu-item';
  look.textContent = kind === 'image' ? t('viewFile') : kind === 'video' ? t('playFile') : t('playFile');
  look.addEventListener('click', async () => {
    closeFileMenus();
    if (kind === 'image') {
      const res = await api.readImage(cwd, rel).catch(() => null);
      if (res?.ok) openImageViewer(res.dataUri, rel);
      return;
    }
    const res = await api.readMedia(cwd, rel).catch(() => null);
    if (!res?.ok) {
      /*
       * Too large to embed, or not there at all: hand it to the desktop, and say
       * so if that refuses. A click that answers nothing reads as a broken app
       * even when the file simply is not where the words said it was.
       */
      const opened = await api.pathAction(cwd, rel, 'open').catch(() => null);
      if (!opened?.ok) showNotice(t('fileOpenFailed'));
      return;
    }
    // The player sits right under the line that names the file, once.
    const host = anchor.closest('.body, .tool-body') || anchor.parentElement;
    const existing = host.querySelector('.media-inline');
    if (existing) {
      existing.remove();
      return;
    }
    /*
     * A clip plays here instead of in another program. Handing it to the desktop
     * meant the click waited on a launcher that never answered, so a finished
     * video ended in an error message instead of a picture (2026-11-26).
     */
    const player = document.createElement(kind === 'video' ? 'video' : 'audio');
    player.className = kind === 'video' ? 'media-inline video' : 'media-inline';
    player.controls = true;
    player.src = res.dataUri;
    host.appendChild(player);
    player.play().catch(() => {});
  });

  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'file-menu-item';
  open.textContent = t('openFile');
  open.addEventListener('click', () => {
    closeFileMenus();
    pathMenuAct(cwd, rel, 'open');
  });

  const folder = document.createElement('button');
  folder.type = 'button';
  folder.className = 'file-menu-item';
  folder.textContent = t('revealFile');
  folder.addEventListener('click', () => {
    closeFileMenus();
    pathMenuAct(cwd, rel, 'reveal');
  });

  menu.append(look, open, folder);
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  const width = menu.offsetWidth || 150;
  menu.style.top = `${Math.round(Math.min(r.bottom + 4, window.innerHeight - 90))}px`;
  menu.style.left = `${Math.round(Math.max(8, Math.min(r.left, window.innerWidth - width - 8)))}px`;
}

/*
 * A path in inline code is where a reply usually names its picture, and that
 * span carried no control of its own: the reader had to right-click for the
 * menu. One left click now shows the picture — unless the click is a drag over
 * words meant to be copied.
 */
document.addEventListener('click', async (e) => {
  if (!(e.target instanceof Element)) return;
  if (e.target.closest('.file-link')) return;
  if (window.getSelection()?.toString()) return;
  const p = pathInReply(e.target);
  if (!p || mediaKindOf(p) !== 'image') return;
  if (await showImageHere(activeView()?.cwd || '', p)) e.preventDefault();
});

document.addEventListener('click', (e) => {
  const target = e.target instanceof Element ? e.target : null;
  if (target) {
    // Three words of context turn "it broke" into "it broke when I pressed the
    // path to a sound file" (2026-11-26).
    const label = (target.closest('button, [data-i18n], .file-link, .session-item')?.textContent || '').trim();
    if (label) lastAction = label.slice(0, 80);
  }
  if (!e.target.closest('.file-menu') && !e.target.closest('.file-link')) closeFileMenus();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeFileMenus();
});

/**
 * Turn every file path in the rendered words into that control.
 *
 * The pass runs over text nodes only, and never inside code, so a path quoted in
 * an example stays the quoted text a reader can copy.
 */
function linkFilePaths(container, cwd) {
  if (!container || !cwd) return;
  if (container.dataset.fpLinked === '1') return;
  container.dataset.fpLinked = '1';
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      // The pattern is global, so a leftover lastIndex would silently skip the
      // first node it is asked about.
      MEDIA_PATH_RE.lastIndex = 0;
      if (!node.nodeValue || !MEDIA_PATH_RE.test(node.nodeValue)) return NodeFilter.FILTER_REJECT;
      MEDIA_PATH_RE.lastIndex = 0;
      // A path in the words is usually styled as inline code, which is exactly
      // where the reader wants the control; a fenced block is example text.
      if (node.parentElement?.closest('pre, a, .file-link')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    MEDIA_PATH_RE.lastIndex = 0;
    let last = 0;
    let match;
    const frag = document.createDocumentFragment();
    while ((match = MEDIA_PATH_RE.exec(text))) {
      // Two cells can end up in one text node, and then the match starts in the
      // words before the path. Keep only the part after the last colon.
      let raw = match[0].replace(/^[('"`]+/, '');
      if (raw.includes(':') && raw.indexOf(':') > 1) raw = raw.slice(raw.lastIndexOf(':') + 1);
      if (/^https?:/i.test(raw) || raw.includes('://') || /^data:/i.test(raw)) continue;
      const start = match.index + (match[0].length - raw.length);
      frag.appendChild(document.createTextNode(text.slice(last, start)));
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'file-link';
      link.textContent = raw;
      link.title = t('fileActions');
      link.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        // A picture opens on the first click; anything else still offers its menu.
        if (mediaKindOf(raw) === 'image' && (await showImageHere(cwd, raw))) return;
        openFileMenu(link, raw, cwd);
      });
      frag.appendChild(link);
      last = start + raw.length;
    }
    if (!last) continue;
    frag.appendChild(document.createTextNode(text.slice(last)));
    node.parentNode.replaceChild(frag, node);
  }
}

/*
 * Right-click a path in a reply: open it, show it in its folder, or copy it.
 *
 * A reply that says where the work went — `/home/nt/Videos/Clips/Renders/…/` —
 * gave the reader text to retype into a file manager (2026-11-29). Any path the
 * reply names, in inline code or already a file link, now carries the menu.
 * A fenced block stays example text, like `linkFilePaths` treats it.
 */
function pathFromText(raw) {
  const s = String(raw || '').trim().replace(/^["'`(]+|["'`),.;]+$/g, '');
  if (!s || s.length > 1024 || /[\r\n]/.test(s) || s.includes('://')) return '';
  // Shell lines are not paths: flags, pipes, variables.
  if (/\s--?[A-Za-z]/.test(s) || /[`*$|;&<>]/.test(s)) return '';
  const absolute = /^(?:~(?:[\\/]|$)|[A-Za-z]:[\\/]|\.{1,2}[\\/]|\/[^/\s][^/]*\/)/.test(s);
  // `src/main.js`, `outputs/clip.mp4`: relative, but a folder and a file name.
  const relative = /^[\w.฀-๿-]+(?:[\\/][^\\/]+)+\.[A-Za-z0-9]{1,8}$/.test(s);
  return absolute || relative ? s : '';
}

function pathInReply(target) {
  if (!(target instanceof Element)) return '';
  if (!target.closest('.body, .tool-body')) return '';
  const link = target.closest('.file-link');
  if (link) return pathFromText(link.textContent) || link.textContent.trim();
  const code = target.closest('code');
  if (!code || code.closest('pre')) return '';
  return pathFromText(code.textContent);
}

async function pathMenuAct(cwd, p, action) {
  // "Open" on a picture means look at it: the viewer here, not another program.
  if (action === 'open' && mediaKindOf(p) === 'image' && (await showImageHere(cwd, p))) return;
  const res = await api.pathAction(cwd, p, action).catch(() => null);
  if (!res?.ok) showNotice(res?.error === 'missing' ? t('pathMissing') : t('fileOpenFailed'));
}

function openPathMenu(x, y, cwd, p) {
  closeSessionMenu();
  closeFileMenus();
  for (const stale of document.querySelectorAll('.ctx-menu.is-closing')) stale.remove();
  const menu = document.createElement('div');
  menu.className = 'ctx-menu path-menu';
  menu.setAttribute('role', 'menu');
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  const item = (label, run) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      closeSessionMenu();
      run();
    });
    menu.appendChild(b);
  };
  item(t('openFile'), () => pathMenuAct(cwd, p, 'open'));
  item(t('revealFile'), () => pathMenuAct(cwd, p, 'reveal'));
  item(t('copyPath'), async () => {
    // The full path, so it pastes into a terminal or a file dialog from anywhere.
    const res = await api.pathAction(cwd, p, 'stat').catch(() => null);
    // Through main: the page clipboard refuses a window that lost focus.
    const done = await api.copyText(res?.path || p).catch(() => null);
    showNotice(done?.ok ? t('copied') : t('fileOpenFailed'), 1500);
  });
  document.body.appendChild(menu);
  openMenuEl = menu;
  const rect = menu.getBoundingClientRect();
  if (rect.right > window.innerWidth) menu.style.left = `${window.innerWidth - rect.width - 8}px`;
  if (rect.bottom > window.innerHeight) menu.style.top = `${window.innerHeight - rect.height - 8}px`;
}

document.addEventListener('contextmenu', (e) => {
  const p = pathInReply(e.target);
  if (!p) return;
  e.preventDefault();
  openPathMenu(e.clientX, e.clientY, activeView()?.cwd || '', p);
});

/**
 * Message queue: Ctrl+Enter while the agent is busy stores the message instead
 * of dropping it. It is sent automatically as soon as the current turn
 * settles. Each view keeps its own queue, so background tabs do not steal it.
 */
/**
 * Put a message in the queue, held for a few seconds first when a turn is
 * running so a typo can still be fixed before it is sent.
 */
async function queueMessage(text, attachments) {
  const view = activeView();
  if (!view) return;
  view.queue = view.queue || [];
  const resolved = await resolveForSend(text);
  const item = {
    kind: 'prompt',
    text: resolved,
    images: attachments,
    queueId: `q${(view.queueSeq = (view.queueSeq || 0) + 1)}`,
  };
  view.queue.push(item);

  input.value = '';
  updateSendState();
  renderQueue();
  updateSendState();

  // The queue already waits for the turn to end, but a mistyped message would
  // still be sent as-is once it drains. The countdown buys the same few seconds
  // to fix it that the steer path gets.
  const hold = holdMessage(view, null, {
    text: resolved,
    images: attachments,
    // Nothing to send directly: the queue is drained, and the drain refuses a
    // chat whose countdown is still running. This is the call that arrives when
    // the clock reaches zero.
    send: () => drainQueue(view),
    what: t('holdWhatQueue'),
    rowInto: () => {
      const row = el('queueBar')?.querySelector(`[data-queue-id="${item.queueId}"]`);
      return row || null;
    },
  });
  hold.item = item;
  hold.onCancel = (taken) => {
    const at = (view.queue || []).indexOf(item);
    if (at !== -1) view.queue.splice(at, 1);
    renderQueue();
    updateSendState();
    if (taken) {
      input.value = resolved || '';
      pendingImages = (attachments || []).slice();
      renderAttachments();
      updateSendState();
      input.focus();
    }
  };
}

/**
 * Queue a slash command that acts on the conversation rather than sending text.
 *
 * `/compact` used to refuse outright while a turn was running, which read as
 * "wait for this to finish and try again" — but every other input could already
 * wait in the queue, so there was no reason for this one to be different.
 */
function queueAction(label, run) {
  const view = activeView();
  if (!view) return;
  view.queue = view.queue || [];
  view.queue.push({ kind: 'action', label, run });
  renderQueue();
  updateSendState();
}

/**
 * pi expands `/skill:name`, but users type `@name`. Resolve it at send time so
 * Enter on `@caveman` works even when the mention menu was never used.
 */
async function resolveForSend(text) {
  if (!text.startsWith('@')) return text;
  const skills = await loadSkills().catch(() => []);
  return FPProvider.resolveSkillMention(text, skills);
}

/** Send the next queued message if the tab is idle. */
async function drainQueue(view) {
  if (!view || view.busy) return;
  if (!view.queue || !view.queue.length) return;
  /*
   * Held after a turn that did not finish.
   *
   * The hold is set by `agent:settled` (a limit, an error, a Stop) and cleared by
   * the bar's own button, by the next turn that ends cleanly, or by the user
   * removing the queue. Every other caller — an edited item saved, a row removed,
   * a countdown reaching zero — lands here too, so none of them can slip the
   * message out past the hold.
   */
  if (view.queueHold) {
    renderQueue();
    return;
  }
  // A withdrawn message is gone even if its row survived a repaint: sending it
  // now would be the cancel the user already pressed being undone.
  while (view.queue.length && view.withdrawn?.has(String(view.queue[0].text || '').trim())) {
    view.queue.shift();
  }
  if (!view.queue.length) {
    renderQueue();
    return;
  }
  const head = view.queue[0];
  // An item being edited is not ready to go: sending it would ship the text the
  // user is in the middle of changing. It keeps its place and the drain simply
  // waits for it, which is why saving returns it to where it was.
  if (head?.editing) {
    renderQueue();
    return;
  }
  /*
   * A message still inside its countdown is not ready either.
   *
   * The turn that was running when it was queued can end during those five
   * seconds, and the drain used to ship the message the moment it did: the row
   * still said "จะส่งในอีก 4 วิ" while the model was already reading it, so the
   * countdown promised a moment that had already passed. Waiting for the clock
   * is the whole point of the hold — the timer calls back here at zero.
   *
   * Any live hold blocks this, not only the one whose item happens to be the
   * head: a queue item whose own hold was released by a newer countdown (a
   * steer typed straight after it) is still a message nobody has been told
   * about, and shipping it here is how the model started reading a message the
   * countdown was still promising (2026-11-26).
   */
  const held = holds.get(view.tabId);
  if (held && !held.finished) return;
  const next = view.queue.shift();
  renderQueue();
  if (next.kind === 'action') {
    // An action does not produce a turn, so nothing will call `onSettled` to
    // restart the queue. Run it and keep draining by hand.
    try {
      await next.run();
    } catch (err) {
      if (payloadTabIsActive(view)) showNotice(errorText(err));
    }
    renderQueue();
    await drainQueue(view);
    return;
  }
  await sendQueued(view, next);
}

async function sendQueued(view, item) {
  // One stamp for both the bubble and the stored entry, so a repaint shows the
  // same minute as the message that was live on screen.
  const at = item.ts || (item.ts = Date.now());
  if (view.messages.length === 0) {
    view.label = item.text ? item.text.slice(0, 42) : 'Attachment';
  }
  // Only paint into the live DOM when this tab is the visible one; otherwise the
  // message is stored and replayed when the user switches to it.
  if (payloadTabIsActive(view)) {
    emptyState.hidden = true;
    renderUserMessage(item.text, item.images, { ts: at });
    scrollToBottom(true);
  }
  // Where this message belongs in the conversation, kept as an index on the entry
  // itself. The session file is the authority on order, but until main has written
  // the prompt the pending copy is the only one that exists — and when a repaint
  // put that copy back it appended it at the end, below the answer it had already
  // started. That is why switching back to a chat showed the question under its
  // own reply. Remembering the slot lets the merge put it back where it was.
  view.messages.push({
    kind: 'user',
    text: item.text,
    images: item.images,
    ts: at,
    pending: true,
    pendingAt: view.messages.length,
  });
  view.liveAssistant = null;
  view.liveTools = null;
  view.busy = true;
  if (payloadTabIsActive(view)) setBusy(true);
  try {
    await api.sendPrompt(view.tabId, item.text, item.images);
  } catch (err) {
    view.busy = false;
    if (payloadTabIsActive(view)) {
      setBusy(false);
      showNotice(errorText(err));
    }
  }
}

/**
 * Show the messages waiting behind the running turn.
 *
 * A queued message can be edited in place, and it keeps its position while it is
 * being edited: the row is not removed and re-added at the end, because the whole
 * point is that you should not have to re-order the queue after a typo. While a
 * row is open for editing it is flagged on the item itself, so the drain skips it
 * and the flag survives a re-render.
 *
 * Rows can also be dragged to a new position. Both a handle and the row itself
 * start a drag: the handle for people who expect one, the row for people who just
 * grab the text.
 */
function renderQueue() {
  const bar = el('queueBar');
  if (!bar) return;
  const view = activeView();
  const items = view?.queue || [];
  bar.innerHTML = '';
  if (!items.length) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;

  const head = document.createElement('div');
  head.className = 'queue-head';
  head.textContent = items.length === 1 ? t('queuedOne') : t('queuedMany', { n: items.length });
  bar.appendChild(head);

  /*
   * Why nothing in this queue is going anywhere yet.
   *
   * A silent pause would read as a broken queue: the rows are there, the turn is
   * over, and nothing sends. So the bar says which turn ended badly and carries
   * the one press that lets the messages go anyway.
   */
  if (view?.queueHold) {
    const held = document.createElement('div');
    held.className = 'queue-hold';
    const why = document.createElement('span');
    why.className = 'queue-hold-why';
    why.textContent = t(view.queueHold === 'stopped' ? 'queueHeldStopped' : 'queueHeldFailed');
    const release = document.createElement('button');
    release.type = 'button';
    release.className = 'queue-hold-send';
    release.textContent = t('queueHeldSend');
    release.title = t('queueHeldSendTitle');
    release.addEventListener('click', () => {
      const current = activeView();
      if (!current) return;
      current.queueHold = null;
      renderQueue();
      updateSendState();
      drainQueue(current);
    });
    held.append(why, release);
    bar.appendChild(held);
  }

  items.forEach((item, index) => {
    const row = document.createElement('div');
    // One line, always. The number, the handle, the controls and the words used to
    // be direct children of a wrapping flex row: a message long enough to fill the
    // width pushed the words onto a line of their own, so a queue of long messages
    // was twice as tall and read as ragged. They now sit in a single row that does
    // not wrap — the words give way (ellipsis) instead of the row — and only the
    // countdown below is allowed onto its own line.
    const line = document.createElement('div');
    line.className = 'queue-line';
    row.appendChild(line);
    row.className = 'queue-item';
    row.dataset.queueId = item.queueId || '';
    // The item's own position, resolved at click time by queueId rather than by
    // the index captured here — a drag can move it before the click lands.

    // Position in the queue, in front of everything else. Without it the only cue
    // to order was the vertical stacking, and while dragging — the one moment
    // order actually matters — the ghost is away from the list and you cannot
    // tell which of two similar messages is number two. It also says plainly
    // which message is next, because number one is the one that goes out when
    // the current turn ends.
    const num = document.createElement('span');
    num.className = 'queue-num';
    num.textContent = String(index + 1);
    num.setAttribute('aria-label', t('queuePosition', { n: index + 1 }));
    line.appendChild(num);

    if (item.kind !== 'action') {
      const grip = document.createElement('button');
      grip.type = 'button';
      grip.className = 'queue-grip';
      grip.textContent = '\u28ff';
      grip.title = t('queueReorder');
      grip.setAttribute('aria-label', t('queueReorder'));
      grip.tabIndex = 0;
      // The handle and the row both begin a drag.
      enableQueueDrag(row, grip);
      enableQueueDrag(row, row);
      line.appendChild(grip);
    }

    if (item.editing) {
      row.classList.add('editing');
      // A textarea, not an input: a queued message is often a list or a snippet,
      // and Shift+Enter in a one-line field could only ever be swallowed.
      const field = document.createElement('textarea');
      field.className = 'queue-edit';
      field.rows = 1;
      field.value = item.draft ?? item.text ?? '';
      field.setAttribute('aria-label', t('queueEditingNote'));
      // Grows with what is typed, so a new line is visible instead of scrolled away.
      const grow = () => {
        field.style.height = 'auto';
        field.style.height = `${Math.min(field.scrollHeight, 96)}px`;
      };
      field.addEventListener('input', () => {
        item.draft = field.value;
        grow();
        updateKeepButton(item, row);
      });
      field.addEventListener('keydown', (e) => {
        // Shift+Enter is a newline, exactly as in the composer; plain Enter saves.
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          saveQueueEdit(view, item);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cancelQueueEdit(view, item);
        }
      });
      line.appendChild(field);
      grow();

      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'queue-save';
      save.textContent = t('queueSave');
      save.addEventListener('click', () => saveQueueEdit(view, item));
      line.appendChild(save);

      const stop = document.createElement('button');
      stop.type = 'button';
      stop.className = 'queue-cancel';
      stop.textContent = t('queueCancelEdit');
      stop.addEventListener('click', () => cancelQueueEdit(view, item));
      line.appendChild(stop);

      // The pictures the message will carry, editable like the words.
      //
      // A queued message with an image could be edited for its text only — the
      // image was stuck, neither removable nor extendable — which made the whole
      // row useless if the picture was the thing that was wrong. The strip offers
      // the same two actions the composer does: remove one attachment, or pick
      // more. The edits live on `item.images` itself, so Save sends exactly what
      // the row shows, and Cancel puts the snapshot from when Edit was pressed
      // back.
      const media = document.createElement('div');
      media.className = 'queue-edit-media';
      (item.images || []).forEach((att, i) => {
        const chip = document.createElement('span');
        chip.className = 'queue-edit-chip';
        if (att.kind === 'file') {
          chip.textContent = (att.name || 'file').split('.').pop()?.slice(0, 4).toUpperCase() || 'FILE';
          chip.title = att.name || att.path;
          chip.classList.add('file');
        } else {
          const thumb = document.createElement('img');
          thumb.src = att.dataUri;
          thumb.alt = '';
          thumb.title = att.name || 'image';
          chip.appendChild(thumb);
        }
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'queue-edit-rm';
        rm.textContent = '×';
        rm.title = t('queueRemoveImage');
        rm.setAttribute('aria-label', t('queueRemoveImage'));
        rm.addEventListener('click', () => {
          item.images.splice(i, 1);
          renderQueue();
        });
        chip.appendChild(rm);
        media.appendChild(chip);
      });
      const attach = document.createElement('button');
      attach.type = 'button';
      attach.className = 'queue-attach';
      attach.textContent = t('queueAttach');
      attach.title = t('queueAttachTitle');
      attach.addEventListener('click', async () => {
        const picked = await api.pickImages();
        if (!picked?.length) return;
        item.images = [...(item.images || []), ...picked];
        renderQueue();
      });
      media.appendChild(attach);
      row.appendChild(media);

      bar.appendChild(row);
      updateKeepButton(item, row);
      // Focus once the field is in the document — focusing a detached node does
      // nothing — and put the caret at the end so typing appends rather than
      // overwrites. A re-render (an image removed or added) keeps the field that
      // already has focus instead of stealing the caret back.
      if (document.activeElement !== field) {
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      }
      return;
    }

    const label = document.createElement('span');
    label.className = 'queue-text';
    // A queued slash command has no message text; show what it will do.
    const text = item.kind === 'action' ? item.label : item.text;
    label.textContent = text || '(attachment)';
    label.title = text || '';

    // The controls sit together in front of the words: drag handle, edit, remove.
    // They used to be split — handle and × on the left, the word "edit" out at the
    // far right — which meant crossing the whole row to change a message, and on a
    // long line the edit control was nowhere near the text it edits.
    //
    // Edit is a pencil rather than the word: at this size a glyph is read at a
    // glance, and the tooltip and aria-label still spell it out.
    if (item.kind !== 'action') {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'queue-edit-btn';
      edit.textContent = '\u270e';
      edit.title = t('queueEdit');
      edit.setAttribute('aria-label', t('queueEdit'));
      edit.addEventListener('click', () => {
        const v = activeView();
        if (!v?.queue) return;
        const at = v.queue.findIndex((q) => q.queueId === item.queueId);
        if (at === -1) return;
        // Stop any countdown still running on this row before opening the editor.
        // Otherwise the clock keeps running under the field and fires while the
        // user is still typing: the *old* text goes out, and the row they are
        // editing is pulled out from under them. Choosing to edit is precisely
        // the statement that this message is not ready to send yet.
        //
        // Silent: the hold is dropped but the queue item stays, because the
        // pencil edits it in place rather than taking the words back to the
        // composer the way the "edit" button in the countdown row does.
        cancelHoldFor(item.queueId);
        v.queue[at].editing = true;
        v.queue[at].draft = v.queue[at].text || '';
        // The images are edited on the item itself; the snapshot is what Cancel
        // puts back, because wiping a picture needs a way to change its mind too.
        v.queue[at].savedImages = (v.queue[at].images || []).slice();
        renderQueue();
      });
      line.appendChild(edit);
    }

    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'queue-remove';
    rm.textContent = '\u00d7';
    rm.title = t('removeFromQueue');
    rm.setAttribute('aria-label', t('removeFromQueue'));
    rm.addEventListener('click', () => {
      const v = activeView();
      if (!v?.queue) return;
      const at = v.queue.findIndex((q) => q.queueId === item.queueId);
      if (at === -1) return;
      v.queue.splice(at, 1);
      renderQueue();
      // Removing the head may unblock the queue.
      if (v === activeView()) drainQueue(v);
    });
    line.appendChild(rm);
    line.appendChild(label);

    bar.appendChild(row);
  });

  // Rebuilding the rows throws away the countdown row that was mounted in one,
  // so put it back: a re-render (a second message queued, an item removed) must
  // not silently cancel the countdown.
  const held = view ? holds.get(view.tabId) : null;
  if (held && !held.finished && held.item?.queueId) {
    const target = bar.querySelector(`[data-queue-id="${held.item.queueId}"]`);
    if (target) target.appendChild(held.row);
  }
}

/**
 * Keep Save disabled while the text is empty.
 *
 * Saving an empty message would put a blank prompt into the queue that the AI
 * would then be asked to answer; the guard is here rather than in saveQueueEdit so
 * the button tells the user why it will not work.
 */
function updateKeepButton(item, row) {
  const save = row.querySelector('.queue-save');
  if (!save) return;
  // An empty draft is still a valid message when it carries a picture — the same
  // rule as the composer, where an image alone can be sent.
  save.disabled = !String(item.draft ?? '').trim() && !(item.images || []).length;
}

/**
 * Save an edited queue item back where it was.
 *
 * The item is never removed from the array, so its index is untouched — that is
 * what keeps it in place instead of sending it to the back of the queue.
 */
function saveQueueEdit(view, item) {
  const at = (view?.queue || []).findIndex((q) => q.queueId === item.queueId);
  if (at === -1) return;
  const draft = String(view.queue[at].draft ?? '').trim();
  if (!draft) return;
  view.queue[at].text = draft;
  view.queue[at].editing = false;
  delete view.queue[at].draft;
  delete view.queue[at].savedImages;
  // would send the old wording: release it.
  const held = holds.get(view.tabId);
  if (held && !held.finished && held.item === view.queue[at]) {
    held.finished = true;
    clearInterval(held.timer);
    holds.delete(view.tabId);
    held.row.remove();
  }
  renderQueue();
  updateSendState();
  drainQueue(view);
}

/** Close an edit without keeping the change. */
function cancelQueueEdit(view, item) {
  const at = (view?.queue || []).findIndex((q) => q.queueId === item.queueId);
  if (at === -1) return;
  const [removed] = view.queue.splice(at, 1);
  renderQueue();
  updateSendState();
  // Removing the head may unblock the queue.
  drainQueue(view);
  if (view !== activeView()) return;
  // "ยกเลิก" must never ship anything: the wording the AI ends up answering is
  // the editor's job to approve. Instead of lowering the message back into the
  // queue (where a finished turn picks it up at once), take it out entirely and
  // hand the words to the composer — the person decides there, Send or delete.
  // What comes back is what the field shows (the unsaved draft), not the stored
  // original, so dropping the row never eats what was being typed.
  input.value = String(removed.draft ?? removed.text ?? '');
  pendingImages = (removed.images || []).slice();
  renderAttachments();
  updateSendState();
  input.focus();
  showNotice(t('holdDropped'), 1800);
}

/**
 * Drag a queue row to a new position.
 *
 * Two handles start the same drag: the grip, and the row itself. Rows are moved
 * in the array as the pointer passes the midpoint of a neighbour, so the list you
 * see while dragging is the list that gets saved — no separate preview to keep
 * in sync. The reorder is written on drop rather than on every move, so a drag
 * that is cancelled changes nothing.
 *
 * Any row being edited is left alone: dragging it out from under the input would
 * lose what is being typed.
 */
function enableQueueDrag(row, handle) {
  // Buttons inside the row keep their own clicks; only the handle itself and the
  // row background start a drag.
  if (handle !== row && handle.tagName === 'BUTTON') {
    handle.draggable = false;
  }

  const begin = (e) => {
    const item = row.dataset.queueId;
    if (!item || row.classList.contains('editing')) return;
    dragState = { id: item, row };
    row.classList.add('dragging');
    // Only the pointer's own position is passed: the ghost is placed from that
    // pair, and any pre-adjusted value here would be overwritten on the first
    // pointermove, making the pill jump as the drag starts.
    showDragGhost(row, e.clientX, e.clientY);
    e.dataTransfer?.setData('text/plain', item);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  };

  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (handle === row) {
      // Clicking a button or the text field must not start a drag.
      if (e.target.closest('button, input')) return;
    }
    begin(e);
  });

  // Keyboard path: Alt+Up / Alt+Down moves a focused row.
  handle.addEventListener('keydown', (e) => {
    if (!e.altKey) return;
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    moveQueueItem(row.dataset.queueId, e.key === 'ArrowUp' ? -1 : 1);
  });
}

/**
 * The translucent copy of the row that follows the pointer while dragging.
 *
 * Without it the only feedback was the original row fading — which says *what* is
 * moving but not *where to*. A ghost under the cursor makes the drag feel like
 * picking the message up and carrying it.
 *
 * It is built from the row's own text rather than a snapshot of its nodes: a
 * cloned row would bring its buttons, and a click on a ghost must never do
 * anything.
 */
function showDragGhost(row, clientX, clientY) {
  hideDragGhost();
  if (!row) return;
  const ghost = document.createElement('div');
  ghost.className = 'queue-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  // A short label, not the whole message. The ghost is a tag that says what is
  // being carried; the words are already on screen in the row it came from, so
  // copying all of them made a full-width band that covered the list you were
  // dragging into — the one thing you need to see.
  const raw = row.querySelector('.queue-text')?.textContent || '';
  ghost.textContent = shortenGhost(raw);
  document.body.appendChild(ghost);
  queueGhost = ghost;
  // Where inside the row it was grabbed, so the pill starts under the pointer
  // instead of jumping to the row's top edge.
  queueGhostGrab = clientY - row.getBoundingClientRect().top;
  moveDragGhost(clientX, clientY);
}

/** Cut the ghost's label to a length that fits a small pill. */
function shortenGhost(text, limit = 32) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  // Iterate by code point: Thai vowels and tone marks are separate code points,
  // and slicing by UTF-16 units can cut a combining mark away from its base.
  const chars = [...flat];
  if (chars.length <= limit) return flat;
  return `${chars.slice(0, limit).join('').trimEnd()}…`;
}

/**
 * Put the ghost under the pointer.
 *
 * Both axes are driven from the event. Only Y was driven before, and the CSS
 * pinned the pill to `left: 8px` — so while dragging a queued message the label
 * sat at the far left edge of the window and ignored where the mouse was.
 *
 * The pill is kept inside the viewport on both edges: dragging toward the right
 * or bottom of the window used to push the label off-screen, where it could not
 * be read at the moment it mattered.
 */
function moveDragGhost(clientX, clientY) {
  if (!queueGhost) return;
  const w = queueGhost.offsetWidth || 0;
  const h = queueGhost.offsetHeight || 0;
  const margin = 8;
  // Sit just right of the cursor, vertically centred on where it was grabbed.
  const wantedX = clientX + 12;
  const wantedY = clientY - (queueGhostGrab != null ? queueGhostGrab : h / 2) - h / 2;
  const maxX = Math.max(margin, window.innerWidth - w - margin);
  const maxY = Math.max(margin, window.innerHeight - h - margin);
  const x = Math.min(Math.max(wantedX, margin), maxX);
  const y = Math.min(Math.max(wantedY, margin), maxY);
  queueGhost.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

function hideDragGhost() {
  if (!queueGhost) return;
  queueGhost.remove();
  queueGhost = null;
  queueGhostGrab = null;
}

/** Move one queue item by `delta` positions and repaint. */
function moveQueueItem(queueId, delta) {
  const view = activeView();
  if (!view?.queue || !queueId) return false;
  const from = view.queue.findIndex((q) => q.queueId === queueId);
  if (from === -1) return false;
  const to = from + delta;
  if (to < 0 || to >= view.queue.length) return false;
  const [item] = view.queue.splice(from, 1);
  view.queue.splice(to, 0, item);
  renderQueue();
  return true;
}

/**
 * Where the dragged row should go, from the pointer's position.
 *
 * Compares against each row's vertical midpoint so the swap happens exactly when
 * the pointer crosses the middle, which is what the eye expects.
 */
function queueDropIndex(clientY) {
  const bar = el('queueBar');
  if (!bar) return -1;
  const rows = [...bar.querySelectorAll('.queue-item')].filter((r) => !r.classList.contains('dragging'));
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i].getBoundingClientRect();
    if (clientY < r.top + r.height / 2) return i;
  }
  return rows.length;
}

/** Finish a drag on release: apply the move, or put the row back. */
function endQueueDrag(clientY) {
  if (!dragState) return;
  const { id, row } = dragState;
  dragState = null;
  hideDragGhost();
  row.classList.remove('dragging');
  const view = activeView();
  if (!view?.queue) {
    renderQueue();
    return;
  }
  const from = view.queue.findIndex((q) => q.queueId === id);
  if (from === -1) {
    renderQueue();
    return;
  }
  const [item] = view.queue.splice(from, 1);
  const target = queueDropIndex(clientY);
  // queueDropIndex counted the remaining rows, and the removed row is gone, so
  // the index is already the destination.
  const at = target < 0 ? view.queue.length : Math.min(target, view.queue.length);
  view.queue.splice(at, 0, item);
  renderQueue();
}

/** The row being dragged, or null. */
let dragState = null;

/** The translucent copy following the pointer, or null. */
let queueGhost = null;

/** How far down the row the pointer grabbed it, in px. */
let queueGhostGrab = null;

// The drag ends wherever the pointer is released, which may be outside the queue,
// so the listener is on the window rather than on the row.
window.addEventListener('pointerup', (e) => endQueueDrag(e.clientY));
window.addEventListener('pointercancel', () => endQueueDrag(-1));
// The ghost tracks the pointer everywhere, including outside the queue bar.
window.addEventListener('pointermove', (e) => {
  if (dragState) moveDragGhost(e.clientX, e.clientY);
});

async function submit() {
  const view = activeView();
  if (!view) return;
  /*
   * A conversation that is being summarised cannot take a message.
   *
   * The transcript is about to be replaced by the summary, so a prompt written
   * now would be answered against a chat that no longer exists — and the bar
   * saying "compacting" would be replaced by the turn's own activity, so the
   * person would have no way to tell why their message went somewhere strange.
   */
  if (view.compacting) {
    showNotice(t('compactingWait'), 2600);
    return;
  }
  const text = input.value.trim();
  if (!text && pendingImages.length === 0) return;

  // `/clear` is handled here, not by the model. It deletes this chat's text
  // and attached images after confirmation.
  if (text.toLowerCase() === '/clear') {
    showConfirmClear(view.tabId);
    return;
  }

  // Every other slash command too: "/compact" typed and sent used to reach the
  // model as those eight characters, which is why the command appeared to do
  // nothing. Commands with arguments are left alone by findSlashCommand.
  const named = pendingImages.length === 0 ? findSlashCommand(text) : null;
  if (named) {
    input.value = '';
    updateSendState();
    named.run();
    updateSendState();
    return;
  }

  // `@caveman …` becomes `/skill:caveman …` before anything is stored, so the
  // queue, the transcript and the session all see the command pi expands.
  const outgoing = await resolveForSend(text);
  // Sent on purpose again: the earlier take-back no longer applies to it.
  view.withdrawn?.delete(outgoing.trim());

  // Enter while the agent works steers the running turn: the model sees the
  // instruction after the current step, before its next call. Ctrl+Enter is
  // the queue path instead.
  if (view.busy) {
    // Blocks the answer already produced sit above this new message; hand them
    // to the history so the steer message cannot end up in the middle of them.
    if (view.liveMessages && view.liveMessages.length) {
      view.messages.push(...view.liveMessages);
      view.liveMessages = [];
    }
    const steerAt = Date.now();
    const steerWrap = renderUserMessage(outgoing, pendingImages, { ts: steerAt });
    const steerImages = pendingImages.slice();
    const steerSend = async () => {
      // The reply to this steer will arrive on the next turn. Remember that a
      // boundary is owed so `agent:turnStart` starts that reply below this
      // message instead of appending it to the block already streaming.
      view.steerPending = true;
      try {
        playSound('send');
        await api.sendPrompt(view.tabId, outgoing, steerImages, 'steer');
        showNotice(t('steerSent'), 2600);
      } catch (err) {
        showNotice(errorText(err));
      }
    };
    const hold = holdMessage(view, steerWrap, {
      text: outgoing,
      images: steerImages,
      send: steerSend,
      what: t('holdWhatSteer'),
    });
    view.messages.push({
      kind: 'user',
      text: outgoing,
      images: steerImages.slice(),
      ts: steerAt,
      pending: true,
      pendingAt: view.messages.length,
      holdId: hold.id,
    });
    pendingImages = [];
    renderAttachments();
    input.value = '';
    updateSendState();
    hideFileMenu();
    updateSendState();
    return;
  }

  showNotice(null);

  if (view.messages.length === 0) {
    view.label = outgoing ? outgoing.slice(0, 42) : 'Image';
  }

  const sentAt = Date.now();
  const bubble = renderUserMessage(outgoing, pendingImages, { ts: sentAt });
  // Where this copy belongs, recorded before the push: the same slot the queue
  // path keeps. Without it a copy the session could not be matched to was spliced
  // in at the end, i.e. under the answer it had started.
  const entry = {
    kind: 'user',
    text: outgoing,
    images: pendingImages.slice(),
    ts: sentAt,
    pending: true,
    pendingAt: view.messages.length,
  };
  view.messages.push(entry);

  const images = pendingImages.slice();
  pendingImages = [];
  renderAttachments();

  input.value = '';
  updateSendState();
  hideSlashMenu();
  view.liveAssistant = null;
  view.liveTools = null;
  view.liveMessages = [];
  setBusy(true);

  // Five seconds of grace on a message that has already gone: Enter is easy to
  // hit by accident, and a real turn starts immediately.
  offerUndoSend(view, bubble, entry, { text: outgoing, images });

  try {
    playSound('send');
    await api.sendPrompt(view.tabId, outgoing, images);
  } catch (err) {
    showNotice(errorText(err));
    setBusy(false);
  }
}

/**
 * A message that has already gone out, still within reach for five seconds.
 *
 * Enter is one keystroke and the message leaves the composer immediately, which
 * means a mistyped or mis-timed Enter starts a real turn. Rather than delay every
 * send with a countdown (which makes the app feel slower for people who never
 * mistype), the message goes at once and the row that appears under it offers
 * Edit and Cancel until the window closes. Taking it back stops the turn first —
 * the words are the user's again, so whatever the agent began is no longer wanted.
 */
function offerUndoSend(view, wrap, entry, { text, images }) {
  if (!wrap) return;

  const row = document.createElement('div');
  row.className = 'hold-row';

  const clock = document.createElement('span');
  clock.className = 'hold-clock';

  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'hold-btn';
  edit.textContent = t('holdEdit');

  const drop = document.createElement('button');
  drop.type = 'button';
  drop.className = 'hold-btn hold-drop';
  drop.textContent = t('holdCancel');

  row.append(clock, edit, drop);
  wrap.appendChild(row);

  let left = HOLD_SECONDS;
  const paint = () => {
    clock.textContent = t('undoCountdown', { n: left });
  };
  paint();

  const stop = () => {
    clearInterval(timer);
    row.remove();
  };

  const timer = setInterval(() => {
    left -= 1;
    if (left > 0) paint();
    else stop();
  }, 1000);

  const takeBack = async (taken) => {
    // A repaint can replace the transcript under us; a row that is no longer in
    // the document has nothing left to undo and must not delete a message.
    if (!row.isConnected) {
      stop();
      return;
    }
    stop();
    withdrawMessage(view, text);
    /*
     * Stop the turn *and* take the prompt back out of the session.
     *
     * Aborting alone left the message in the session, so the next repaint drew
     * it again under an"stopped responding" banner that described an abort the
     * user had asked for. Main owns both halves now, so what is on screen and what
     * is stored agree.
     */
    let removed = true;
    try {
      const res = await api.takeBackPrompt(view.tabId);
      removed = res?.ok !== false;
    } catch {
      // Nothing running yet is not an error.
    }
    const at = (view.messages || []).indexOf(entry);
    if (at !== -1) view.messages.splice(at, 1);
    wrap.remove();
    emptyState.hidden = (view.messages || []).length > 0;
    if (!removed) {
      // Saying nothing here would leave a message the reader believes they
      // cancelled; the words still come back below, which is the same promise
      // the Cancel row made.
      showNotice(t('undoSendPartial'), 2600);
    }
    if (taken) {
      input.value = text || '';
      pendingImages = (images || []).slice();
      renderAttachments();
      updateSendState();
      input.focus();
    } else {
      showNotice(t('holdDropped'), 1800);
    }
  };

  edit.addEventListener('click', () => takeBack(true));
  drop.addEventListener('click', () => takeBack(false));
}

sendBtn.addEventListener('click', submit);

/** Reflect the paused state on the button: label + which IPC a click will call. */
function setPaused(paused) {
  const view = activeView();
  if (view) view.paused = Boolean(paused);
  if (pauseBtn) {
    pauseBtn.textContent = t(paused ? 'play' : 'pause');
    pauseBtn.dataset.paused = paused ? '1' : '';
  }
}

pauseBtn.addEventListener('click', async () => {
  const view = activeView();
  if (!view) return;
  const next = !view.paused;
  setPaused(next);
  if (next) await api.pause(view.tabId);
  else await api.resume(view.tabId);
});
stopBtn.addEventListener('click', async () => {
  const view = activeView();
  // Ended on purpose, so no "the turn was cut off" line afterwards.
  if (view) view.stopped = true;
  if (view) await api.abort(view.tabId);
  setPaused(false);
});

/* ----------------------------- status panel ----------------------------- */

/**
 * Status is polled in the background so the user always sees a live credit
 * balance and a countdown to the refill. Countdown ticks every 15s locally
 * (no network), the numbers refresh every 90s and right after each turn.
 */
let usageRefillAt = null;
let usageTimer = null;
/** Last successful /me/stats payload — reused to re-render labels on language change. */
let lastUsage = null;

function setResets(text, title) {
  const node = el('usageResets');
  if (!node) return;
  node.textContent = text;
  node.title = title || '';
}

/** Recompute "Resets in ..." from the cached timestamp — no network call. */
function tickResets() {
  if (!usageRefillAt || Number.isNaN(usageRefillAt.getTime())) {
    setResets('—');
    return;
  }
  const diffMs = usageRefillAt.getTime() - Date.now();
  if (diffMs <= 0) {
    setResets(lang === 'th' ? 'ตอนนี้' : 'now');
    return;
  }

  // Same formatter as the tool cards, in countdown mode: under a minute used to
  // read "0 นาที", which looks like the reset already happened.
  const countdown = formatSpan(diffMs, { decimals: 0 });

  // Show the wall-clock moment too, so "8 h" is actionable: "| 13/11 10:00".
  const when = formatShortDateTime(usageRefillAt);
  setResets(`${countdown} | ${when}`, usageRefillAt.toLocaleString());
}

/**
 * Wall-clock time the way the app writes it: a colon between hours and minutes
 * in both languages, 24-hour for Thai (`14:21 น.`) and 12-hour with AM/PM for
 * English (`02:21 PM`, `02:21 AM`) — the shape each set of readers already
 * expects from the clock in the corner of their screen.
 */
function clockText(date) {
  const p = (n) => String(n).padStart(2, '0');
  const minutes = p(date.getMinutes());
  if (lang === 'th') return `${p(date.getHours())}:${minutes} น.`;
  const h24 = date.getHours();
  // Midnight and noon are 12, never 00 — the reason 12-hour clocks read
  // `12:07 AM` rather than `00:07 AM`.
  const hours = p(h24 % 12 === 0 ? 12 : h24 % 12);
  return `${hours}:${minutes} ${h24 < 12 ? 'AM' : 'PM'}`;
}

/** `13/11 10:00 น.` — short, local, unambiguous enough for a countdown hint. */
function formatShortDateTime(date) {
  const p = (n) => String(n).padStart(2, '0');
  const d = `${p(date.getDate())}/${p(date.getMonth() + 1)}`;
  return `${d} ${clockText(date)}`;
}

/**
 * A saved chat's date, written the same way in every locale.
 *
 * The list used `toLocaleString()`, which follows whatever Windows is set to:
 * the same chat read "11/17/2026" on one machine and "17/11/2026" on another, and
 * in Thai it printed a Gregorian year in the middle of Thai text. Day/month/year
 * is what the rest of the app already uses, and Thai readers count the year in the
 * Buddhist era — 2026 is 2569 — so the year is converted for `th` only. English
 * keeps the calendar year, and both keep the order. The clock follows the
 * language too, through `clockText`.
 */
function formatSessionDate(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  const year = date.getFullYear() + (lang === 'th' ? 543 : 0);
  const d = `${p(date.getDate())}/${p(date.getMonth() + 1)}/${year}`;
  return `${d} ${clockText(date)}`;
}

/**
 * Numbers that move are easier to trust than numbers that jump.
 *
 * The credits and the context percentage arrived in jumps — one value per turn,
 * written straight into the element — so a reader could not tell 84% from a
 * reading that was two minutes old, and could not see whether a turn had just
 * eaten a third of the window. Counting between the old and the new value (420
 * ms, eased out) makes the size of the change legible instead of merely the
 * result. `dataset.value` is the number actually on screen, so two updates
 * arriving quickly continue from what the eye last saw rather than from a value
 * that was never painted.
 */
const NUMBER_FX_KEY = 'ntapi.numberFx';
const NUMBER_TWEEN_MS = 1200;
const NUMBER_FLASH_MS = 460;
const numberTweens = new WeakMap();

/** Cosmetic, so localStorage is where it belongs; only an old "off" turns it off. */
function numberFxEnabled() {
  try {
    return localStorage.getItem(NUMBER_FX_KEY) !== '0';
  } catch {
    return true;
  }
}

/**
 * 84.3 while it runs, 84 when it lands.
 *
 * Rounding every frame would show the same integer for most of a second and
 * then move in one step; the decimal is what makes the count read as a count
 * rather than a picture that sometimes changes.
 */
function pctText(value, live) {
  return `${live ? value.toFixed(1) : String(Math.round(value))}%`;
}

/** A short lift in colour when a number arrives, so the eye catches the tick. */
function flashNumber(node) {
  if (!node || !node.classList) return;
  node.classList.remove('num-pop');
  // Two updates landing back to back would otherwise reuse a finished animation.
  void node.offsetWidth;
  node.classList.add('num-pop');
  setTimeout(() => node.classList.remove('num-pop'), NUMBER_FLASH_MS + 80);
}

function paintNumber(node, target, format = (v) => String(Math.round(v)), options = {}) {
  // A table of six figures is not six arrivals: flashing every one of them at
  // once reads as a strobe, so callers that paint a column pass flash: false.
  const wantsFlash = options.flash !== false;
  if (!node || typeof target !== 'number' || !Number.isFinite(target)) return;
  const shown = Number(node.dataset ? node.dataset.value : NaN);
  if (node.dataset) node.dataset.value = String(target);
  const from = Number.isFinite(shown) ? shown : target;

  const pending = numberTweens.get(node);
  if (pending) cancelAnimationFrame(pending);

  const still = typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
  if (still || from === target || !numberFxEnabled()) {
    node.textContent = format(target, false);
    if (wantsFlash && from !== target) flashNumber(node);
    return;
  }

  const started = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - started) / NUMBER_TWEEN_MS);
    const eased = 1 - Math.pow(1 - k, 3);
    node.textContent = format(from + (target - from) * eased, k < 1);
    if (k < 1) {
      numberTweens.set(node, requestAnimationFrame(step));
    } else {
      numberTweens.delete(node);
      node.textContent = format(target, false);
      if (wantsFlash) flashNumber(node);
    }
  };
  numberTweens.set(node, requestAnimationFrame(step));
}

/** Paint the credits / percentage / bar from a /me/stats payload. */
function applyUsageLabels(d) {
  const remaining = d.remaining_credits_today;
  const allowance = d.allowance_credits;
  const bonus = d.bonus_wallet_credits ?? d.premium_credits;

  if (typeof remaining === 'number' && typeof allowance === 'number' && allowance > 0) {
    paintNumber(el('usageCost'), remaining, (v) => `${Math.round(v).toLocaleString()} / ${allowance.toLocaleString()}`);
    const usedPct = Math.max(0, Math.min(100, Math.round((1 - remaining / allowance) * 100)));
    el('usageCost').title = `${usedPct}%`;

    const fill = el('usageBarFill');
    fill.style.width = `${usedPct}%`;
    // Green while comfortable, amber when getting low, red when nearly gone.
    fill.className = 'usage-bar-fill' + (usedPct >= 90 ? ' danger' : usedPct >= 70 ? ' warn' : '');
    paintNumber(el('usagePct'), usedPct, pctText);
    el('usageUsed').textContent = t('spent', {
      n: (allowance - remaining).toLocaleString(),
      total: allowance.toLocaleString(),
    });
  } else {
    el('usageBarFill').style.width = '0%';
    el('usagePct').textContent = '—';
    el('usageUsed').textContent = '';
    if (typeof remaining === 'number') {
      paintNumber(el('usageCost'), remaining, (v) => Math.round(v).toLocaleString());
    } else {
      el('usageCost').textContent = '—';
      el('usageCost').removeAttribute('data-value');
    }
  }

  el('usageTokens').textContent =
    typeof bonus === 'number' && bonus > 0 ? `+${bonus.toLocaleString()}` : '0';
  el('usageContext').textContent = d.lane || d.tier || '—';

  usageRefillAt =
    typeof d.refill_at === 'string' && !Number.isNaN(new Date(d.refill_at).getTime())
      ? new Date(d.refill_at)
      : null;
  tickResets();
}

async function refreshUsage({ silent = false } = {}) {
  if (!silent) {
    el('usageCost').textContent = '…';
    el('usageCost').removeAttribute('data-value');
  }
  let res;
  try {
    res = await api.fetchUsage();
  } catch (err) {
    res = { ok: false, error: err?.message || String(err) };
  }

  if (!res || !res.ok) {
    lastUsage = null;
    el('usageCost').textContent = 'n/a';
    el('usageCost').removeAttribute('data-value');
    el('usageCost').title = res?.error || '';
    el('usageTokens').textContent = '—';
    el('usageContext').textContent = '—';
    el('usageBarFill').style.width = '0%';
    el('usagePct').textContent = '—';
    el('usageUsed').textContent = '';
    usageRefillAt = null;
    setResets('—');
    return;
  }

  lastUsage = res.data || {};
  applyUsageLabels(lastUsage);
}

function startUsagePolling() {
  stopUsagePolling();
  refreshUsage({ silent: true });
  // Numbers every 90s, countdown every 15s.
  usageTimer = setInterval(() => refreshUsage({ silent: true }), 90000);
  setInterval(tickResets, 15000);
}

function stopUsagePolling() {
  if (usageTimer) {
    clearInterval(usageTimer);
    usageTimer = null;
  }
}

el('refreshUsage').addEventListener('click', () => refreshUsage());

/* ------------------------- status pill (topbar) ------------------------- */

/*
 * The pill carries the three numbers worth a glance; this popover carries the
 * rest. It is a read-out first and a control second, so the pointer opens it:
 * hovering after a short delay (a pointer crossing the topbar on its way
 * somewhere else must not flash a panel), closing after a longer one, which is
 * the gap between the pill and the panel itself.
 *
 * A click pins it. Without that, the button inside could not be pressed — the
 * panel would close the moment the pointer left the pill. Escape and a click
 * outside always close, pinned or not.
 */
const STATUS_OPEN_DELAY_MS = 110;
const STATUS_CLOSE_DELAY_MS = 260;

/* --------------------------- token usage --------------------------- */

/*
 * The figures arrive from the main process with every tab state; this only
 * formats them. USD → THB is fetched lazily — the first time a paid figure has
 * to be shown — and kept for the session, so the panel never turns into a
 * periodic call to a currency service.
 */
let usdThb = null;
/** When the rate on screen was fetched, and when the last attempt was made. */
let usdThbAt = 0;
let usdThbTriedAt = 0;
/** The rate moves slowly; six hours is what the main process caches anyway. */
const USD_THB_TTL = 6 * 60 * 60 * 1000;
/** A failed lookup retries after a minute, not on every repaint. */
const USD_THB_RETRY = 60 * 1000;

async function ensureUsdThb({ force = false } = {}) {
  const now = Date.now();
  if (!force && usdThb && now - usdThbAt < USD_THB_TTL) return;
  if (!force && now - usdThbTriedAt < USD_THB_RETRY) return;
  usdThbTriedAt = now;
  try {
    const res = await api.getUsdThb?.();
    const rate = Number(res && res.rate);
    if (Number.isFinite(rate) && rate > 0) {
      usdThb = rate;
      usdThbAt = now;
    }
  } catch {
    // The dollar figure already on screen is still true; retry later.
  }
  if (usdThb) {
    if (statusPopoverOpen()) paintTokenUsage();
    if (typeof paintProviderMeter === 'function') paintProviderMeter(activeView());
  }
}

// A window left open for days should follow the market rather than a rate from
// the morning it was launched. One request every six hours, the same interval
// the main process caches for.
setInterval(() => ensureUsdThb({ force: true }), USD_THB_TTL);

/** A price the provider charged: baht when the program speaks Thai, dollars otherwise. */
function costText(usage) {
  const usd = Number(usage.costUsd || 0);
  if (usd > 0) {
    if (lang === 'th') {
      if (usdThb) return `฿${(usd * usdThb).toFixed(2)}`;
      ensureUsdThb();
      return `$${usd.toFixed(2)}`;
    }
    return `$${usd.toFixed(2)}`;
  }
  // A zero is only "free" when we know why: either the provider is free by
  // design, or it told us a price and that price was zero. Otherwise the price
  // is simply unknown, and saying "free" would be a lie.
  if (usage.free || usage.costReported) return t('tokFree');
  return t('tokNoPrice');
}

/**
 * The same money rule for figures quoted outside a usage total — a provider's
 * published price, for instance. Thai readers get baht once the rate is known;
 * until then the dollar figure is still true, so it stays.
 */
function moneyText(usd) {
  const value = Number(usd);
  if (!Number.isFinite(value)) return '—';
  if (lang === 'th') {
    if (usdThb) return `฿${(value * usdThb).toFixed(2)}`;
    ensureUsdThb();
  }
  return `$${value.toFixed(2)}`;
}

/** Which symbol the figures on screen are in, for the unit label beside them. */
function moneyUnit() {
  return lang === 'th' && usdThb ? t('tokUnitBaht') : 'USD';
}

function paintTokenUsage(view = activeView()) {
  // The chat these figures belong to: refreshed with them, so a chat switch
  // while the panel is open names the new chat.
  paintChatInfo(view);
  const set = (id, text) => { const node = el(id); if (node) node.textContent = text; };
  const num = (value) => Number(value || 0).toLocaleString('en-US');
  /**
   * These totals are counters, not estimates: they arrive already spent, so
   * counting them in costs nothing and says more than a jump does — 5.4M
   * becoming 5.5M is a round of reading, not a blink.
   */
  const count = (id, value) => {
    const node = el(id);
    if (node) paintNumber(node, Number(value) || 0, num, { flash: false });
  };
  const usage = view && view.usage ? view.usage : null;
  const head = el('tokPrevHead');
  const list = el('tokPrevList');

  if (!usage || !usage.calls) {
    // Same rule as the context meter: an empty payload on a panel that already
    // shows figures for this chat is not news, so it does not blank the table.
    const sameChat = list && list.dataset.tab === String(view && view.tabId);
    if (sameChat && el('tokTotal') && el('tokTotal').dataset.value !== undefined) return;
    if (list) list.dataset.tab = String((view && view.tabId) || '');
    for (const id of ['tokTotal', 'tokSent', 'tokSentNew', 'tokSentCache', 'tokReceived', 'tokSentPlus', 'tokCost']) {
      set(id, '—');
      // A cleared figure must not count from a number that is no longer true.
      el(id)?.removeAttribute('data-value');
    }
    set('tokCostUnit', moneyUnit());
    set('tokCalls', t('tokNone'));
    if (head) head.hidden = true;
    if (list) list.replaceChildren();
    return;
  }

  set('tokCalls', t('tokCalls', { n: usage.calls }));
  count('tokTotal', usage.total);
  count('tokSent', usage.sentAll);
  count('tokSentNew', usage.input);
  count('tokSentCache', usage.cache);
  count('tokReceived', usage.received);
  count('tokSentPlus', usage.sentPlusReplied);
  set('tokCost', costText(usage));
  // The unit follows the figure: baht when the amount is in baht, USD otherwise.
  set('tokCostUnit', moneyUnit());

  // The turn on screen against the one before it. The main process already
  // worked out what changed, so this only has to put it on the line.
  const recent = Array.isArray(usage.recent) ? usage.recent : [];
  if (head) head.hidden = recent.length === 0;
  if (!list) return;
  /*
   * Rebuilding these rows on every paint made the panel blink: the two turn rows
   * were thrown away and re-made whenever anything upstream repainted, and an
   * empty box for one frame reads exactly like a flicker. The rows are only
   * rebuilt when what they say changes.
   */
  const rowKey = `${lang}|${recent.map((turn) => `${turn.fresh}:${turn.delta ? turn.delta.fresh : 'x'}`).join('~')}`;
  if (list.dataset.rowKey === rowKey) return;
  list.dataset.rowKey = rowKey;
  list.replaceChildren(
    ...recent.map((turn, index) => {
      const isNow = index === recent.length - 1;
      const row = document.createElement('div');
      row.className = 'tok-row tok-turn-row' + (isNow ? ' tok-turn-now' : '');
      const label = document.createElement('span');
      label.className = 'tok-label';
      label.textContent = isNow ? t('tokTurnNow') : t('tokTurnPrev');
      const value = document.createElement('span');
      value.className = 'tok-value mono';
      value.textContent = num(turn.fresh);
      const delta = document.createElement('span');
      delta.className = 'tok-delta mono';
      delta.textContent = deltaText(turn.delta && turn.delta.fresh);
      if (turn.delta) {
        delta.classList.add(turn.delta.fresh < 0 ? 'down' : 'up');
        delta.title = `${t('tokSentNew')} ${deltaText(turn.delta.input)} · ${t('tokReceived')} ${deltaText(turn.delta.received)} · ${t('tokSentCache')} ${deltaText(turn.delta.cache)}`;
      }
      row.append(label, value, delta);
      return row;
    }),
  );
}

/** `+1,204` when the turn grew, `−318` when it shrank, `—` when there is nothing to compare. */
function deltaText(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return n === 0 ? '±0' : '—';
  return `${n > 0 ? '+' : '−'}${Math.abs(n).toLocaleString('en-US')}`;
}
let statusHoverTimer = null;
let statusPinned = false;

function statusPopoverOpen() {
  const pop = el('statusPopover');
  return Boolean(pop && !pop.hidden);
}

/**
 * Where the panel hangs: under the pill, centred on it, but computed once.
 *
 * The CSS used to centre it from the pill's own width, so the panel inherited
 * every wobble of the row above it — a credits pair appearing moved it 117px.
 * Measuring once per open keeps the box still; the clamp keeps it on screen when
 * the tab sits at either end of the row.
 */
function placeStatusPopover() {
  const pop = el('statusPopover');
  const pill = el('statusPill');
  if (!pop || !pill || pop.hidden) return;
  const r = pill.getBoundingClientRect();
  const w = pop.offsetWidth || 252;
  const h = pop.offsetHeight || 0;
  const margin = 8;
  const left = Math.max(margin, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - margin));
  const top = Math.max(margin, Math.min(r.bottom + 8, window.innerHeight - h - margin));
  // `position: fixed` is measured from the window only when no ancestor creates a
  // containing block. #topbar has a backdrop-filter, which does, so its origin sits
  // at the topbar's corner (260px right of the window edge with the sidebar open).
  // Measure that origin once and subtract it, so the panel lands on the pill.
  pop.style.left = '0px';
  pop.style.top = '0px';
  const origin = pop.getBoundingClientRect();
  pop.style.left = `${Math.round(left - origin.left)}px`;
  pop.style.top = `${Math.round(top - origin.top)}px`;
}

function setStatusPopover(open) {
  const pop = el('statusPopover');
  const pill = el('statusPill');
  if (!pop || !pill) return;
  pop.hidden = !open;
  pill.setAttribute('aria-expanded', open ? 'true' : 'false');
  // Painted on open rather than on every event: the panel is the only place
  // these numbers are visible, so nothing else has to keep them current.
  if (open) {
    paintTokenUsage();
    placeStatusPopover();
  }
  if (!open) statusPinned = false;
}

// A resize is a real move of the pill; anything else that changes width inside
// the row is not allowed to drag the panel along.
window.addEventListener('resize', () => placeStatusPopover());

function cancelStatusHover() {
  if (!statusHoverTimer) return;
  clearTimeout(statusHoverTimer);
  statusHoverTimer = null;
}

function queueStatusPopover(open, delay) {
  cancelStatusHover();
  statusHoverTimer = setTimeout(() => {
    statusHoverTimer = null;
    // A pinned panel ignores the pointer leaving; only an explicit close unpins.
    if (!open && statusPinned) return;
    setStatusPopover(open);
  }, delay);
}

el('statusPill').addEventListener('click', () => {
  if (statusPopoverOpen() && statusPinned) {
    setStatusPopover(false);
    return;
  }
  statusPinned = true;
  cancelStatusHover();
  setStatusPopover(true);
});

const statusStripEl = el('statusStrip');
statusStripEl.addEventListener('pointerenter', () => queueStatusPopover(true, STATUS_OPEN_DELAY_MS));
// `pointerleave` on the strip, not the pill: moving from the pill into the panel
// is not leaving, which is what lets someone reach the refresh button.
statusStripEl.addEventListener('pointerleave', () => queueStatusPopover(false, STATUS_CLOSE_DELAY_MS));

el('statusPopover').addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  // Escape belongs to the popover while it is open, not to the dialog or the
  // command palette behind it.
  e.stopPropagation();
  setStatusPopover(false);
  el('statusPill').focus();
});

document.addEventListener('pointerdown', (e) => {
  if (!statusPopoverOpen()) return;
  if (e.target && e.target.closest && e.target.closest('#statusStrip')) return;
  cancelStatusHover();
  setStatusPopover(false);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && statusPopoverOpen()) {
    cancelStatusHover();
    setStatusPopover(false);
  }
});


// Language toggle: saves the choice so it survives a restart.
el('langBtn').addEventListener('click', () => setLanguage(lang === 'en' ? 'th' : 'en'));

// Theme toggle, right below Settings: one click, remembered across restarts.
el('themeBtn')?.addEventListener('click', () => setTheme(currentTheme() === 'light' ? 'dark' : 'light'));

// Chat background: Settings → Appearance.
el('chatBgPick')?.addEventListener('click', () => pickChatBackground());
el('chatBgClear')?.addEventListener('click', () => clearChatBackground());
// A shortcut, because the chip is small and the sidebar can be narrow. `T` alone
// is typing, so this needs the modifier every keyboard already has.
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
  if (e.key !== 't' && e.key !== 'T') return;
  const target = e.target;
  // Not while typing, and not inside the settings overlay where T means nothing.
  if (target && /^(INPUT|TEXTAREA)$/.test(target.tagName)) return;
  if (target && target.isContentEditable) return;
  e.preventDefault();
  setTheme(currentTheme() === 'light' ? 'dark' : 'light');
});

/* ------------------------- browser control chip ------------------------- */

let browserState = { enabled: false, connected: false, port: 0, installed: true, mode: 'internal', extensionConnected: false, internalTabs: 0 };

function hostOf(url) {
  try {
    return new URL(String(url)).hostname;
  } catch {
    return '';
  }
}

function browserMode() {
  return browserState.mode === 'extension' ? 'extension' : 'internal';
}

function renderBrowserEngine() {
  const mode = browserMode();
  for (const [id, value] of [['browserEngineInternal', 'internal'], ['browserEngineExtension', 'extension']]) {
    const btn = el(id);
    if (!btn) continue;
    const active = mode === value;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  const internalNote = el('browserInternalNote');
  if (internalNote) internalNote.hidden = mode !== 'internal';
  const debugNote = el('browserDebugBarNote');
  if (debugNote) debugNote.hidden = mode === 'internal';
}

function renderBrowserChip() {
  const btn = el('browserBtn');
  if (!btn) return;
  const dot = btn.querySelector('.dot');
  const state = browserState.connected ? 'on' : 'waiting';
  if (dot) dot.className = `dot ${state}`;
  btn.title = t(state === 'on' ? (browserMode() === 'internal' ? 'browserChipInternalOn' : 'browserChipOn') : 'browserChipWaiting');
}

function renderBrowserDialog() {
  const line = el('browserStatusLine');
  if (line) {
    const mode = browserMode();
    const key = mode === 'internal' ? 'browserInternalReady' : browserState.connected ? 'browserConnected' : 'browserWaiting';
    line.textContent = t(key);
  }
  renderBrowserEngine();
}

async function setBrowserEngine(mode) {
  if (typeof api.browserSetEngine !== 'function') return;
  try {
    const status = await api.browserSetEngine(mode);
    if (status) browserState = { ...browserState, ...status };
    if (!browserState.enabled) clearActivity();
  } catch {}
  renderBrowserChip();
  renderBrowserDialog();
}

function describeActivity(entry) {
  const where = entry.host ? `${entry.host} · ` : '';
  const what = entry.ref || entry.selector || '';
  const mark = entry.ok ? '✓' : `✗ ${t('activityFailed')}`;
  return `${where}${entry.cmd}${what ? ` ${what}` : ''} ${mark}`;
}

function pushActivity(entry) {
  const strip = el('activityStrip');
  const lines = el('activityLines');
  if (!strip || !lines) return;
  // One line, always the newest: the strip is a "what is it doing right now"
  // readout. A scrolling history belongs in the transcript's tool cards.
  lines.replaceChildren();
  const row = document.createElement('div');
  row.className = `activity-line${entry.ok ? '' : ' bad'}`;
  row.textContent = describeActivity(entry);
  row.title = row.textContent;
  lines.appendChild(row);
  strip.hidden = false;
}

function clearActivity() {
  const strip = el('activityStrip');
  const lines = el('activityLines');
  if (lines) lines.textContent = '';
  if (strip) strip.hidden = true;
}

async function refreshBrowserStatus() {
  try {
    const status = await api.browserStatus();
    browserState = { ...browserState, ...status };
  } catch {}
  renderBrowserChip();
  renderBrowserDialog();
}

async function openBrowserDialog() {
  el('browserOverlay').hidden = false;
  renderBrowserDialog();
  // Nothing in the dialog changes state, so focus lands on the way out.
  el('browserClose').focus();
}

el('browserBtn').addEventListener('click', async () => {
  // The chip only opens the dialog. Turning control on (and off) is the on/off
  // pill's job: a status dot should not make that decision.
  await openBrowserDialog();
});

el('browserOpenFolder').addEventListener('click', async () => {
  const res = await api.browserOpenFolder().catch(() => null);
  if (res && !res.ok) showToast({ title: t('browserTitle'), body: t('browserNotInstalled') });
});

el('browserCopyUrl').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText('chrome://extensions');
    showToast({ title: t('browserTitle'), body: t('browserCopied') });
  } catch {}
});

el('browserOpenBrowser')?.addEventListener('click', async () => {
  try {
    const res = await api.browserOpenWindow();
    if (res && res.ok === false) {
      showToast({ title: t('browserTitle'), body: t('browserOpenFailed') });
      return;
    }
    el('browserOverlay').hidden = true;
  } catch {
    showToast({ title: t('browserTitle'), body: t('browserOpenFailed') });
  }
});

el('browserEngineInternal')?.addEventListener('click', () => setBrowserEngine('internal'));
el('browserEngineExtension')?.addEventListener('click', () => setBrowserEngine('extension'));

el('browserClose').addEventListener('click', () => {
  el('browserOverlay').hidden = true;
});

if (typeof api.onBrowserStatus === 'function') {
  api.onBrowserStatus((status) => {
    browserState = { ...browserState, ...status };
    if (!browserState.enabled) clearActivity();
    renderBrowserChip();
    renderBrowserDialog();
  });
}

if (typeof api.onBrowserActivity === 'function') {
  api.onBrowserActivity(({ entry }) => {
    if (entry) pushActivity(entry);
  });
}

// Refresh the balance as soon as a turn ends — it just spent credits.
api.onSettled(() => refreshUsage({ silent: true }));

// Keyboard shortcuts for tabs.
window.addEventListener('keydown', (e) => {
  if (!e.ctrlKey) return;
  if (e.key === 't') {
    e.preventDefault();
    el('newSession').click();
  } else if (e.key === 'w') {
    e.preventDefault();
    if (activeTabId) closeTab(activeTabId);
  } else if (e.key === 'Tab') {
    e.preventDefault();
    const ids = [...views.keys()];
    if (ids.length < 2) return;
    const i = ids.indexOf(activeTabId);
    const next = ids[(i + (e.shiftKey ? -1 : 1) + ids.length) % ids.length];
    activate(next);
  }
});

/* --------------------------- event wiring --------------------------- */

function viewFor(payload) {
  const view = views.get(payload.tabId);
  return view || null;
}

function ensureLive(view) {
  if (payloadTabIsActive(view)) {
    if (!view.liveAssistant || !document.body.contains(view.liveAssistant)) {
      view.liveAssistant = addMessage('assistant', undefined, modelStamp(view.model, view.models));
      view.liveTools = view.liveAssistant.querySelector('.tools');
      // A rebuilt bubble carries no chips: repaint them from the view's own state, so
      // a repaint in the middle of a turn does not read as "nothing is running".
      syncActivity(view);
    }
    return view.liveAssistant;
  }
  // Background tab: build nodes off-screen so history stays correct on switch.
  if (!view.liveAssistant) {
    view.liveAssistant = document.createElement('div');
    view.liveTools = document.createElement('div');
  }
  return view.liveAssistant;
}

const payloadTabIsActive = (view) => view && view.tabId === activeTabId;

/**
 * Point `view.liveAssistant` back at the bubble the running turn is writing into.
 *
 * A repaint (a tab switch, a reload, a restored view) throws every node away, so
 * the pointer the turn was using is gone. Without re-attaching it, the next tool
 * call built a *second* bubble at the bottom and painted its chip there: the
 * status of the running turn sat below the turn it belonged to, and coming back
 * to a tab mid-turn looked like two separate jobs. Nothing is appended unless
 * there is no reply to attach to at all.
 */
function adoptLiveBubble(view, bubble, explicit) {
  if (!view || !view.busy || !payloadTabIsActive(view)) return;
  if (explicit) {
    // Main said where the running turn starts, and no bubble was drawn for it:
    // the turn has not answered yet, so there is nothing to adopt. Leaving the
    // pointer empty makes the next tool call open its own bubble instead of
    // growing the finished reply above.
    if (!bubble || !document.body.contains(bubble)) {
      view.liveAssistant = null;
      view.liveTools = null;
      return;
    }
    view.liveAssistant = bubble;
    view.liveTools = bubble.querySelector('.tools');
    syncActivity(view);
    return;
  }
  // A state from a build that did not send a turn boundary: the last reply is the
  // only clue there is, and adopting it beats opening a second bubble below it.
  const wraps = transcript.querySelectorAll('.msg.assistant');
  const last = wraps[wraps.length - 1];
  if (!last) return;
  view.liveAssistant = last;
  view.liveTools = last.querySelector('.tools');
  syncActivity(view);
}

/**
 * The bubble the agent is writing into right now.
 *
 * An assistant message used to hold exactly one `.body`, because one turn was
 * assumed to produce one block of prose. It does not: the agent states a plan,
 * calls a tool, then reports again, and each of those is a separate block. The
 * text bubbles are therefore a list, and "the current one" is the last child.
 */
/**
 * Finish the bubble being written and make the next text start a new one.
 *
 * Called at a real boundary in the agent's output — a tool call, which always
 * separates one statement from the next.
 *
 * The bubble being closed is narration, not the answer: it says what the agent
 * is about to do, and a tool result follows it. Long narration was the reason a
 * single turn could fill the whole transcript with prose that nobody needs to
 * read twice, so it is wrapped in a collapsible "stepped through N notes" line.
 * The *last* block of a turn is never sealed, so the real answer always shows.
 */
function sealBody(wrap) {
  const bodies = wrap.querySelectorAll('.body');
  const last = bodies[bodies.length - 1];
  if (last && (last.__fpText || '').trim()) {
    last.__fpDone = true;
    collapseNarration(wrap, last);
  }
}

/**
 * Put one narration block behind a one-line toggle.
 *
 * Built lazily so a turn whose agent calls no tools — one block, nothing after
 * it — never grows a toggle at all. Re-labeling is centralised so the count in
 * "Stepped through 3 notes" stays right as the turn goes on.
 */
function collapseNarration(wrap, body) {
  // Already wrapped (a replay may seal the same node twice).
  if (body.parentElement?.classList.contains('narration')) return;

  let group = wrap.querySelector('.narration-group');
  if (!group) {
    group = document.createElement('div');
    group.className = 'narration-group';
    group.hidden = true;

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'narration-toggle';
    toggle.setAttribute('aria-expanded', 'false');

    const list = document.createElement('div');
    list.className = 'narration-list';
    list.hidden = true;

    toggle.addEventListener('click', () => {
      const open = list.hidden;
      list.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      const chev = toggle.querySelector('.narration-chevron');
      if (chev) chev.textContent = open ? '\u25be' : '\u25b8';
      if (open) scrollToBottom();
    });

    toggle.append(
      Object.assign(document.createElement('span'), { className: 'narration-chevron', textContent: '\u25b8' }),
      Object.assign(document.createElement('span'), { className: 'narration-text' })
    );
    group.append(toggle, list);
    // The group sits where the first note was, so reading order is preserved.
    body.parentElement.insertBefore(group, body);
  }

  const item = document.createElement('div');
  item.className = 'narration';
  item.appendChild(body);
  group.querySelector('.narration-list').appendChild(item);
  group.hidden = false;
  labelNarration(group);
}

/** Keep the summary line in step with how many notes are folded away. */
function labelNarration(group) {
  const text = group.querySelector('.narration-text');
  const bodies = [...group.querySelectorAll('.narration .body')];
  const n = bodies.length;
  if (text) text.textContent = n === 1 ? t('narrationOne') : t('narrationMany', { n });

  //
  // The two newest notes, still readable while the rest stays folded.
  //
  // A run can stop because it is waiting for the person at the keyboard —
  // "open this page and collect the log" — and that sentence used to be hidden
  // inside the folded notes, so the wait was invisible unless the notes were
  // opened and left open. Two lines are enough to see the current instruction
  // next to the one before it, and old ones drop off as new notes arrive.
  //
  let preview = group.querySelector('.narration-latest');
  if (!preview) {
    preview = document.createElement('div');
    preview.className = 'narration-latest';
    group.insertBefore(preview, group.querySelector('.narration-list'));
  }
  preview.replaceChildren();
  for (const body of bodies.slice(-2)) {
    const line = (body.textContent || '').replace(/\s+/g, ' ').trim();
    if (!line) continue;
    preview.appendChild(
      Object.assign(document.createElement('div'), {
        className: 'narration-latest-row',
        textContent: line.length > 200 ? `${line.slice(0, 197)}\u2026` : line,
      })
    );
  }
  preview.hidden = preview.childElementCount === 0;
}

function currentBody(wrap) {
  const bodies = wrap.querySelectorAll('.body');
  const last = bodies[bodies.length - 1];
  // A sealed bubble is finished: writing into it would append the new block to
  // the old one, so a fresh bubble goes below instead.
  if (last && !last.__fpDone) return last;
  const created = document.createElement('div');
  created.className = 'body';
  wrap.appendChild(created);
  return created;
}

/**
 * The live block a delta belongs to: the last one unless it was sealed by a
 * text end or a tool call, in which case a new block starts below.
 *
 * Everything the stream produces is recorded here, even while the tab is on
 * screen. The DOM is only a drawing of this, so a repaint — a chat switch, a
 * history event — rebuilds the unfinished answer instead of losing it.
 */
function liveEntry(view) {
  const live = (view.liveMessages = view.liveMessages || []);
  const last = live[live.length - 1];
  if (last && last.kind === 'assistant' && !last.sealed) return last;
  // The reply keeps the model that was in effect when it started, so a repaint
  // mid-turn still labels it correctly.
  const made = { kind: 'assistant', text: '', thinking: '', tools: [] };
  const stamp = modelStamp(view.model, view.models);
  if (stamp) made.model = stamp;
  live.push(made);
  return made;
}

/**
 * Streaming text is drawn once a frame, not once a delta.
 *
 * A provider can send dozens of deltas a second, and every one of them used to
 * re-parse the whole answer so far and rebuild its HTML. The cost therefore grew
 * with the length of the reply, and a long turn spent its time in the markdown
 * renderer instead of responding to the window. The arriving text is still kept on
 * the element immediately; only the drawing is coalesced into the next frame.
 */
const streamBodiesAwaitingPaint = new Set();
let streamPaintFrame = 0;

function paintStreamBody(body) {
  streamBodiesAwaitingPaint.add(body);
  if (streamPaintFrame) return;
  streamPaintFrame = requestAnimationFrame(() => {
    streamPaintFrame = 0;
    const bodies = [...streamBodiesAwaitingPaint];
    streamBodiesAwaitingPaint.clear();
    for (const node of bodies) {
      // A repaint can replace the bubble while the frame is pending; drawing into
      // the detached one would throw the work away and keep the new one empty.
      if (!node.isConnected) continue;
      try {
        MD.renderInto(node, node.__fpText || '', { streaming: true, copiedLabel: t('copied') });
      } catch (err) {
        // One unrenderable block must not take the rest of the frame with it.
        console.error('[stream] render failed', err);
      }
    }
    followStream();
  });
}

api.onDelta((p) => {
  const view = viewFor(p);
  if (!view) return;
  const entry = liveEntry(view);
  if (p.channel === 'thinking') entry.thinking = (entry.thinking || '') + p.delta;
  else entry.text = (entry.text || '') + p.delta;

  if (!payloadTabIsActive(view)) return;
  const wrap = ensureLive(view);
  if (p.channel === 'thinking') {
    const th = wrap.querySelector('.thinking');
    const toggle = wrap.querySelector('.thinking-toggle');
    if (th) {
      th.textContent += p.delta;
      pinThinkingScroll(th);      // Show the toggle only once there is something to read.
      if (toggle && th.textContent.trim().length > 0) {
        toggle.hidden = false;
        if (th.hidden) toggle.textContent = `\u25b8 ${t('thinkingShow')}`;
      }
      markActivity(view, 'think', true);
      setTurnPhase(view, 'think');
      followStream();
    }
  } else {
    // Prose arrived, so reasoning has handed over to writing.
    markActivity(view, 'think', false);
    markActivity(view, 'notes', true);
    setTurnPhase(view, 'write');
    wrap.classList.add('streaming');
    // The last body, not the first: a turn that already spoke once continues in a
    // new bubble, and appending to the old one would put the new words above the
    // tool result that came between them.
    const body = currentBody(wrap);
    if (body) {
      body.__fpText = (body.__fpText || '') + p.delta;
      paintStreamBody(body);
    }
  }
});

api.onTextEnd((p) => {
  const view = viewFor(p);
  if (!view) return;
  const entry = liveEntry(view);
  if (p.text) entry.text = p.text;
  entry.sealed = true;
  if (!payloadTabIsActive(view)) return;
  const wrap = ensureLive(view);
  wrap.classList.remove('streaming');
  if (p.text) {
    // A turn can speak more than once — "I will do A" then, after a tool call,
    // "A is done, now C". Each block arrives as its own text_end carrying the whole
    // of that block, so assigning it to the one bubble replaced the previous block
    // and the first thing the agent said disappeared from the transcript.
    // currentBody() starts a new bubble once the last one was sealed at a tool
    // call, which is exactly the boundary between two blocks.
    const body = currentBody(wrap);
    // The final text supersedes anything a pending frame was going to draw.
    streamBodiesAwaitingPaint.delete(body);
    body.__fpText = p.text;
    body.__fpDone = true;
    MD.renderInto(body, p.text, { copiedLabel: t('copied') });
  }
  // Streaming output follows only a reader who is already at the bottom.
  followStream();
});

api.onToolStart((p) => {
  const view = viewFor(p);
  if (!view) return;
  // Tracked even for a tab that is not on screen: the chip is drawn from this
  // state when the tab comes back, and a switch mid-tool must not lose it.
  view.runningTools = (view.runningTools || 0) + 1;
  view.actTool = p.name || '';
  // A tool call ends the prose before it and opens a block of its own, exactly
  // as the DOM does. Recording it keeps a repaint from merging the next answer
  // into the block above the tool.
  const live = (view.liveMessages = view.liveMessages || []);
  const last = live[live.length - 1];
  if (last && last.kind === 'assistant' && !last.sealed && String(last.text || '').trim()) {
    last.sealed = true;
  }
  const step = {
    kind: 'assistant',
    text: '',
    thinking: '',
    tools: [{ id: p.id, name: p.name, args: p.args }],
    sealed: true,
  };
  const stamp = modelStamp(view.model, view.models);
  if (stamp) step.model = stamp;
  live.push(step);
  if (!payloadTabIsActive(view)) {
    view.act = { ...(view.act || {}), tools: true, think: false, notes: false };
    return;
  }
  const wrap = ensureLive(view);
  // A tool call ends the block of prose before it. Closing the bubble here is what
  // makes the next block land in a new one: without it the incoming delta appends
  // to this bubble, and then text_end sees changed text and creates a second one,
  // leaving the words attached to two bubbles at once.
  sealBody(wrap);
  // Writing is over while the tool runs; the tool chip takes over. The count and
  // the tool name were already recorded above, before the active-tab branch: a
  // second bump here made one tool look like two, so a finished tool left the
  // chip saying "กำลังใช้เครื่องมือ: bash" for the rest of the turn.
  markActivity(view, 'notes', false);
  markActivity(view, 'think', false);
  markActivity(view, 'tools', true);
  setTurnPhase(view, 'tool', p.name || '');
  view.liveTools = wrap.querySelector('.tools');
  if (view.liveTools) toolCard(view.liveTools, p);
});

api.onToolUpdate((p) => {
  const view = viewFor(p);
  if (!view || !payloadTabIsActive(view)) return;
  const card = document.querySelector(`[data-tool-id="${p.id}"]`);
  if (card) card.querySelector('.tool-body').textContent = toolText(p.partial);
});

api.onHelper((p) => {
  const view = viewFor(p);
  if (!view) return;
  view.helpers = view.helpers || new Map();
  const before = view.helpers.get(p.callId);
  const last = p.tool ? { tool: p.tool, target: p.target } : before?.last;
  view.helpers.set(p.callId, { since: before?.since || Date.now(), ...p, last });
  if (payloadTabIsActive(view)) paintHelpers(view);
});

api.onToolEnd((p) => {
  const view = viewFor(p);
  if (!view) return;

  // Remember the result so the card (and its diff) survives a session switch.
  view.toolResults = view.toolResults || new Map();
  view.toolResults.set(p.id, {
    text: toolText(p.result) || t('noOutput'),
    isError: Boolean(p.isError),
    durationMs: p.durationMs,
    diff: p.diff || null,
  });
  /*
   * The tool count belongs to the turn, not to the screen.
   *
   * While this tab was not the one on screen the chip state was left untouched,
   * so a tool that finished in the background kept `act.tools` true. Coming back
   * later re-painted "กำลังใช้เครื่องมือ: bash" over a finished turn — and the
   * next repaint parked that chip in a reply that had been done for minutes.
   */
  view.runningTools = Math.max(0, (view.runningTools || 1) - 1);
  view.act = { ...(view.act || {}), tools: Boolean(view.runningTools) };
  if (!view.runningTools) view.actTool = '';
  else labelToolChip(view);
  if (!payloadTabIsActive(view)) return;

  const card = document.querySelector(`[data-tool-id="${p.id}"]`);
  if (!card) return;
  applyToolResult(card, view.toolResults.get(p.id), view.cwd);
  // The chip goes only when nothing else is still running.
  if (!view.runningTools) {
    markActivity(view, 'tools', false);
    // The turn is not over, it is back between steps: waiting on the model again
    // is the honest label, not "idle".
    setTurnPhase(view, 'wait');
  } else {
    labelToolChip(view);
  }
  scrollToBottom();
});

/** Paint one finished tool result onto its card. */
function applyToolResult(card, res, cwd) {
  // A redraw can meet the same result twice — once from the view's own store and
  // once from the history entry that follows the call. Applying it twice appended
  // a second diff counter, so a card that has its result is marked and left alone.
  if (!card || card.dataset.applied === '1') return;
  card.dataset.applied = '1';
  card.classList.toggle('error', res.isError);
  card.classList.toggle('ok', !res.isError);
  card.querySelector('.tool-status').textContent = res.isError
    ? t('toolFailed')
    : res.durationMs != null
    ? formatSpan(res.durationMs)
    : t('toolDone');

  const hasDiff = res.diff && (res.diff.added || res.diff.removed);
  if (hasDiff) {
    renderDiffInto(card, res.diff);
  } else {
    card.querySelector('.tool-body').textContent = res.text;
  }
  const imageWorkspace = cwd || activeView()?.cwd;
  if (card.classList.contains('collapsed')) {
    // A large history may mention many images in tool outputs the reader
    // hasn't opened. Leave those files on disk until the card is expanded.
    card.__fpLoadPreviews = () => appendImagePreviews(card, res.text, imageWorkspace);
  } else {
    appendImagePreviews(card, res.text, imageWorkspace);
  }

  const copy = card.querySelector('.tool-copy');
  if (copy) copy.hidden = !(card.querySelector('.tool-body')?.textContent || '').trim();

  // Failures used to pop their card open and open the whole tool group. That
  // reads as the app taking over: the box expands by itself and the view is
  // already scrolling toward it. Keep the card where the reader left it — the
  // red border, the "Failed" label and the group's failed count already say
  // what happened, and one click still opens the details.
  if (res.isError) {
    const tools = card.closest('.tools');
    if (tools) refreshToolsSummary(tools);
  }
  refreshToolsSummary(card.parentElement);
}

/** Attach a +/- counter to the tool header and the unified diff to its body. */
function renderDiffInto(card, diff) {
  const head = card.querySelector('.tool-head');
  const argEl = head.querySelector('.tool-arg');
  if (argEl) argEl.textContent = diff.path;

  const counts = document.createElement('span');
  counts.className = 'diff-counts';
  counts.innerHTML =
    `<span class="d-add">+${diff.added}</span>` +
    (diff.removed ? `<span class="d-del">\u2212${diff.removed}</span>` : '');
  head.insertBefore(counts, head.querySelector('.tool-status'));

  const body = card.querySelector('.tool-body');
  body.textContent = '';
  body.classList.add('diff-body');

  if (diff.truncated || !diff.hunks?.length) {
    const note = document.createElement('div');
    note.className = 'diff-note';
    note.textContent = `${diff.added} line(s) added, ${diff.removed} line(s) removed`;
    body.appendChild(note);
    return;
  }

  for (const hunk of diff.hunks) {
    const block = document.createElement('div');
    block.className = 'diff-hunk';
    for (const op of hunk.ops) {
      const row = document.createElement('div');
      row.className = `diff-row ${op.type}`;
      const num = document.createElement('span');
      num.className = 'diff-num';
      num.textContent = op.type === 'ins' ? op.bLine : op.aLine;
      const sign = document.createElement('span');
      sign.className = 'diff-sign';
      sign.textContent = op.type === 'ins' ? '+' : op.type === 'del' ? '-' : ' ';
      const text = document.createElement('span');
      text.className = 'diff-text';
      text.textContent = op.text;
      row.append(num, sign, text);
      block.appendChild(row);
    }
    body.appendChild(block);
  }
}

api.onBusy((p) => {
  const view = viewFor(p);
  if (!view) return;
  view.busy = p.busy;
  refreshSessionBusy();
  /*
   * Repaint from the view that is on screen, whoever this payload was for.
   *
   * The composer is one element shared by every tab. Painting only when the
   * payload belonged to the active tab meant a turn that ended while another
   * tab was "active" — or a payload whose tab id had just changed under it —
   * left Send hidden behind Stop with nothing running and no event left to fix
   * it, until switching chats forced a repaint.
   */
  paintBusyFromViews();
  if (payloadTabIsActive(view)) {
    if (p.busy) {
      ensureLive(view);
      setTurnPhase(view, 'wait');
    } else if (view.liveAssistant) {
      view.liveAssistant.classList.remove('streaming');
    }
  }
});

api.onReaction((p) => applyReaction(p));
api.onTurnStart((p) => {
  const view = viewFor(p);
  if (!view || !view.steerPending) return;
  // The agent's new turn answers the message the user sent mid-run. That reply
  // belongs below the user's message, so seal the block that was streaming
  // before it — otherwise the answer grows in above the message and the
  // transcript reads out of order.
  view.steerPending = false;
  const live = view.liveAssistant;
  if (live && document.body.contains(live)) {
    // Only the live block counts: folded narration is already finished work and
    // would otherwise keep an empty bubble on screen.
    const text = live.querySelector(':scope > .body')?.textContent || '';
    const hasTools = Boolean(live.querySelector('.tool'));
    clearViewActivity(view);
    if (!text.trim() && !hasTools) live.remove();
    else live.classList.remove('streaming');
  }
  view.liveAssistant = null;
  view.liveTools = null;
});

api.onSettled((p) => {
  const view = viewFor(p);
  if (!view) return;
  // A queued prompt restarts work immediately, so only the last turn of a run
  // deserves the "finished" ping.
  const hadQueue = Boolean(view.queue?.length);
  /*
   * State first, DOM second.
   *
   * The flag and the queue used to be updated *after* the live bubble was cleaned
   * up. One throw in that cleanup — a bubble a repaint had already replaced, a
   * node that was no longer in the document — took the rest of the handler with
   * it: the pill stayed on "กำลังทำงาน", the queued messages never went out, and
   * nothing the user could press changed that. The two things that must always
   * happen are now above the fragile part, and the bubble tidy-up is guarded.
   */
  // How the turn ended, kept where the person will see it: the composer for the chat
  // on screen (for a few seconds), the chat list dot for one they are not looking at.
  const endKind = p.failed ? 'failed' : p.aborted ? 'stopped' : 'done';
  if (payloadTabIsActive(view)) view.doneHint = { kind: endKind, at: Date.now() };
  // Set for every chat, the one on screen included, so its row shows the finish
  // without a switch. It clears when the reader leaves that chat (applyTabState).
  view.doneUnseen = endKind;
  view.busy = false;
  view.steerPending = false;
  refreshSessionBusy();
  /*
   * A turn that ended on a limit, a provider error, or a Stop did not finish the
   * work it was doing.
   *
   * The queue exists to follow *finished* work: every message in it was written
   * as "and then this". Firing it into a half-done task is how the report that
   * started this went — a turn died on a spent allowance, the message the user
   * had queued went out anyway, and the model they switched in afterwards read it
   * as the next job and started on it while the previous one was still open.
   *
   * So the queue is held instead, and the bar says so with one press to release
   * it. Nothing is lost and nothing is sent behind their back.
   */
  view.queueHold = p.failed ? 'failed' : p.aborted ? 'stopped' : null;
  // Same rule as onBusy: the composer follows the view on screen, not the tab
  // the event happened to name.
  paintBusyFromViews();
  renderQueue();
  // A message held back while this turn ran still has its own countdown, and
  // that countdown is the promise the row makes: the drain below will decline to
  // send it early and the timer sends it at zero instead.
  drainQueue(view);
  // A heal from the main process says "this turn was already over": the queue
  // still has to move, but a finish ping for a turn the reader watched end long
  // ago would be noise.
  if (!hadQueue && !p.healed) notifyFinished(view);

  // A repaint between turns can leave chips behind; the state is authoritative.
  clearViewActivity(view);

  /*
   * The session is the authority once the turn ends. Re-read it, so an answer
   * that a repaint cut short — the reader switched chats while it streamed —
   * is restored in full instead of staying truncated until the next switch.
   */
  if (!hadQueue) {
    api
      .getTabState(view.tabId)
      .then((state) => {
        if (!state) return;
        if (state.tabId === activeTabId) applyTabState(state, { soft: true });
        else applyTabState(state, { show: false });
      })
      .catch(() => {});
  }

  try {
    // Nothing is producing output any more.
    if (view.liveAssistant) view.liveAssistant.classList.remove('streaming');
    view.liveAssistant = null;
    view.liveTools = null;
    if (payloadTabIsActive(view) && noticeIsRetry) showNotice(null);
  } catch {
    // The transcript moves under this handler on every repaint; a bubble that is
    // already gone is not a reason to leave the window saying "working".
  }
});

/**
 * A turn the main process had to put back after a spent allowance or an overflow
 * dropped it. Re-read the session so the restored bubbles land straight away,
 * instead of waiting for the chat to be switched away and back.
 */
api.onRecovered?.((p) => {
  const view = viewFor(p);
  if (!view) return;
  api
    .getTabState(view.tabId)
    .then((state) => {
      if (!state) return;
      // On screen the restored words were watched streaming in; redrawing them
      // only made bubbles jump below the error line. Data only.
      if (state.tabId === activeTabId) applyTabState(state, { soft: true });
      else applyTabState(state, { show: false });
    })
    .catch(() => {});
});

api.onNotice((p) => {
  const view = viewFor(p);
  if (!payloadTabIsActive(view)) return;
  noticeIsRetry = p.key === 'notice.retrying';
  if (noticeIsRetry) setTurnPhase(view, 'retry');
  // "Compacting conversation…" is not a five-second message: it describes work
  // that is still running. Zero means it stays until the end event replaces it.
  const ms = noticeIsRetry ? 10000 : p.key === 'notice.compacting' ? 0 : undefined;
  showNotice(p.key ? t(p.key, p.params || null) : p.text, ms);
});

/** The compaction started or finished; the bar and the composer follow it. */
api.onCompaction?.((p) => {
  const view = viewFor(p);
  if (!view) return;
  setCompacting(view, p.running, { aborted: p.aborted });
  if (p.running) return;
  // The command that asked for this compaction prints its own result line, so the
  // running bar must not be taken away before that line is written.
  if (view.compactManual) return;
  if (view.notice && view.notice.text !== t('notice.compacting')) return;
  if (payloadTabIsActive(view)) showNotice(null, undefined, view.tabId);
  else view.notice = null;
});

/** How long a red line in the transcript stays before it goes away by itself. */
const ERROR_BANNER_MS = 15_000;

/**
 * A failed turn is invisible otherwise: the assistant message has no text.
 *
 * `options.onRetry` makes the line resumable instead of merely dismissible: a
 * spent allowance or a daily cap is a wait, not a dead end, so the banner stays
 * put and offers the one action that continues the work — running the same
 * request again once the credits are back, without the user retyping anything.
 */
function appendErrorBanner(text, scroll = true, options) {
  const onRetry = typeof options?.onRetry === 'function' ? options.onRetry : null;
  const div = document.createElement('div');
  div.className = `error-banner${onRetry ? ' error-banner-retry' : ''}`;
  const body = document.createElement('span');
  body.className = 'error-banner-text';
  body.textContent = `${t('errorPrefix')}: ${text}`;
  div.appendChild(body);
  if (typeof options?.onPick === 'function') {
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'ghost small error-retry';
    pick.textContent = t('errorPickModel');
    // Not the banner's own click, and not the menu's click-outside-to-close.
    pick.addEventListener('click', (e) => {
      e.stopPropagation();
      options.onPick();
    });
    div.appendChild(pick);
  }
  if (onRetry) {
    const actions = document.createElement('div');
    actions.className = 'error-banner-actions';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'ghost small error-retry';
    retry.textContent = t('errorRetry');
    retry.title = t('errorRetryHint');
    // The button sits inside a banner that dismisses when clicked, so its own
    // click must not bubble out and remove the line before it can run.
    retry.addEventListener('click', (e) => {
      e.stopPropagation();
      retry.disabled = true;
      Promise.resolve(onRetry()).finally(() => {
        retry.disabled = false;
      });
    });
    actions.appendChild(retry);
    div.appendChild(actions);
  }
  // A red line is only useful while it is news. A flaky provider can produce one
  // per attempt, and a stack of them buries the conversation it was meant to
  // explain — so one click removes one at once, and fifteen seconds removes it
  // whether anyone clicked or not. The turn is over either way; the status pill
  // already says so.
  div.title = t('errorBannerClose');
  div.tabIndex = 0;
  const dismiss = () => {
    if (!div.isConnected || div.classList.contains('out')) return;
    div.classList.add('out');
    setTimeout(() => div.remove(), 220);
  };
  div.addEventListener('click', dismiss);
  div.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    dismiss();
  });
  // A resumable line is news the reader acts on, so it waits for them: only a
  // plain failure fades on its own.
  if (!onRetry) setTimeout(dismiss, ERROR_BANNER_MS);
  transcript.appendChild(div);
  // Only follow a reader who is already at the bottom; someone scrolled up to
  // read is never yanked away by an error.
  if (scroll) scrollToBottom();
  return div;
}

/**
 * Resume the turn that just stopped on a spent allowance.
 *
 * Nothing is retyped and nothing is filed twice: the main process starts the
 * turn from a hidden continuation message, so the answer lands under the
 * question that is already on screen.
 */
async function retryTurn(view) {
  if (!view) return;
  const res = await api.retryPrompt(view.tabId).catch((err) => ({ ok: false, reason: errorText(err) }));
  if (!res?.ok) {
    showNotice(res?.reason === 'busy' ? t('errorRetryBusy') : t('errorRetryFailed'));
    return;
  }
  // The line has done its job; the turn is running again. A repaint would drop
  // it anyway, and leaving it here would read as "still failing".
  for (const node of transcript.querySelectorAll('.error-banner-retry')) node.remove();
}

api.onError((p) => {
  const view = viewFor(p);
  if (!view) return;
  view.busy = false;
  view.steerPending = false;
  refreshSessionBusy();
  clearViewActivity(view);
  // Clear the composer before the early return below: an error in a background
  // tab still ends the turn, and the window on screen must say so.
  paintBusyFromViews();
  if (!payloadTabIsActive(view)) return;
  showNotice(null);
  // `key` is the same failure in the user's language; `status`/`code` stay
  // attached because they are what support needs when the wording is not enough.
  const body = p.key ? t(p.key) : p.text;
  // `p.text` already carries its "(HTTP 503 · service_busy)" suffix when the
  // failure has no translated sentence. Appending it again printed it twice:
  // "... service_busy) (HTTP 503 · service_busy)".
  const suffix = p.key && p.status ? ` (HTTP ${p.status}${p.code ? ` · ${p.code}` : ''})` : '';
  // A spent allowance or a cap is a failure the app can resume on the user's
  // behalf, and so is a 426 `upgrade_required`: pressing Retry refreshes the
  // version the backend now demands before the request goes out. Everything
  // else stays a plain red line that fades.
  appendErrorBanner(
    `${body}${suffix}`,
    true,
    {
      ...(p.limit || p.upgrade ? { onRetry: () => retryTurn(view) } : {}),
      // A model problem has one way out: choose another, so offer the list.
      ...(String(p.key || '').startsWith('model.') ? { onPick: () => el('modelPickerBtn').click() } : {}),
    }
  );
});


/**
 * Reconcile the pill with what the main process says is running.
 *
 * Every path above depends on one IPC message arriving. A missed one — a tab
 * switch at the wrong moment, a renderer that reloaded mid-turn — left the pill
 * saying "working" while nothing was running. So while the pill says busy, ask
 * the main process what that tab is really doing: one cheap question every few
 * seconds beats a window that cannot be talked out of its state.
 */
setInterval(reconcileBusy, 4000);

/**
 * Ask the main process whether the tab on screen is really working, and put the
 * composer back in step with it.
 *
 * Two failures are covered here:
 *   · the button says "working" while nothing runs (the flag is stale), and
 *   · the flag already says idle but the button was never repainted — the case
 *     a missed settle leaves behind, because the composer is shared by every tab
 *     while the events are per tab.
 */
/**
 * A turn that ended without saying so, settled the way the real event would.
 *
 * Releasing the flag is only half of it. Everything `agent:settled` does has to
 * happen here too, because the user's complaint was not the button saying "หยุด" —
 * it was the queued message that never went out: the queue drains on that event
 * and on nothing else, so a missed event meant the message sat there until the
 * chat was reopened.
 */
function settleStaleTurn(view) {
  if (!view || !view.busy) return false;
  view.busy = false;
  view.steerPending = false;
  // Same as `agent:settled`: a queued message that is still counting down is not
  // released early by a turn ending — its own timer sends it.
  // The queue is what the reader is waiting for, so it is released before
  // anything that only touches the picture: a missing node, a repaint in flight or
  // a session list that cannot be rebuilt must not keep the message waiting.
  drainQueue(view);
  try {
    // The button first: it is one line and cannot fail, and leaving it on "หยุด"
    // was the visible half of the report.
    paintBusyFromViews();
    refreshSessionBusy();
    clearViewActivity(view);
  } catch {
    // The window catches up on its own next paint.
  }
  return true;
}

async function reconcileBusy() {
  /*
   * No `document.hidden` bail-out here.
   *
   * It looked like a free optimisation and was the opposite: a window behind another
   * one is exactly where a turn ends without the settle event arriving, and a queue
   * stuck in a background window is the case this repair exists for. The work below
   * is a few IPC calls and a repaint of hidden DOM — cheaper than a message that
   * never goes out.
   */
  if (!views.size) {
    // No tab at all: nothing can be running here, so Stop must not stay up.
    if (!sendBtn.hidden) setBusy(false);
    return;
  }
  /*
   * Check every busy tab, not only the one on screen.
   *
   * The flag went stale in a background chat and the messages waiting behind it
   * were never sent — the drain is driven by the settle event, and the settle
   * event had already been missed. The tab the reader happens to be looking at
   * is not where the queue is stuck, so looking only at that one fixed nothing.
   */
  for (const [, view] of views) {
    if (!view.busy) continue;
    try {
      const tabState = api.getTabBusy
        ? await api.getTabBusy(view.tabId)
        : await api.getTabState(view.tabId);
      if (!tabState) continue; // the tab is gone; closeTab owns that path
      if (!tabState.busy) {
        settleStaleTurn(view);
        continue;
      }
      // Still busy: put back any chip a repaint dropped, and if a tool is running
      // the phase line keeps counting, which is what shows the window is alive.
      if (payloadTabIsActive(view) && !document.hidden) syncActivity(view);
    } catch {
      // The tabs table changed under us; the event path still applies.
    }
  }
  // One element, one source of truth: `sendBtn.hidden` is the DOM's copy of
  // `view.busy`, so a disagreement means the DOM is what is wrong.
  const active = activeView();
  if (Boolean(active?.busy) !== !sendBtn.hidden) paintBusyFromViews();
}

// A window that was behind another one never saw the repaint that happened while
// it was hidden, so catching up on the way back is the cheapest repair of all.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) reconcileBusy();
});
window.addEventListener('focus', () => reconcileBusy());

/* ------------------------------ ads ------------------------------ */

/**
 * Ads keep free-pi free — the backend refuses completions for a client that
 * never shows one. Render whatever the bridge fetched for this turn, and open
 * the click-through in the real browser (never in this window).
 */
let currentAd = null;

function renderAd(ad) {
  if (!adSlot) return;
  if (!ad || !ad.creative) {
    adSlot.hidden = true;
    return;
  }
  currentAd = ad;
  const brand = ad.creative.brand_name ? ` · ${ad.creative.brand_name}` : '';
  adSlot.querySelector('.ad-headline').textContent = `${ad.creative.headline || 'Sponsored'}${brand}`;
  const body = adSlot.querySelector('.ad-text');
  body.textContent = ad.creative.body || '';
  body.hidden = !ad.creative.body;
  adSlot.querySelector('.ad-cta').textContent = ad.creative.cta || 'Open';
  adSlot.title = t('adFrom');
  adSlot.hidden = false;
}

function openCurrentAd() {
  if (!currentAd?.click_url) return;
  api.openAd(currentAd.click_url).catch(() => {});
}

if (adSlot) {
  adSlot.addEventListener('click', openCurrentAd);
  adSlot.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openCurrentAd();
    }
  });
  adSlot.tabIndex = 0;
  adSlot.querySelector('.ad-cta')?.addEventListener('click', (e) => {
    e.stopPropagation();
    openCurrentAd();
  });
}

// The main process decides whether a rotation is due: focused window, idle tab,
// and at least a minute since the current creative was shown. Auto-rotation is
// always on — the renderer only polls; main enforces the one-minute minimum.
const AD_ROTATE_POLL_MS = 60 * 1000;
setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  if (!activeTabId) return;
  const view = views.get(activeTabId);
  if (!view || view.busy) return;
  api.rotateAd({ tabId: activeTabId, auto: true }).catch(() => {});
}, AD_ROTATE_POLL_MS);

api.onAd((p) => {
  // A stray ad must never paint over a Coarena turn.
  const view = activeView();
  if (view && !FPProvider.isFreePiProvider(view.model?.provider)) return;
  renderAd(p?.ad);
});

api.onModelChanged((p) => {
  const view = viewFor(p);
  if (!view) return;
  view.model = p.model;
  if (payloadTabIsActive(view)) {
    // Keep the select honest when the model changed from main (key removal,
    // resumed session) rather than from the dropdown itself.
    if (p.model) modelSelect.value = `${p.model.provider}||${p.model.id}`;
    paintModelTrigger(p.model);
    syncModelMenuSelection();
    syncProviderChrome(view);
    if (p.model?.provider === 'coarena') ensureCoarenaStatus(true).catch(() => {});
  }
  // Coming back to FreePi needs a banner; main decides whether one is due.
  if (FPProvider.isFreePiProvider(p.model?.provider)) {
    api.rotateAd({ tabId: view.tabId, auto: true }).catch(() => {});
  }
});

api.onSessionName((p) => {
  const view = viewFor(p);
  if (!view) return;
  view.name = p.name;
  if (p.name) view.label = p.name;
  if (payloadTabIsActive(view) && view.titleDraft === undefined) {
    sessionTitle.value = p.name || '';
  }
  paintSessionName(view);
});

api.onApprovalRequest((p) => showApproval(p));

/* ------------------------- leaving the folder ------------------------- */

// Calls can arrive together (several tools, several chats): one card at a time.
const outsideQueue = [];

function paintOutside() {
  const next = outsideQueue[0];
  el('outsideOverlay').hidden = !next;
  if (!next) return;
  const view = views.get(next.tabId);
  el('outsideChat').textContent = view?.label || view?.name || '';
  el('outsidePath').textContent = next.command ? `${next.target}\n\n${next.command}` : next.target;
  // Enter on arrival must not let anything through.
  el('outsideDeny').focus();
}

function dropOutside(id) {
  const at = outsideQueue.findIndex((q) => q.id === id);
  if (at < 0) return;
  outsideQueue.splice(at, 1);
  paintOutside();
}

function answerOutside(choice) {
  const current = outsideQueue[0];
  if (!current) return;
  dropOutside(current.id);
  api.respondOutside(current.id, choice).catch(() => {});
}

api.onOutsideRequest((p) => {
  outsideQueue.push(p);
  if (outsideQueue.length === 1) paintOutside();
});
api.onOutsideClosed((p) => dropOutside(p.id));
el('outsideOnce').addEventListener('click', () => answerOutside('once'));
el('outsideAll').addEventListener('click', () => answerOutside('all'));
el('outsideDeny').addEventListener('click', () => answerOutside('deny'));
el('outsideOverlay').addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  e.stopPropagation();
  answerOutside('deny');
});

/* ---------------------------- approval UI ---------------------------- */

const approvalOverlay = () => el('approvalOverlay');
let pendingApprovalId = null;

function describeReason(toolName, args) {
  if (toolName === 'bash') return args?.command || '';
  if (toolName === 'write') return args?.path || '';
  if (toolName === 'edit') return args?.path || '';
  return Object.keys(args || {}).length ? JSON.stringify(args, null, 2) : '';
}

// A helper can ask while the main agent is asking: the second one waits its turn.
const approvalQueue = [];

function showApproval(request) {
  if (pendingApprovalId) {
    approvalQueue.push(request);
    return;
  }
  const { id, toolName, label, args } = request;
  pendingApprovalId = id;
  const shown = label || toolName;
  try {
    el('approvalTool').textContent = shown;
    el('approvalCommand').textContent = describeReason(toolName, args) || '(no arguments)';
    approvalOverlay().hidden = false;
    el('approvalAllow').focus();
  } catch (err) {
    console.error('[approval] could not show the prompt:', err);
    if (id) api.respondApproval(id, false);
    pendingApprovalId = null;
    if (approvalQueue.length) showApproval(approvalQueue.shift());
  }
}

async function answerApproval(allow, { always = false } = {}) {
  const id = pendingApprovalId;
  pendingApprovalId = null;
  approvalOverlay().hidden = true;
  if (id) await api.respondApproval(id, allow);
  // "Always allow" is the sidebar switch, moved from here: one answer that can
  // be seen and taken back, instead of a per-tool memory nobody could find.
  if (always && allow) {
    const res = await api.setApprovalMode({ policy: 'allow' }).catch(() => null);
    if (res && res.policy) applyApprovalMode(res);
    showToast({ title: t('approvalTitle'), body: t('approvalAlwaysDone') });
    // They were asked before the switch moved; the answer covers them too.
    for (const waiting of approvalQueue.splice(0)) api.respondApproval(waiting.id, true);
  }
  if (approvalQueue.length) showApproval(approvalQueue.shift());
  else input.focus();
}

el('approvalAllow').addEventListener('click', () => answerApproval(true));
el('approvalDeny').addEventListener('click', () => answerApproval(false));
el('approvalAlways').addEventListener('click', () => answerApproval(true, { always: true }));

/* --------------------------- desktop control --------------------------- */

let sysControl = { enabled: false, supported: false, hotkey: 'Control+Alt+Escape' };

/**
 * The panel used to hang from the chip inside the sidebar — the one column that
 * cannot hold it. The sidebar clips its own overflow (`overflow-x: hidden`, so a
 * narrow window does not grow a horizontal scrollbar), so everything past the
 * chat boundary was cut off: the reader saw the left half and a wall. It is
 * placed on the window instead, beside the chip, and clamped to the screen so it
 * never opens half outside it either.
 */
function placeSysPanel() {
  const pop = el('sysPopover');
  const chip = el('sysChip');
  if (!pop || !chip || pop.hidden) return;
  const r = chip.getBoundingClientRect();
  const w = pop.offsetWidth || 268;
  const h = pop.offsetHeight || 0;
  const margin = 10;
  const left = Math.max(margin, Math.min(r.right + margin, window.innerWidth - w - margin));
  const top = Math.max(margin, Math.min(r.top, window.innerHeight - h - margin));
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function sysPanelOpen(open) {
  const pop = el('sysPopover');
  el('sysChip').setAttribute('aria-expanded', open ? 'true' : 'false');
  pop.hidden = !open;
  // Measuring after it is on screen; a hidden element reports zero width.
  if (open) placeSysPanel();
}

// The chip moves when the window is resized or the sidebar is scrolled, and a
// panel frozen where the chip used to be reads as detached from it.
window.addEventListener('resize', () => placeSysPanel());
el('sidebar')?.addEventListener('scroll', () => placeSysPanel(), { passive: true });

/**
 * One function paints everything that answers "is this thing on". The state
 * lives on the chip and in the panel: the extra strip that used to float over
 * the app covered the send and attach buttons, and everything it said is on the
 * chip's tooltip already.
 */
function applySystemState(state = {}) {
  sysControl = { ...sysControl, ...state };
  el('sysWrap').hidden = !sysControl.supported;
  const chip = el('sysChip');
  chip.dataset.state = sysControl.enabled ? 'on' : 'off';
  chip.setAttribute('aria-pressed', sysControl.enabled ? 'true' : 'false');
  paintSysTitle();
  el('sysState').textContent = sysControl.enabled ? t('sysOn') : t('sysOff');
  // Same segmented pill as the ntfy panel: the chosen side is filled, the other
  // is plain, so the state is readable without a colour frame anywhere.
  for (const option of el('sysToggle').querySelectorAll('.ntfy-slide-opt')) {
    option.setAttribute('aria-pressed', String((option.dataset.on === '1') === sysControl.enabled));
  }
  // The key shown is the one that really works on this desktop.
  const kbd = document.querySelector('#sysWrap .sys-kbd');
  if (kbd && sysControl.hotkey) {
    const names = { Control: 'Ctrl', Escape: 'Esc', CommandOrControl: 'Ctrl' };
    kbd.replaceChildren(
      ...String(sysControl.hotkey)
        .split('+')
        .map((key) => Object.assign(document.createElement('kbd'), { textContent: names[key] || key }))
    );
  }
  // A key that does not work here is not advertised.
  const hintLine = document.querySelector('#sysWrap .sys-hint');
  if (hintLine) hintLine.hidden = sysControl.hotkeyActive === false;
  const note = el('sysNote');
  if (sysControl.enabled && sysControl.hotkeyActive === false) {
    // No global grab: say so, and where the desktop can own a key instead,
    // offer to set one up — only on the user's click.
    note.replaceChildren(document.createTextNode(t('sysHotkeyDown')));
    if (sysControl.canInstallStop) {
      const btn = Object.assign(document.createElement('button'), {
        type: 'button',
        className: 'ghost small sys-install-stop',
        textContent: t('sysInstallStop'),
        title: t('sysInstallStopHint'),
      });
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const res = await api.systemInstallStop?.().catch((err) => ({ ok: false, error: String(err) }));
        if (res?.state) applySystemState(res.state);
        showNotice(res?.ok ? t('sysInstallStopDone') : res?.error || t('sysInstallStop'));
        btn.disabled = false;
      });
      note.append(document.createElement('br'), btn);
    }
    note.hidden = false;
  } else {
    note.hidden = true;
  }
  if (!sysControl.enabled) sysPanelOpen(false);
}

async function setSystemControl(enabled) {
  const res = await api.systemSetEnabled(enabled).catch((err) => ({ ok: false, error: String(err) }));
  if (res && res.state) applySystemState(res.state);
  if (res && res.error) showNotice(res.error);
  return res;
}

/**
 * The chip's hover text, on the chip's own `title` so the platform draws it.
 *
 * It was a painted card for a while (`.sys-tip`): that appeared instantly and
 * could be styled, but the tips on every other chip are drawn by the OS, and no
 * CSS font-size equals the size the platform picks — the card read a little
 * smaller than the browser chip's tip beside it no matter what it was set to.
 * The sentence follows the control state, so it is written here rather than
 * marked up with data-i18n, and the language switch calls this again.
 */
function paintSysTitle() {
  const chip = el('sysChip');
  if (!chip) return;
  chip.title = sysControl.enabled ? t('sysTipOn') : t('sysTipOff');
}

el('sysChip').addEventListener('click', () => {
  if (!sysControl.supported) {
    showNotice(t('sysUnsupported'));
    return;
  }
  const open = el('sysPopover').hidden;
  sysPanelOpen(open);
  if (!open) return;
  // Why it cannot work is the one thing a fresh machine gets wrong (python3-gi
  // missing, no accessibility bus), so the panel says it instead of leaving a
  // switch that looks broken.
  api
    .systemProbe()
    .then((probe) => {
      if (!probe || probe.ok) return;
      el('sysNote').textContent = probe.reason || t('sysUnsupported');
      el('sysNote').hidden = false;
    })
    .catch(() => {});
});

for (const option of el('sysToggle').querySelectorAll('.ntfy-slide-opt')) {
  option.addEventListener('click', async () => {
    if (option.dataset.on !== '1') {
      await setSystemControl(false);
      return;
    }
    if (sysControl.enabled) return;
    // The one click in the app that hands over the whole machine: ask in the
    // dialog that already exists for irreversible things instead of acting here.
    showConfirmDialog({
      kind: 'system',
      title: t('sysConfirmTitle'),
      sub: t('sysConfirmBody'),
      action: t('sysEnable'),
    });
  });
}

// The hotkey's in-window twin: it works even when the desktop refuses a global
// grab, which is the common answer under Wayland.
document.addEventListener('keydown', (event) => {
  if (!sysControl.enabled) return;
  if (!event.ctrlKey || !event.altKey || event.key !== 'Escape') return;
  event.preventDefault();
  setSystemControl(false);
});

// Clicking anywhere else puts the panel away: it is a popover, not a window.
document.addEventListener('click', (event) => {
  if (el('sysPopover').hidden) return;
  if (!el('sysWrap').contains(event.target)) sysPanelOpen(false);
});

api.onSystemState(applySystemState);
api.onSystemStopped((payload = {}) => {
  applySystemState({ enabled: false });
  showNotice(payload.via === 'hotkey' ? t('sysStoppedHotkey') : t('sysStopped'));
});
api
  .systemGetState()
  .then(applySystemState)
  .catch(() => {});

/*
 * One switch decides whether prompts appear at all: ask, always allow, always
 * deny. It is stored in prefs, so the answer is the same after a restart — the
 * old in-memory grants and the per-tool remember checkbox are gone, because
 * they were why the same command asked on one launch and ran silently on the
 * next. Whenever prompts are off, the sidebar says so permanently.
 */
/*
 * One switch, one row, three positions: ask / always allow / always deny.
 *
 * It used to be a dropdown, which hid the current answer behind a click and left
 * the most consequential setting in the app looking like a form field. The order
 * is deliberately ask -> allow -> deny, so the thumb moves left to right as the
 * setting gets more permissive and then to the far right for "never".
 */
/** Tooltips for the three positions, in the reader's language. */
function approvalTitle(mode) {
  if (mode === 'allow') return t('approvalAllowTitle');
  if (mode === 'deny') return t('approvalDenyTitle');
  return t('approvalAskTitle');
}

/** The three positions, in the order they appear on the switch. */
const APPROVAL_ORDER = ['ask', 'allow', 'deny'];
// The chip and the three positions carry their own words now: they used to be Thai
// written into the markup, so the sidebar said “ถาม / ถามเสมอ” in English mode too.
const APPROVAL_SHORT = {
  ask: 'approvalShortAsk',
  allow: 'approvalShortAllow',
  deny: 'approvalShortDeny',
};

/** The radios of the switch, or an empty list before the markup is parsed. */
function approvalRadios() {
  return [...document.querySelectorAll('input[name="approvalPolicy"]')];
}

/** Read the switch. Falls back to `ask`, which is the safe answer. */
function currentApprovalPolicy() {
  const checked = approvalRadios().find((r) => r.checked);
  return checked ? checked.value : 'ask';
}

function applyApprovalMode({ policy } = {}) {
  const mode = policy === 'allow' || policy === 'deny' ? policy : 'ask';
  for (const radio of approvalRadios()) {
    radio.checked = radio.value === mode;
    radio.title = approvalTitle(radio.value);
  }
  // Drive the thumb. The index, not a class per position, so adding a position
  // later only means adding one more radio and one more entry in the order.
  const group = el('approvalPolicy');
  if (group) {
    const at = APPROVAL_ORDER.indexOf(mode);
    group.style.setProperty('--at', String(at === -1 ? 0 : at));
    group.title = approvalTitle(mode);
  }
  // The chip is an icon now; its colour and label carry the mode.
  const chip = el('approvalBtnText');
  const radio = approvalRadios().find((r) => r.value === mode);
  const shortKey = APPROVAL_SHORT[mode];
  const translated = shortKey ? t(shortKey) : '';
  const label =
    (translated && translated !== shortKey && translated) ||
    (radio && radio.dataset.short) ||
    mode;
  if (chip) chip.textContent = label;
  const btn = el('approvalBtn');
  if (btn) {
    btn.dataset.policy = mode;
    btn.title = `${t('approvalTitle')}: ${approvalTitle(mode)}`;
    btn.setAttribute('aria-label', btn.title);
  }
  // No banner and no body class: the switch shows its own state, and a second
  // warning that says the same thing is just something else to read.
}

/* The approval popover: hover, click, or keyboard focus opens it. */
let approvalHideTimer = 0;

function setApprovalPopover(open) {
  const wrap = el('approvalWrap');
  const pop = el('approvalPopover');
  const btn = el('approvalBtn');
  if (!wrap || !pop || !btn) return;
  clearTimeout(approvalHideTimer);
  pop.hidden = !open;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function closeApprovalPopoverSoon() {
  const wrap = el('approvalWrap');
  clearTimeout(approvalHideTimer);
  approvalHideTimer = setTimeout(() => {
    if (wrap && wrap.contains(document.activeElement)) return;
    setApprovalPopover(false);
  }, 180);
}

el('approvalBtn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setApprovalPopover(el('approvalPopover')?.hidden !== false);
});
el('approvalWrap')?.addEventListener('pointerenter', () => setApprovalPopover(true));
el('approvalWrap')?.addEventListener('pointerleave', closeApprovalPopoverSoon);
el('approvalWrap')?.addEventListener('focusin', () => setApprovalPopover(true));
el('approvalWrap')?.addEventListener('focusout', closeApprovalPopoverSoon);
document.addEventListener('click', (e) => {
  const wrap = el('approvalWrap');
  const pop = el('approvalPopover');
  if (!wrap || !pop || pop.hidden) return;
  if (!wrap.contains(e.target)) setApprovalPopover(false);
});
document.addEventListener('keydown', (e) => {
  const pop = el('approvalPopover');
  if (e.key !== 'Escape' || !pop || pop.hidden) return;
  setApprovalPopover(false);
  el('approvalBtn')?.focus();
});

api.onApprovalMode(applyApprovalMode);

for (const radio of approvalRadios()) {
  radio.addEventListener('change', async (e) => {
    if (!e.target.checked) return;
    // Show the move immediately; the answer from main is what makes it real. If
    // the save fails, applyApprovalMode() puts the thumb back where it belongs.
    const group = el('approvalPolicy');
    group?.style.setProperty('--at', String(APPROVAL_ORDER.indexOf(e.target.value)));
    // The chip answers the click at once; the reply from main confirms it.
    const chip = el('approvalBtnText');
    if (chip) chip.textContent = e.target.dataset.short || e.target.value;
    const btn = el('approvalBtn');
    if (btn) btn.dataset.policy = e.target.value;
    const res = await api.setApprovalMode({ policy: e.target.value }).catch(() => null);
    if (res && res.policy) applyApprovalMode(res);
    // The choice is made; the popover goes back to being a chip.
    setApprovalPopover(false);
  });
}

window.addEventListener('keydown', (e) => {
  if (!el('loginOverlay').hidden) {
    if (e.key === 'Escape') {
      e.preventDefault();
      api.authCancel().catch(() => {});
      closeLoginModal();
    }
    return;
  }
  if (!el('settingsOverlay').hidden) {
    if (e.key === 'Escape') closeSettings();
    return;
  }
  if (!el('confirmOverlay').hidden) {
    if (e.key === 'Escape') {
      e.preventDefault();
      hideConfirm();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      el('confirmDelete').click();
    }
    return;
  }
  if (approvalOverlay().hidden) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    answerApproval(true);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    answerApproval(false);
  }
});

api.onLog((p) => console.log(`[${p.tabId}]`, p.text));

/**
 * Tell main the window is worth looking at.
 *
 * The update splash is a separate process that covers the gap while the new build
 * installs itself. It used to be closed when the document finished loading — which
 * is before this window has drawn anything: boot() is still talking to the main
 * process, so the splash vanished onto a blank window. Two frames after the first
 * render is the earliest honest moment to say "ready".
 */
function signalUiReady() {
  api.uiLog?.('[boot] renderer ready (2 frames painted)');
  const done = () => {
    try {
      api.uiReady?.();
    } catch {}
  };
  requestAnimationFrame(() => requestAnimationFrame(done));
}

boot()
  // A boot that throws must not leave the window blank with the splash gone.
  .catch((err) => console.error('[boot]', err && err.stack ? err.stack : err))
  .then(signalUiReady);
startUsagePolling();
window.addEventListener('beforeunload', stopUsagePolling);


/* ===================================================================== */
/*  Session toolbox: context meter, todo list, shell mode, @files,       */
/*  command palette, in-conversation search, ask_user dialog             */
/* ===================================================================== */

/* ------------------------------- i18n -------------------------------- */

Object.assign(STRINGS.en, {
  context: 'Context',
  commands: 'Commands (Ctrl+P)',
  undo: 'Undo',
  undoTitle: 'Undo your last message',
  redo: 'Redo',
  compact: 'Compact',
  export: 'Export',
  thinking: 'Reasoning:',
  thinkingOff: 'Off',
  thinkingMinimal: 'Minimal',
  thinkingLow: 'Low',
  thinkingMedium: 'Medium',
  thinkingHigh: 'High',
  thinkingUnsupported: 'This model does not support reasoning',
  shell: 'Shell',
  shellRunning: 'running…',
  shellExit: 'exit {code}',
  shellCancelled: 'cancelled',
  shellHint: 'Type !command to run it in the workspace',
  todos: 'Plan',
  paletteHint: '↑↓ move · Enter run · Esc close',
  questionTitle: 'The agent needs your decision',
  questionRecommended: 'Suggested',
  answer: 'Answer',
  skip: 'Skip',
  noMatches: 'No matches',
  undoEmpty: 'Nothing to undo',
  undoBusy: 'Could not step back — try again',
  undoBusyTitle: 'Stop this turn and step back?',
  undoBusySub:
    'The answer being written is thrown away, and the tokens this turn already spent cannot be recovered. Your message comes back in the composer so you can send it again.',
  undoBusyMeta: 'The turn is stopped first, then your last message is removed',
  undoBusyAction: 'Stop and step back',
  modelBusyTitle: 'Switch model while the AI is working?',
  modelBusySub:
    'This turn is still running. The new model applies from your next message, and what this turn already spent stays spent.',
  modelBusyMeta: 'The running turn finishes on the model it started with',
  modelBusyAction: 'Switch model',
  undoDone: 'Back to before your last message — the text is in the composer',
  redoEmpty: 'Nothing to redo',
  compactDone: 'Conversation compacted',
  compactMark: 'Conversation compacted here',
  chatInfoName: 'Chat',
  chatInfoSaved: 'Last saved',
  chatInfoNone: 'nothing yet',
  compactMarkHint: 'Messages above are kept for you to read; only the summary is sent to the AI, so they cost no tokens. Use /clear to remove everything.',
  compactMarkSummary: 'Show summary',
  compactMarkTokens: '{n} tokens before',
  msgIndexBtn: 'My messages',
  msgIndexTitle: 'Jump to a message you typed',
  msgIndexEmpty: 'You have not typed a message in this chat yet.',
  msgIndexNoText: '(file or picture)',
  compactFailed: 'Could not compact this conversation',
  exportDone: 'Conversation exported',
  contextHint: 'Context window used by this conversation',
  mentionHint: '↑↓ choose · Tab/Enter insert · Esc close',
  model: 'Model',
  searchModels: 'Search models...',
  groupToggleTitle: 'Show or hide {name}',
  noModelsMatch: 'No models match',
  planFree: 'Free',
  planPaid: 'Paid',
  planUnknown: 'Price unknown',
  planFreeTier: 'free daily quota',
  planFreeTierTitle: 'Runs on the account\u2019s free daily allowance; billed per token after it is spent',
  planLabel: 'Cost',
  planSectionFree: 'Free',
  planSectionPaid: 'Paid',
  planNoteCredit: 'free credit',
  planNoteDaily: 'free daily quota',
  planUnlimited: 'unlimited for now',
  planUnlimitedTitle: 'FreePi: uses no credits, for a limited time',
  planUsageTitle: 'Draws your FreePi daily credits at {x}x',
  planNoteTrial: 'trial credit',
  planNoteWallet: 'billed to wallet',
  planNoteRouted: 'routed model',
  planNotePaidOnly: 'needs credits',
  freeOnly: 'Free only',
  winMin: 'Minimize',
  winMax: 'Maximize',
  winClose: 'Close',
  languageBtn: 'Switch language',
  browserBtn: 'Browser control',
  browserPairCode: 'Pairing code',
  guestBadge: 'guest',
  settingsBtn: 'Settings',
  workspaceTitle: 'Choose a folder',
  themeTitle: 'Light / dark theme',
  approvalTitle: 'Tool approval',
  approvalShortAsk: 'Ask',
  approvalShortAllow: 'Allow',
  approvalShortDeny: 'Deny',
  approvalOptAsk: 'Ask every time',
  approvalOptAllow: 'Always allow',
  approvalOptDeny: 'Never allow',
  approvalNote: 'When the agent runs something on this computer, e.g. bash or editing a file.',
  approvalAskTitle: 'Ask every time — tools wait for you before running',
  approvalAllowTitle: 'Approve automatically — tools run without asking',
  approvalDenyTitle: 'Never approve — tools cannot run',
  approvalKeys: 'Enter = allow · Esc = deny',
  reasoningTitle: 'Reasoning effort',
  modelTitle: 'Model',
  freeOnlyTitle: 'Free only',
  modelRefresh: 'Update model list',
  modelRefreshTitle:
    'Read the latest model list from every provider whose key is saved here. A few network calls, no tokens used, and no key ever leaves this machine.',
  modelRefreshBusy: 'Reading the latest lists…',
  modelRefreshFailed: 'could not be read',
  modelRefreshHidden: 'hidden',
  modelRefreshKept: 'showing the last list read',
  modelRefreshNoList: 'no list to show',
  modelRefreshHiddenWhy: 'Hidden models cannot call tools, have too small a context, or failed here recently.',
  modelRefreshNone: 'No provider with a saved key to update.',
  ntfyTitle: 'Notifications and commands by link',
  ntfyStateLive: 'listening',
  ntfyStateOff: 'off',
  ntfyStateError: 'stopped',
  ntfyLive: 'live',
  ntfyOff: 'idle',
  ntfyAccount: 'Account',
  ntfyAnon: 'Signed out — a daily allowance per IP, no account needed',
  ntfySignedIn: 'Signed in',
  ntfyQuota: '{left} of {total} messages left today',
  ntfyUser: 'Username',
  ntfyPass: 'Password',
  ntfyEmail: 'Email (optional)',
  ntfyLogin: 'Sign in',
  ntfySignup: 'Sign up',
  ntfyLogout: 'Sign out',
  ntfyLoginOk: 'Signed in.',
  ntfySignupOk: 'Account created and signed in.',
  ntfyLoggedOut: 'Signed out.',
  ntfyWorking: 'Working…',
  ntfyFailed: 'That did not work.',
  ntfyRooms: 'Rooms',
  ntfyNoRooms: 'No room yet — create one and the name is copied for your phone.',
  ntfyRoomName: 'Room name',
  ntfyAddRoom: 'New room',
  ntfyRoomHint:
    'The room belongs to this session — switched on, it gets an unguessable name and the link is copied for you · received messages are on the room link',
  ntfyCopy: 'Copy room link',
  ntfyCopied: 'Room link copied — paste it into the ntfy app on your phone.',
  ntfyRemoveRoom: 'Remove this room',
  ntfyRoomTitle: 'This session’s room',
  ntfyNoRoom: 'No room yet — switch it on and one is made and copied for you.',
  ntfyFormat: 'What gets sent',
  ntfyCommandsState: 'State',
  ntfyNotifyState: 'State',
  ntfyModeSummary: 'Summary',
  ntfyModeFull: 'Everything',
  ntfyLimit: 'Characters used per summary',
  ntfyLimitOff: 'not used',
  ntfyClear: 'Clear history',
  ntfyNoMessages: 'Nothing received yet.',
  ntfySourceLabel: 'Summarize with',
  ntfySourceLocal: 'This machine',
  ntfySourceProvider: 'The provider',
  ntfySourceHint: 'This machine: free, uses the GPU for a few seconds · the provider: a few tokens, summarized by the model that answered',
  ntfyNotifyTitle: 'When a turn ends',
  ntfyNotifyLabel: 'Send a line to the room too',
  ntfyNotifyWhenLabel: 'Send when',
  ntfyNotifyAlways: 'Every turn',
  ntfyNotifyLong: 'Over a minute',
  ntfyNotifyAway: 'Only when away from the app',
  ntfyNotifyHint: 'Uses the summary route above · a turn that came from the room already answers back, so it is not sent twice',
  ntfyNotifyDone: 'NTAPI finished',
  ntfyNotifyFailed: 'NTAPI stopped with an error',
  ntfyEnabledLabel: 'This session',
  ntfyOn: 'On',
  ntfyOffLabel: 'Off',
  ntfyRepliedCut: 'Answer sent to the room — shortened by cutting it (no summarizer answered).',
  ntfyCommands: 'Commands',
  ntfyCommandsLabel: 'Treat room messages as commands, and answer back',
  ntfyCommandsHint:
    'The app must stay open · answers go back in the mode chosen above · anyone who knows the room name can run tools on this machine',
  ntfyCommandRunning: 'Running that as a command…',
  ntfyReplyTitle: 'NTAPI',
  ntfyReplied: 'Answer sent to the room.',
  ntfyNoAnswer: 'That turn produced no text to send back.',
  ntfyServerSummary: 'Server and more',
  ntfyServerHint: 'Use ntfy.sh or your own server (self-hosted). Changing the server signs you out.',
  ntfySave: 'Save',
  ntfySaved: 'Saved.',
  jumpLatest: 'Jump to the newest message',
  attachTitle: 'Attach files (Ctrl+V to paste)',
  findPrev: 'Previous match',
  findNext: 'Next match',
  findClose: 'Close',
  removeTitle: 'Remove',
  favorites: 'Favorites',
  star: 'Add to favorites',
  unstar: 'Remove from favorites',
  visionBadge: 'Reads images',
  modelToolsBadge: 'Can call tools',
  modelReasoningBadge: 'Supports reasoning',
  modelTextBadge: 'Text chat',
  modelVisionTip: 'Attach a photo or screenshot for the model to describe or answer questions about.',
  modelToolsTip: 'The model can call tools available in this chat, such as reading a file.',
  modelReasoningTip: 'The model supports a reasoning mode for working through harder questions.',
  modelTextTip: 'Type a message and get a text reply.',
  tokensUsed: '{total} tokens used (new {input} · replied {replied} · cache {cache} · {calls} calls)',
  tokensNote:
    'Sent {sent} — prompt {input}, cache {cache}. Replied {replied} — reasoning {reasoning}. The turn asked {calls} time(s).',
  newChat: 'New chat',
  settingsItem: 'Settings',
  searchItem: 'Search conversation',
  attachItem: 'Attach image',
  usageItem: 'Refresh credits',
  languageItem: 'Switch language',
  stopItem: 'Stop the running turn',
});

Object.assign(STRINGS.th, {
  context: 'บริบท',
  commands: 'คำสั่ง (Ctrl+P)',
  undo: 'ย้อนกลับ',
  undoTitle: 'ย้อนกลับข้อความล่าสุด',
  redo: 'ทำซ้ำ',
  compact: 'ย่อประวัติ',
  export: 'ส่งออก',
  thinking: 'การคิด:',
  thinkingOff: 'ปิด',
  thinkingMinimal: 'น้อย',
  thinkingLow: 'ต่ำ',
  thinkingMedium: 'กลาง',
  thinkingHigh: 'สูง',
  thinkingUnsupported: 'model นี้ไม่รองรับการคิด',
  shell: 'เชลล์',
  shellRunning: 'กำลังรัน…',
  shellExit: 'จบที่ {code}',
  shellCancelled: 'ถูกยกเลิก',
  shellHint: 'พิมพ์ !คำสั่ง เพื่อรันในโฟลเดอร์งาน',
  todos: 'แผนงาน',
  paletteHint: '↑↓ เลือก · Enter รัน · Esc ปิด',
  questionTitle: 'agent ต้องการคำตอบจากคุณ',
  questionRecommended: 'แนะนำ',
  answer: 'ตอบ',
  skip: 'ข้าม',
  noMatches: 'ไม่พบ',
  undoEmpty: 'ไม่มีอะไรให้ย้อน',
  undoBusy: 'ย้อนกลับไม่สำเร็จ — ลองอีกครั้ง',
  undoBusyTitle: 'หยุดรอบนี้แล้วย้อนกลับไหม',
  undoBusySub:
    'คำตอบที่กำลังเขียนอยู่จะถูกทิ้ง และโทเคนที่รอบนี้ใช้ไปแล้วไม่ได้คืน · ข้อความของคุณจะกลับมาอยู่ในช่องพิมพ์เพื่อส่งใหม่ได้',
  undoBusyMeta: 'ระบบจะหยุดรอบนี้ก่อน แล้วจึงลบข้อความล่าสุดของคุณ',
  undoBusyAction: 'หยุดและย้อนกลับ',
  modelBusyTitle: 'เปลี่ยนโมเดลระหว่างที่ AI ทำงานอยู่ไหม',
  modelBusySub:
    'รอบนี้ยังทำงานไม่เสร็จ · โมเดลใหม่จะมีผลตั้งแต่ข้อความถัดไป และโทเคนที่รอบนี้ใช้ไปแล้วไม่ได้คืน',
  modelBusyMeta: 'รอบที่กำลังทำอยู่จะจบด้วยโมเดลเดิม',
  modelBusyAction: 'เปลี่ยนโมเดล',
  undoDone: 'ย้อนกลับไปก่อนข้อความล่าสุด — ข้อความอยู่ในช่องพิมพ์แล้ว',
  redoEmpty: 'ไม่มีอะไรให้ทำซ้ำ',
  compactDone: 'ย่อประวัติแล้ว',
  compactMark: 'ย่อบทสนทนาตรงนี้',
  chatInfoName: 'แชท',
  chatInfoSaved: 'บันทึกล่าสุด',
  chatInfoNone: 'ยังไม่มีข้อความ',
  compactMarkHint: 'ข้อความด้านบนยังเก็บไว้ให้อ่านย้อนหลัง แต่ไม่ได้ส่งให้ AI แล้ว (ส่งแค่สรุป จึงไม่กินโทเคน) · ถ้าอยากลบทั้งหมดใช้ /clear',
  compactMarkSummary: 'ดูสรุป',
  compactMarkTokens: 'ก่อนย่อ {n} โทเคน',
  msgIndexBtn: 'ข้อความของฉัน',
  msgIndexTitle: 'ไปยังข้อความที่คุณพิมพ์',
  msgIndexEmpty: 'ยังไม่มีข้อความที่พิมพ์ในแชทนี้',
  msgIndexNoText: '(ไฟล์หรือรูปภาพ)',
  compactFailed: 'ย่อประวัติไม่สำเร็จ',
  exportDone: 'ส่งออกบทสนทนาแล้ว',
  contextHint: 'พื้นที่บริบทที่บทสนทนานี้ใช้อยู่',
  mentionHint: '↑↓ เลือก · Tab/Enter แทรก · Esc ปิด',
  model: 'โมเดล',
  searchModels: 'ค้นหาโมเดล...',
  groupToggleTitle: 'ย่อ/ขยาย {name}',
  noModelsMatch: 'ไม่พบโมเดลที่ตรงกัน',
  planFree: 'ฟรี',
  planPaid: 'เสียเงิน',
  planUnknown: 'ไม่ทราบราคา',
  planFreeTier: 'มีโควต้าฟรี',
  planFreeTierTitle: 'ใช้โควต้าฟรีรายวันของบัญชี · เกินแล้วคิดตามโทเคน',
  planLabel: 'ค่าใช้จ่าย',
  planSectionFree: 'ฟรี',
  planSectionPaid: 'เสียเงิน',
  planNoteCredit: 'เครดิตฟรี',
  planNoteDaily: 'โควต้าฟรี/วัน',
  planUnlimited: 'ไม่จำกัดชั่วคราว',
  planUnlimitedTitle: 'FreePi: ไม่หักเครดิต ในช่วงเวลาจำกัด',
  planUsageTitle: 'หักเครดิตรายวันของ FreePi ในอัตรา {x} เท่า',
  planNoteTrial: 'เครดิตทดลอง',
  planNoteWallet: 'หักจากเครดิต',
  planNoteRouted: 'ตามโมเดล',
  planNotePaidOnly: 'ต้องเติมเครดิต',
  freeOnly: 'เฉพาะฟรี',
  winMin: 'ย่อหน้าต่าง',
  winMax: 'ขยายหน้าต่าง',
  winClose: 'ปิดหน้าต่าง',
  languageBtn: 'เปลี่ยนภาษา',
  browserBtn: 'ควบคุมเบราว์เซอร์',
  browserPairCode: 'รหัสจับคู่',
  guestBadge: 'ผู้เยี่ยมชม',
  settingsBtn: 'ตั้งค่า',
  workspaceTitle: 'เลือกโฟลเดอร์งาน',
  themeTitle: 'ธีมสว่าง / มืด',
  approvalTitle: 'การอนุมัติเครื่องมือ',
  approvalShortAsk: 'ถาม',
  approvalShortAllow: 'อนุมัติ',
  approvalShortDeny: 'ปฏิเสธ',
  approvalOptAsk: 'ถามเสมอ',
  approvalOptAllow: 'อนุมัติเสมอ',
  approvalOptDeny: 'ไม่อนุมัติเลย',
  approvalNote: 'เมื่อ AI จะรันคำสั่งในคอมพิวเตอร์ เช่น รัน bash หรือแก้ไฟล์',
  approvalAskTitle: 'ถามเสมอ — ถามทุกครั้งก่อนให้ AI รันคำสั่ง',
  approvalAllowTitle: 'อนุมัติเสมอ — ไม่ถามเลย AI รันคำสั่งได้ทันที',
  approvalDenyTitle: 'ไม่อนุมัติเลย — ไม่ถามเลย AI รันคำสั่งไม่ได้',
  approvalKeys: 'Enter = อนุญาต · Esc = ปฏิเสธ',
  reasoningTitle: 'ระดับความคิด',
  modelTitle: 'โมเดล',
  freeOnlyTitle: 'เฉพาะฟรี',
  modelRefresh: 'อัปเดตรายการโมเดล',
  modelRefreshTitle:
    'ดึงรายการโมเดลล่าสุดจากทุกค่ายที่บันทึกคีย์ไว้ในเครื่องนี้ · ยิงเครือข่ายนับครั้ง · ไม่ใช้โทเคน และคีย์ไม่ออกจากเครื่อง',
  modelRefreshBusy: 'กำลังดึงรายการล่าสุด…',
  modelRefreshFailed: 'ดึงไม่ได้',
  modelRefreshHidden: 'ซ่อน',
  modelRefreshKept: 'ใช้รายการล่าสุดที่เคยดึงได้',
  modelRefreshNoList: 'ยังไม่มีรายการให้แสดง',
  modelRefreshHiddenWhy: 'ตัวที่ซ่อน = เรียกเครื่องมือไม่ได้ context เล็กเกินไป หรือเพิ่งเรียกไม่สำเร็จ',
  modelRefreshNone: 'ยังไม่มีค่ายที่บันทึกคีย์ไว้ให้อัปเดต',
  ntfyTitle: 'แจ้งเตือน/สั่งงานผ่านลิงก์',
  ntfyStateLive: 'กำลังฟังอยู่',
  ntfyStateOff: 'ปิดอยู่',
  ntfyStateError: 'หยุดชั่วคราว',
  ntfyLive: 'ทำงานอยู่',
  ntfyOff: 'ว่าง',
  ntfyAccount: 'บัญชี',
  ntfyAnon: 'ยังไม่เข้าสู่ระบบ — ใช้วันละจำนวนจำกัดต่อ IP ไม่ต้องมีบัญชีก็ได้',
  ntfySignedIn: 'เข้าสู่ระบบแล้ว',
  ntfyQuota: 'เหลือ {left} จาก {total} ข้อความวันนี้',
  ntfyUser: 'ชื่อผู้ใช้',
  ntfyPass: 'รหัสผ่าน',
  ntfyEmail: 'อีเมล (ไม่บังคับ)',
  ntfyLogin: 'เข้าสู่ระบบ',
  ntfySignup: 'สมัคร',
  ntfyLogout: 'ออกจากระบบ',
  ntfyLoginOk: 'เข้าสู่ระบบแล้ว',
  ntfySignupOk: 'สร้างบัญชีและเข้าสู่ระบบแล้ว',
  ntfyLoggedOut: 'ออกจากระบบแล้ว',
  ntfyWorking: 'กำลังทำ…',
  ntfyFailed: 'ทำไม่สำเร็จ',
  ntfyRooms: 'ห้อง',
  ntfyNoRooms: 'ยังไม่มีห้อง — สร้างห้องแล้วระบบจะคัดลอกชื่อให้เอาไปใส่ในมือถือ',
  ntfyRoomName: 'ชื่อห้อง',
  ntfyAddRoom: 'สร้างห้อง',
  ntfyRoomHint:
    'ห้องผูกกับเซสชันนี้ — เปิดใช้งานแล้วระบบตั้งชื่อยาว ๆ ให้เองและคัดลอกให้ · ข้อความที่รับดูได้จากลิงก์ห้อง',
  ntfyCopy: 'คัดลอกลิงก์ห้อง',
  ntfyCopied: 'คัดลอกลิงก์ห้องแล้ว — เอาไปวางในแอป ntfy บนมือถือ',
  ntfyRemoveRoom: 'ลบห้องนี้',
  ntfyRoomTitle: 'ห้องของเซสชันนี้',
  ntfyNoRoom: 'ยังไม่มีห้อง — เปิดใช้งานแล้วระบบจะสร้างและคัดลอกลิงก์ให้',
  ntfyFormat: 'รูปแบบข้อความที่ส่ง',
  ntfyCommandsState: 'สถานะ',
  ntfyNotifyState: 'สถานะ',
  ntfyModeSummary: 'สรุป',
  ntfyModeFull: 'ทั้งหมด',
  ntfyLimit: 'จำนวนตัวอักษรที่ใช้สรุป',
  ntfyLimitOff: 'ไม่ได้ใช้',
  ntfyClear: 'ล้างประวัติ',
  ntfyNoMessages: 'ยังไม่มีข้อความเข้ามา',
  ntfySourceLabel: 'สรุปด้วย',
  ntfySourceLocal: 'โมเดลในเครื่อง',
  ntfySourceProvider: 'ผู้ให้บริการ',
  ntfySourceHint: 'ในเครื่อง = ฟรี ใช้ GPU สักครู่ · ผู้ให้บริการ = เสียโทเคนนิดหน่อย ได้สรุปจากโมเดลที่ตอบ',
  ntfyNotifyTitle: 'เมื่อเทิร์นจบ',
  ntfyNotifyLabel: 'ส่งข้อความเข้าห้องให้ด้วย',
  ntfyNotifyWhenLabel: 'ส่งเมื่อไหร่',
  ntfyNotifyAlways: 'ทุกเทิร์น',
  ntfyNotifyLong: 'เกิน 1 นาที',
  ntfyNotifyAway: 'ตอนไม่อยู่หน้าโปรแกรม',
  ntfyNotifyHint: 'ใช้เส้นทางสรุปด้านบน · เทิร์นที่มาจากห้องตอบกลับอยู่แล้วจึงไม่ส่งซ้ำ',
  ntfyNotifyDone: 'NTAPI ทำงานเสร็จแล้ว',
  ntfyNotifyFailed: 'NTAPI หยุดพร้อมข้อผิดพลาด',
  ntfyEnabledLabel: 'เซสชันนี้',
  ntfyOn: 'เปิด',
  ntfyOffLabel: 'ปิด',
  ntfyRepliedCut: 'ส่งคำตอบกลับไปที่ห้องแล้ว — ย่อด้วยการตัดข้อความ (ไม่มีตัวสรุปตอบ)',
  ntfyCommands: 'รับคำสั่ง',
  ntfyCommandsLabel: 'ถือว่าข้อความในห้องเป็นคำสั่ง แล้วตอบกลับให้',
  ntfyCommandsHint:
    'ต้องเปิดโปรแกรมทิ้งไว้ · คำตอบกลับไปตามโหมด สรุป/ทั้งหมด ด้านบน · ใครรู้ชื่อห้องก็สั่งงานเครื่องนี้ได้',
  ntfyCommandRunning: 'กำลังทำตามคำสั่งจากห้อง…',
  ntfyReplyTitle: 'NTAPI',
  ntfyReplied: 'ส่งคำตอบกลับไปที่ห้องแล้ว',
  ntfyNoAnswer: 'เทิร์นนั้นไม่มีข้อความให้ส่งกลับ',
  ntfyServerSummary: 'เซิร์ฟเวอร์และอื่น ๆ',
  ntfyServerHint: 'ใช้ ntfy.sh หรือเซิร์ฟเวอร์ของคุณเอง (self-host) — เปลี่ยนเซิร์ฟเวอร์แล้วต้องเข้าสู่ระบบใหม่',
  ntfySave: 'บันทึก',
  ntfySaved: 'บันทึกแล้ว',
  jumpLatest: 'ไปข้อความล่าสุด',
  attachTitle: 'แนบไฟล์ (Ctrl+V เพื่อวาง)',
  findPrev: 'ผลก่อนหน้า',
  findNext: 'ผลถัดไป',
  findClose: 'ปิด',
  removeTitle: 'นำออก',
  favorites: 'รายการโปรด',
  star: 'เพิ่มในรายการโปรด',
  unstar: 'เอาออกจากรายการโปรด',
  visionBadge: 'ดูรูปได้',
  modelToolsBadge: 'เรียกใช้เครื่องมือได้',
  modelReasoningBadge: 'รองรับการคิดวิเคราะห์',
  modelTextBadge: 'แชทข้อความ',
  modelVisionTip: 'แนบรูปหรือภาพหน้าจอให้โมเดลอธิบายหรือตอบคำถามเกี่ยวกับรูปนั้นได้',
  modelToolsTip: 'โมเดลเรียกเครื่องมือที่เปิดใช้ในแชทได้ เช่น เครื่องมืออ่านไฟล์',
  modelReasoningTip: 'โมเดลรองรับโหมดคิดวิเคราะห์สำหรับโจทย์ที่ต้องคิดหลายขั้น',
  modelTextTip: 'พิมพ์ข้อความถามและรับคำตอบเป็นข้อความได้',
  tokensUsed: 'ใช้ไป {total} โทเคน (ใหม่ {input} · ตอบ {replied} · แคช {cache} · {calls} ครั้ง)',
  tokensNote:
    'ส่ง {sent} — prompt {input}, cache {cache} · ตอบ {replied} — คิด {reasoning} · เทิร์นนี้ถาม {calls} ครั้ง',
  newChat: 'แชทใหม่',
  settingsItem: 'ตั้งค่า',
  searchItem: 'ค้นหาในบทสนทนา',
  attachItem: 'แนบรูป',
  usageItem: 'อัปเดตเครดิต',
  languageItem: 'สลับภาษา',
  stopItem: 'หยุดงานที่กำลังรัน',
});

/* --------------------------- context meter --------------------------- */

function paintContext(stats, { clear = false } = {}) {
  const pctEl = el('contextPct');
  const barPct = el('contextBarPct');
  const fill = el('contextFill');
  if (!pctEl || !fill) return;
  const used = stats?.context?.percent;
  if (typeof used !== 'number' || !Number.isFinite(used)) {
    /*
     * A state push that carries no figures is not news. The meter used to blank
     * itself to “—” whenever `stats` was missing from a payload, so the pill
     * emptied for one frame right before it started counting — the blink, not a
     * move (2026-11-21). The last reading stays until a real one replaces it, or
     * until the chat changes underneath and the number would be a lie.
     */
    if (!clear && pctEl.dataset.value !== undefined) return;
    pctEl.textContent = '—';
    pctEl.removeAttribute('data-value');
    if (barPct) {
      barPct.textContent = '—';
      barPct.removeAttribute('data-value');
    }
    fill.style.width = '0%';
    fill.className = 'ctx-bar-fill';
    pctEl.title = t('contextHint');
    return;
  }
  const pct = Math.max(0, Math.min(100, used));
  paintNumber(pctEl, pct, pctText);
  if (barPct) paintNumber(barPct, pct, pctText);
  pctEl.title = stats?.context?.tokens
    ? `${stats.context.tokens.toLocaleString()} / ${(stats.context.contextWindow || 0).toLocaleString()} tokens`
    : t('contextHint');
  fill.style.width = `${pct}%`;
  fill.className = 'ctx-bar-fill' + (pct >= 85 ? ' danger' : pct >= 60 ? ' warn' : '');
}

function refreshContextMeter() {
  const view = activeView();
  if (!view?.tabId) return;
  api
    .getStats(view.tabId)
    .then((stats) => {
      view.stats = stats;
      if (view.tabId === activeTabId) paintContext(stats);
    })
    .catch(() => {});
}

/**
 * The meter used to refresh only when something ended, so during a long turn it
 * sat still and then jumped — the one moment the number is worth watching is
 * while it is being spent. Poll at a pace the eye can follow, and only while a
 * turn is running: an idle window does not ask the session for anything.
 */
setInterval(() => {
  const view = activeView();
  if (!view || !view.busy) return;
  refreshContextMeter();
}, 800);

/* ------------------------------ todo list ---------------------------- */

/*
 * A plan only earns screen space while it still lists work left: a finished step
 * leaves the panel the moment it is marked done. The reader can also close the
 * panel by hand — that list stays closed until the model sends a new one.
 */
let todosClosedKey = '';

function renderTodos(items) {
  const panel = el('todoPanel');
  if (!panel) return;
  const all = (Array.isArray(items) ? items : []).filter((it) => it && it.text);
  const done = all.filter((it) => it.status === 'done').length;
  const open = all.filter((it) => it.status !== 'done');
  const key = all.map((it) => `${it.status || 'pending'}:${it.text}`).join('\n');
  // Nothing left to do (or none at all): the plan has served its purpose, so it
  // clears itself. A new list from the model brings the panel back.
  if (!open.length || key === todosClosedKey) {
    panel.hidden = true;
    panel.innerHTML = '';
    return;
  }
  panel.innerHTML =
    `<div class="todo-head"><span class="todo-title">${escapeHtml(t('todos'))}</span>` +
    `<span class="todo-count">${done}/${all.length}</span>` +
    `<button type="button" class="todo-close" aria-label="${escapeHtml(t('close'))}" title="${escapeHtml(t('close'))}">✕</button></div>` +
    `<ul class="todo-list">${open
      .map(
        (it) =>
          `<li class="todo-item ${escapeHtml(it.status || 'pending')}">` +
          `<span class="todo-mark">${it.status === 'in_progress' ? '▸' : '○'}</span>` +
          `<span class="todo-text">${escapeHtml(it.text)}</span></li>`
      )
      .join('')}</ul>`;
  panel.hidden = false;
  panel.querySelector('.todo-close')?.addEventListener('click', () => {
    todosClosedKey = key;
    panel.hidden = true;
    panel.innerHTML = '';
  });
}

/* ------------------------------ shell mode -------------------------- */

let liveShell = null;

function shellCard(command) {
  const wrap = document.createElement('div');
  wrap.className = 'msg shell';
  const role = document.createElement('div');
  role.className = 'role';
  role.textContent = t('shell');
  const card = document.createElement('div');
  card.className = 'shell-card';
  const head = document.createElement('div');
  head.className = 'shell-head';
  const cmd = document.createElement('span');
  cmd.className = 'shell-cmd';
  cmd.textContent = `$ ${command}`;
  const status = document.createElement('span');
  status.className = 'shell-status';
  status.textContent = t('shellRunning');
  head.append(cmd, status);
  const body = document.createElement('pre');
  body.className = 'shell-output';
  card.append(head, body);
  wrap.append(role, card);
  transcript.appendChild(wrap);
  emptyState.hidden = true;
  scrollToBottom();
  return { wrap, body, status, command };
}

async function runShellCommand(raw) {
  const command = String(raw || '').replace(/^!\s*/, '').trim();
  const view = activeView();
  if (!command || !view) return;
  input.value = '';
  updateSendState();
  hideFileMenu();
  hideSlashMenu();
  updateSendState();
  liveShell = shellCard(command);
  try {
    await api.runShell(view.tabId, command);
  } catch {
    if (liveShell) liveShell.status.textContent = 'error';
  }
}

api.onBashStart((p) => {
  if (!liveShell || liveShell.command !== p.command) liveShell = shellCard(p.command);
});

api.onBashChunk((p) => {
  if (!liveShell) liveShell = shellCard(p.command || '');
  liveShell.body.textContent += p.chunk || '';
  scrollToBottom();
});

api.onBashEnd((p) => {
  if (!liveShell) liveShell = shellCard(p.command || '');
  if (p.output) liveShell.body.textContent = p.output;
  if (!liveShell.body.textContent.trim()) liveShell.body.textContent = t('noOutput');
  liveShell.status.textContent = p.cancelled
    ? t('shellCancelled')
    : p.exitCode == null
    ? t('toolDone')
    : t('shellExit', { code: p.exitCode });
  liveShell.wrap.classList.toggle('error', Number(p.exitCode) > 0);
  liveShell = null;
  refreshContextMeter();
});

/* ----------------------------- @ file menu -------------------------- */

const fileMenuState = { open: false, index: 0, items: [], token: '' };
let fileTimer = null;

function currentMention() {
  const m = /(^|\s)@([^\s@]*)$/.exec(input.value);
  if (!m) return null;
  return { token: m[2], start: input.value.length - m[2].length - 1 };
}

function hideFileMenu() {
  fileMenuState.open = false;
  fileMenuState.items = [];
  fileMenuState.index = 0;
  const menu = el('fileMenu');
  if (menu) {
    menu.hidden = true;
    menu.innerHTML = '';
  }
}

function renderFileMenu() {
  const menu = el('fileMenu');
  if (!menu) return;
  if (!fileMenuState.items.length) {
    hideFileMenu();
    return;
  }
  menu.innerHTML = '';
  fileMenuState.items.forEach((entry, i) => {
    const isSkill = entry && entry.kind === 'skill';
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'slash-item' + (i === fileMenuState.index ? ' active' : '');
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(i === fileMenuState.index));
    const name = document.createElement('span');
    name.className = 'file-name';
    name.textContent = isSkill ? entry.name : entry.split('/').pop();
    const full = document.createElement('span');
    full.className = 'slash-desc';
    full.textContent = isSkill ? `/skill:${entry.name}` : entry;
    item.append(name, full);
    item.addEventListener('mousedown', (e) => e.preventDefault());
    item.addEventListener('click', () => applyFileMention(entry));
    menu.appendChild(item);
  });
  menu.hidden = false;
  fileMenuState.open = true;
  menu.children[fileMenuState.index]?.scrollIntoView({ block: 'nearest' });
}

function applyFileMention(entry) {
  const match = currentMention();
  if (entry && entry.kind === 'skill') {
    // pi only expands `/skill:name` at the start of a prompt, so move any text
    // already typed to the right of the command.
    const rest = (match ? input.value.slice(0, match.start) : input.value).trim();
    input.value = rest ? `/skill:${entry.name} ${rest}` : `/skill:${entry.name} `;
  } else {
    const at = match ? match.start : input.value.length;
    input.value = `${input.value.slice(0, at)}@${entry} `;
  }
  hideFileMenu();
  updateSendState();
  input.focus();
}

function updateFileMenu() {
  const match = currentMention();
  if (!match) {
    if (fileMenuState.open) hideFileMenu();
    return;
  }
  fileMenuState.token = match.token;
  const view = activeView();
  clearTimeout(fileTimer);
  fileTimer = setTimeout(async () => {
    let skills = [];
    if (match.token) {
      try {
        skills = (await loadSkills())
          .filter((skill) => matchSkill(skill, match.token))
          // Six rows is all the `@` menu can show; a pinned skill is one the user
          // already decided they use, so it wins a slot over an alphabetical one.
          .sort((a, b) => Number(isPinnedSkill(b.name)) - Number(isPinnedSkill(a.name)))
          .slice(0, 6)
          .map((skill) => ({
            kind: 'skill',
            name: skill.name,
            description: skillNote(skill.name) || skill.description || '',
          }));
      } catch {
        skills = [];
      }
      if (!activeView()) return;
      if (fileMenuState.token !== match.token) return;
      // Skills are already on disk and answer instantly; the workspace scan is
      // not, so show the skills first and merge files when they arrive.
      if (skills.length) {
        fileMenuState.items = skills;
        fileMenuState.index = 0;
        renderFileMenu();
      }
    }
    let files = [];
    try {
      files = await api.listFiles(view?.cwd, match.token);
    } catch {
      files = [];
    }
    if (!activeView()) return;
    if (fileMenuState.token !== match.token) return;
    const items = [...skills, ...files];
    if (!items.length) {
      hideFileMenu();
      return;
    }
    fileMenuState.items = items;
    fileMenuState.index = 0;
    renderFileMenu();
  }, 90);
}

/* ---------------------------- command palette ----------------------- */

const paletteState = { open: false, index: 0, items: [] };

function paletteActions() {
  const view = activeView();
  const actions = [
    { id: 'new', label: t('newChat'), hint: 'Ctrl+T', run: () => el('newSession').click() },
    { id: 'settings', label: t('settingsItem'), hint: '', run: () => openSettings() },
    { id: 'search', label: t('searchItem'), hint: 'Ctrl+F', run: () => openFind() },
    { id: 'undo', label: t('undo'), hint: '/undo', run: () => undoLastMessage() },
    { id: 'redo', label: t('redo'), hint: '', run: () => redoLastMessage() },
    { id: 'compact', label: t('compact'), hint: '/compact', run: () => compactConversation() },
    { id: 'export', label: t('export'), hint: '/export', run: () => exportConversation() },
    { id: 'usage', label: t('usageItem'), hint: '/usage', run: () => el('refreshUsage').click() },
    { id: 'attach', label: t('attachItem'), hint: '', run: () => el('attachBtn').click() },
    {
      id: 'lang',
      label: t('languageItem'),
      hint: lang === 'en' ? 'EN ⇄ TH' : 'TH ⇄ EN',
      run: () => setLanguage(lang === 'en' ? 'th' : 'en'),
    },
  ];
  if (view?.busy) {
    actions.push({ id: 'stop', label: t('stopItem'), hint: 'Esc', run: () => api.abort(view.tabId) });
  }
  actions.push({
    id: 'changes',
    label: t('changesTitle'),
    hint: `${view?.changes?.length || 0}`,
    run: () => {
      closePalette();
      openChanges();
    },
  });
  actions.push({
    id: 'shell',
    label: t('shellHint'),
    hint: '!',
    run: () => {
      closePalette();
      input.value = '!';
      input.focus();
    },
  });

  const query = (el('paletteInput')?.value || '').trim().toLowerCase();
  for (const skill of skillsCache || []) {
    if (query && !matchSkill(skill, query)) continue;
    actions.push({
      id: `skill:${skill.name}`,
      label: skill.name,
      hint: t('skills'),
      run: () => {
        closePalette();
        input.value = `${t('useSkill')} ${skill.name}: `;
        updateSendState();
        input.focus();
      },
    });
  }
  return actions;
}

function renderPalette() {
  const list = el('paletteList');
  if (!list) return;
  list.innerHTML = '';
  if (!paletteState.items.length) {
    const empty = document.createElement('div');
    empty.className = 'slash-empty';
    empty.textContent = t('noMatches');
    list.appendChild(empty);
    return;
  }
  paletteState.items.forEach((item, i) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'palette-item' + (i === paletteState.index ? ' active' : '');
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(i === paletteState.index));
    const label = document.createElement('span');
    label.className = 'palette-label';
    label.textContent = item.label;
    const hint = document.createElement('span');
    hint.className = 'palette-hint';
    hint.textContent = item.hint || '';
    row.append(label, hint);
    row.addEventListener('mousedown', (e) => e.preventDefault());
    row.addEventListener('click', () => runPaletteItem(item));
    list.appendChild(row);
  });
  list.children[paletteState.index]?.scrollIntoView({ block: 'nearest' });
}

function filterPalette() {
  const q = el('paletteInput').value.trim().toLowerCase();
  const all = paletteActions();
  paletteState.items = q ? all.filter((a) => a.label.toLowerCase().includes(q)) : all;
  paletteState.index = 0;
  renderPalette();
}

function openPalette() {
  paletteState.open = true;
  el('paletteOverlay').hidden = false;
  const field = el('paletteInput');
  field.value = '';
  filterPalette();
  field.focus();
}

function closePalette() {
  paletteState.open = false;
  el('paletteOverlay').hidden = true;
  input.focus();
}

function runPaletteItem(item) {
  closePalette();
  try {
    item.run();
  } catch (err) {
    console.error(err);
  }
}

/* ------------------------- find in conversation --------------------- */

const findState = { matches: [], index: 0, open: false };

function transcriptTextNodes() {
  const walker = document.createTreeWalker(transcript, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      if (node.parentElement?.closest('pre, .md-code')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  return nodes;
}

function openFind() {
  findState.open = true;
  el('findBar').hidden = false;
  const field = el('findInput');
  field.focus();
  field.select();
  if (field.value) runFind();
}

function closeFind() {
  findState.open = false;
  el('findBar').hidden = true;
  if (typeof CSS !== 'undefined' && CSS.highlights) CSS.highlights.delete('fp-find');
  findState.matches = [];
}

async function runFind() {
  const query = el('findInput').value;
  const count = el('findCount');
  findState.matches = [];
  findState.index = 0;
  if (typeof CSS !== 'undefined' && CSS.highlights) CSS.highlights.delete('fp-find');
  if (!query) {
    count.textContent = '0/0';
    return;
  }
  // Search reads the drawn text only, so the older history is fetched and drawn first.
  await loadAllOlder();
  // The reader may have typed on while the chunks were on their way.
  if (el('findInput').value !== query) return;
  const needle = query.toLowerCase();
  for (const node of transcriptTextNodes()) {
    const hay = node.nodeValue.toLowerCase();
    let from = 0;
    for (;;) {
      const at = hay.indexOf(needle, from);
      if (at === -1) break;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + needle.length);
      findState.matches.push(range);
      from = at + needle.length;
    }
  }
  if (findState.matches.length && typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function') {
    CSS.highlights.set('fp-find', new Highlight(...findState.matches));
  }
  count.textContent = findState.matches.length ? `1/${findState.matches.length}` : t('noMatches');
  if (findState.matches.length) focusFindMatch(0);
}

function focusFindMatch(index) {
  if (!findState.matches.length) return;
  const n = findState.matches.length;
  findState.index = ((index % n) + n) % n;
  const range = findState.matches[findState.index];
  el('findCount').textContent = `${findState.index + 1}/${n}`;
  const rect = range.getBoundingClientRect();
  transcript.scrollTop += rect.top - transcript.getBoundingClientRect().top - transcript.clientHeight / 2;
}

/* ------------------------------ undo / redo ------------------------- */

async function undoLastMessage() {
  const view = activeView();
  if (!view) return;
  // A running turn used to refuse the step back outright, which is exactly the
  // moment people want it: they see the answer heading the wrong way and want to
  // rephrase. Nothing is recoverable either way — the tokens this turn already
  // spent are gone and its work is thrown away — so the cost is named and the
  // turn is stopped first.
  if (view.busy) {
    showConfirmDialog({
      kind: 'undoBusy',
      state: { tabId: view.tabId },
      title: t('undoBusyTitle'),
      sub: t('undoBusySub'),
      target: t('undoBusyMeta'),
      action: t('undoBusyAction'),
    });
    return;
  }
  // The session stores what the model saw: for `/skill:…` that is the whole
  // SKILL.md ahead of the user's words. The bubble on screen holds the short
  // form the user typed, so that is the one to put back.
  const typed = lastUserText(view);
  const res = await api.undo(view.tabId);
  if (!res?.ok) return showNotice(res?.reason === 'busy' ? t('undoBusy') : t('undoEmpty'));
  finishUndo(view, res.entryId, typed || res.text);
}

/** Shared tail of both undo paths: the redo handle, the composer text, the notice. */
function finishUndo(view, entryId, text) {
  view.undoEntryId = entryId || null;
  const restored = composerText(text);
  if (restored) {
    // The session no longer holds this message. Any pending copy of the same
    // text that is still floating on the renderer side (a history event that
    // never got to claim it — a send that errored midway, a rewritten prompt
    // that broke the prefix match) would be re-inserted by the incoming merge
    // on the repaint that follows the undo. The text is back in the input now,
    // so that copy is stale; drop it or the bubble never disappears.
    dropStalePending(view, restored);
    input.value = restored;
    updateSendState();
    input.focus();
  }
  showNotice(t('undoDone'), 4200);
}

/**
 * Step back while the tab is busy: stop the turn the way Cancel does, then undo.
 * `prompt:takeBack` already does exactly that pair, so there stays one abort path
 * and one place where "the user stopped this themselves" is recorded — otherwise
 * the stop would be reported as the provider failing.
 */
async function undoWhileBusy(tabId) {
  const view = views.get(tabId);
  if (!view) return;
  // `takeBack` reports only success; the text to restore is the newest user
  // message, which is on screen already.
  const text = lastUserText(view);
  const res = await api.takeBackPrompt(view.tabId);
  if (!res?.ok) return showNotice(t('undoBusy'));
  finishUndo(view, null, text);
}

/** The newest user message in a view, for putting back in the composer. */
function lastUserText(view) {
  const msgs = view && Array.isArray(view.messages) ? view.messages : [];
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const m = msgs[i];
    if (m && m.kind === 'user' && (typeof m.text === 'string' ? m.text : m.skill)) return userEntryText(m);
  }
  return '';
}

/**
 * The composer form of a user entry. History keeps the skill's name beside the
 * words (the expansion itself is dropped), so the command that loads it can be
 * rebuilt when the message is taken back.
 */
function userEntryText(m) {
  const text = m && typeof m.text === 'string' ? m.text : '';
  if (!m || !m.skill) return text;
  if (text === `/skill:${m.skill}`) return text;
  return text ? `/skill:${m.skill} ${text}` : `/skill:${m.skill}`;
}

/**
 * A stored prompt put back in the composer. A raw `/skill:` expansion becomes
 * the command again, so pressing Enter re-runs the skill instead of sending a
 * copy of its manual as an ordinary question.
 */
const SKILL_EXPANSION = /^<skill name="([^"\r\n]+)"[^>]*>[\s\S]*?<\/skill>\r?\n*/;

function composerText(raw) {
  const s = String(raw || '');
  const m = SKILL_EXPANSION.exec(s);
  if (!m) return s;
  const rest = s.slice(m[0].length).trim();
  return rest ? `/skill:${m[1]} ${rest}` : `/skill:${m[1]}`;
}

/**
 * Drop pending user copies that the session just stopped holding.
 *
 * Mirrors the boundary rule the incoming merge uses to claim a pending copy, so
 * a message whose session text was rewritten (template, `/skill:` prefix) is
 * still caught: prefix match counts when what follows is a text boundary.
 */
function dropStalePending(view, undoneText) {
  const msgs = view && Array.isArray(view.messages) ? view.messages : [];
  if (!msgs.length) return;
  const mine = String(undoneText || '').trim();
  if (!mine) return;
  const sameText = (m) => {
    const theirs = String(m.text || '').trim();
    if (theirs === mine) return true;
    const [pre, post] = theirs.length >= mine.length ? [mine, theirs] : [theirs, mine];
    if (!post.startsWith(pre)) return false;
    const nextChar = post.charAt(pre.length);
    return nextChar === '\n' || nextChar === ' ' || nextChar === '\t';
  };
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const m = msgs[i];
    if (m && m.pending && m.kind === 'user' && sameText(m)) msgs.splice(i, 1);
  }
}

async function redoLastMessage() {
  const view = activeView();
  if (!view) return;
  const entryId = view.undoEntryId;
  if (!entryId) return showNotice(t('redoEmpty'));
  const res = await api.redo(view.tabId, entryId);
  if (!res?.ok) return showNotice(t('redoEmpty'));
  view.undoEntryId = null;
}

async function compactConversation() {
  const view = activeView();
  if (!view) return;
  // While a turn is running, run it when that turn finishes instead of telling
  // the user to come back later: everything else already waits in the queue.
  if (view.busy) {
    queueAction(`/${t('compact')}`, () => runCompact(view));
    return;
  }
  await runCompact(view);
}

async function runCompact(view) {
  if (!view) return;
  if (view.compacting) return;
  setCompacting(view, true);
  // The end event of this very compaction must not wipe the bar: the result line
  // (done / failed) that belongs to the command is printed below.
  view.compactManual = true;
  showNotice(`${t('compact')}…`, 0, view.tabId);
  try {
    let res = null;
    try {
      res = await api.compact(view.tabId);
    } catch (err) {
      res = { ok: false, reason: err?.message || String(err) };
    }
    if (res?.ok) {
      showNotice(t('compactDone'), 3200, view.tabId);
    } else {
      // The bridge already says why it failed; the line used to hide it.
      console.log('compact failed:', res?.reason || 'no reason');
      showNotice(`${t('compactFailed')}: ${res?.reason || '?'}`, 8000, view.tabId);
    }
  } finally {
    // Cleared however the work ended: a compaction that throws must not leave the
    // composer locked with nothing running behind it.
    view.compactManual = false;
    setCompacting(view, false);
  }
  refreshContextMeter();
  // Running the command does not produce a turn, so nothing else would notice
  // that the queue can move again.
  drainQueue(view);
}

/**
 * The window's view of "this chat is being compacted".
 *
 * Kept on the view, not on the bar: switching tabs and coming back must restore
 * the same state, and the composer of a chat that is busy compacting has to stay
 * closed even while another chat is on screen.
 */
function setCompacting(view, on, options) {
  if (!view) return;
  const was = Boolean(view.compacting);
  view.compacting = Boolean(on);
  if (view.compacting && !was) view.compactStartedAt = Date.now();
  // Only a run that finished on its own teaches the estimate; an aborted one is shorter than a real one.
  if (!view.compacting && was && view.compactStartedAt && !options?.aborted) {
    rememberCompactMs(Date.now() - view.compactStartedAt);
  }
  if (!view.compacting) view.compactStartedAt = 0;
  if (!payloadTabIsActive(view)) return;
  updateSendState();
  input.placeholder = on ? t('placeholderCompacting') : view.busy ? t('placeholderBusy') : t('placeholderIdle');
  paintWorkingHint();
}

async function exportConversation() {
  const view = activeView();
  if (!view) return;
  const res = await api.exportSession(view.tabId);
  showNotice(res?.ok ? `${t('exportDone')}${res.path ? `: ${res.path}` : ''}` : t('noMatches'), 6000);
}

/* --------------------------- ask_user dialog ------------------------ */

/*
 * The card sits in #questionDock, above the composer. It is not a modal: the
 * user can still scroll the chat to read the context. One card can hold several
 * questions; each gets lettered choices (A, B, C…) and an optional free-text line.
 * A single question with choices answers on the first click, as before.
 */
let questionCard = null; // { id, items, picks, root, send }

const choiceLetter = (i) => String.fromCharCode(65 + i);

function normalizeChoice(option) {
  if (typeof option === 'string') return { label: option, recommended: false };
  return { label: String(option?.label ?? ''), recommended: Boolean(option?.recommended) };
}

/** What the agent receives: the plain choice for one question, a numbered list for several. */
function questionAnswerText(items, picks) {
  if (items.length === 1) return picks[0];
  return items.map((item, i) => `${i + 1}. ${item.question}: ${picks[i]}`).join('\n');
}

function removeQuestionCard() {
  questionCard = null;
  const dock = el('questionDock');
  if (dock) {
    dock.replaceChildren();
    dock.hidden = true;
  }
}

function showQuestion(payload) {
  // A new question while one is open means the old one was dropped: release it.
  if (questionCard) api.respondQuestion(questionCard.id, null);
  const items = (Array.isArray(payload.questions) && payload.questions.length
    ? payload.questions
    : [{ question: payload.question, options: payload.options || [] }]
  ).map((item) => ({
    question: String(item?.question ?? '').trim(),
    options: (item?.options || []).map(normalizeChoice).filter((c) => c.label),
  })).filter((item) => item.question);
  if (!items.length) return;

  const single = items.length === 1;
  const picks = items.map(() => null);
  const root = document.createElement('section');
  root.className = 'question-card';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', t('questionTitle'));

  const head = document.createElement('p');
  head.className = 'question-card-title';
  head.textContent = t('questionTitle');
  root.appendChild(head);

  const card = { id: payload.id, items, picks, root, send: null };
  const refreshSend = () => {
    if (card.send) card.send.disabled = picks.some((p) => !p);
  };

  items.forEach((item, qi) => {
    const block = document.createElement('div');
    block.className = 'question-card-block';

    const text = document.createElement('p');
    text.className = 'question-card-q';
    // Line one is the decision; lines under it are the fine print.
    const [lead, ...rest] = item.question.split('\n');
    const leadEl = document.createElement('strong');
    leadEl.className = 'question-lead';
    leadEl.textContent = (single ? '' : `${qi + 1}. `) + lead;
    text.appendChild(leadEl);
    for (const line of rest) {
      if (!line.trim()) continue;
      const note = document.createElement('span');
      note.className = 'question-note';
      note.textContent = line;
      text.appendChild(note);
    }
    block.appendChild(text);

    const choices = document.createElement('div');
    choices.className = 'question-choices';
    const textInput = document.createElement('input');
    textInput.type = 'text';
    textInput.className = 'question-card-input';
    textInput.autocomplete = 'off';
    textInput.placeholder = t('answerHint');

    item.options.forEach((opt, oi) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `question-choice${opt.recommended ? ' recommended' : ''}`;
      const letter = document.createElement('span');
      letter.className = 'question-choice-letter';
      letter.textContent = choiceLetter(oi);
      const label = document.createElement('span');
      label.className = 'question-choice-label';
      label.textContent = opt.label;
      btn.append(letter, label);
      if (opt.recommended) {
        const tag = document.createElement('span');
        tag.className = 'question-choice-tag';
        tag.textContent = t('questionRecommended');
        btn.appendChild(tag);
      }
      btn.addEventListener('click', () => {
        if (single) {
          answerQuestion(opt.label);
          return;
        }
        picks[qi] = opt.label;
        textInput.value = '';
        for (const other of choices.querySelectorAll('.question-choice')) other.classList.toggle('picked', other === btn);
        refreshSend();
      });
      choices.appendChild(btn);
    });
    if (item.options.length) block.appendChild(choices);

    // Free text: always there, so a question without choices can still be answered.
    textInput.addEventListener('input', () => {
      picks[qi] = textInput.value.trim() || null;
      for (const other of choices.querySelectorAll('.question-choice')) other.classList.remove('picked');
      refreshSend();
    });
    textInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        if (single || picks.every(Boolean)) answerQuestion(questionAnswerText(items, picks));
      } else if (e.key === 'Escape') {
        answerQuestion(null);
      }
    });
    block.appendChild(textInput);
    root.appendChild(block);
  });

  const actions = document.createElement('div');
  actions.className = 'question-card-actions';
  const skip = document.createElement('button');
  skip.type = 'button';
  skip.className = 'ghost';
  skip.textContent = t('skip');
  skip.addEventListener('click', () => answerQuestion(null));
  const send = document.createElement('button');
  send.type = 'button';
  send.className = 'send';
  send.textContent = t('answer');
  send.disabled = true;
  send.addEventListener('click', () => answerQuestion(questionAnswerText(items, picks)));
  card.send = send;
  actions.append(skip, send);
  root.appendChild(actions);

  questionCard = card;
  const dock = el('questionDock');
  dock.replaceChildren(root);
  dock.hidden = false;
  (root.querySelector('.question-choice') || root.querySelector('.question-card-input'))?.focus();
}

function answerQuestion(answer) {
  if (!questionCard) return;
  api.respondQuestion(questionCard.id, answer);
  removeQuestionCard();
  input.focus();
}

/* ------------------------------ thinking ---------------------------- */

/** Human label for a reasoning level; unknown levels pass through. */
const THINKING_LEVEL_KEYS = {
  off: 'thinkingOff',
  minimal: 'thinkingMinimal',
  low: 'thinkingLow',
  medium: 'thinkingMedium',
  high: 'thinkingHigh',
};
function thinkingLevelLabel(level) {
  const key = THINKING_LEVEL_KEYS[level];
  return key ? t(key) : level;
}

/**
 * The reasoning-effort switch.
 *
 * Shaped like the approval switch: one radio per level, plus a thumb that slides
 * to the chosen one. Colour runs from green to red across the track, so the cost
 * of the setting is readable without reading the labels — green is the frugal
 * end (thinking off costs nothing), red the expensive one (the model thinks hard
 * on every turn).
 *
 * The control is always present. It used to be removed whenever the model had no
 * reasoning support, so it appeared and vanished as models were switched; now the
 * same slot stays and the switch dims and locks instead. Locks, not lies: a
 * control that accepts a click and does nothing is worse than one that says why.
 */

/** Order levels cheapest-to-dearest, so the colour ramp lines up with cost. */
const THINKING_ORDER = ['off', 'minimal', 'low', 'medium', 'high'];

/** Shown when the level list is empty or the model reports no support. */
function thinkingLevelsFor(thinking) {
  const offered = Array.isArray(thinking?.levels) ? thinking.levels.filter(Boolean) : [];
  if (!thinking?.supported || !offered.length) return null;
  // Keep the SDK's own set; only fall back to a sensible order for display.
  return THINKING_ORDER.filter((level) => offered.includes(level)).concat(
    offered.filter((level) => !THINKING_ORDER.includes(level))
  );
}

function paintThinking(thinking) {
  const btn = el('thinkingBtn');
  const menu = el('thinkingMenu');
  const note = el('thinkingNote');
  if (!btn || !menu) return;
  const select = el('thinkingSelect');

  const levels = thinkingLevelsFor(thinking);
  const unsupported = !levels;

  // The hidden select stays the value source so the change handler and any test
  // that drives it keep working.
  if (!unsupported && select) {
    const key = levels.join(',');
    if (select.dataset.levels !== key) {
      select.dataset.levels = key;
      select.innerHTML = levels
        .map((level) => `<option value="${escapeHtml(level)}">${escapeHtml(level)}</option>`)
        .join('');
    }
    select.value = thinking.level || levels[0];
  }

  const chosen = unsupported ? 'off' : thinking.level || levels[0];
  const valueEl = el('thinkingValue');
  if (valueEl) valueEl.textContent = thinkingLevelLabel(chosen);

  // Rebuild the rows only when the level set changes or the language does:
  // rebuilding on every paint would reset focus, but the labels are translated,
  // so a language switch must rebuild.
  const key = `${unsupported ? 'unsupported' : levels.join(',')}|${lang}`;
  if (menu.dataset.levels !== key) {
    menu.dataset.levels = key;
    const shown = unsupported ? ['off'] : levels;
    menu.replaceChildren(
      ...shown.map((level) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'think-item';
        row.dataset.level = level;
        row.setAttribute('role', 'option');
        row.textContent = thinkingLevelLabel(level);
        row.disabled = unsupported;
        row.addEventListener('click', () => {
          const sel = el('thinkingSelect');
          setThinkingMenu(false);
          // Clicking the level already chosen is a no-op: the SDK call costs a
          // round trip and changes nothing.
          if (!sel || sel.value === level) return;
          sel.value = level;
          sel.dispatchEvent(new Event('change'));
        });
        return row;
      })
    );
  }

  for (const row of menu.querySelectorAll('.think-item')) {
    row.setAttribute('aria-selected', String(row.dataset.level === chosen));
  }
  btn.disabled = unsupported;
  btn.classList.toggle('is-locked', unsupported);
  btn.setAttribute('aria-disabled', String(unsupported));
  if (note) {
    note.hidden = !unsupported;
    note.textContent = unsupported ? t('thinkingUnsupported') : '';
  }
}

/** Open or close the reasoning list. */
function setThinkingMenu(open) {
  const menu = el('thinkingMenu');
  const btn = el('thinkingBtn');
  if (!menu || !btn) return;
  menu.hidden = !open;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

/* --------------------------- wiring: compose ------------------------ */

input.addEventListener('input', () => updateFileMenu());

input.addEventListener('keydown', (e) => {
  // The @ menu and its arrow/Tab/Enter keys are handled by the composer
  // listener above; this one only owns the `!shell` shortcut.
  if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && input.value.trim().startsWith('!')) {
    e.preventDefault();
    e.stopPropagation();
    runShellCommand(input.value);
  }
});

/* --------------------------- wiring: buttons ------------------------ */

el('thinkingSelect')?.addEventListener('change', async (e) => {
  const view = activeView();
  if (!view) return;
  const thinking = await api.setThinking(view.tabId, e.target.value);
  paintThinking(thinking);
});

// The dropdown opens on hover — one gesture, no click — and stays open while the
// pointer is anywhere in the slot, the list included. Click and keyboard still
// work, and Escape or a click elsewhere closes it.
let thinkHideTimer = 0;
const thinkSlot = document.querySelector('.think-slot');
thinkSlot?.addEventListener('pointerenter', () => {
  clearTimeout(thinkHideTimer);
  setThinkingMenu(true);
});
thinkSlot?.addEventListener('pointerleave', () => {
  clearTimeout(thinkHideTimer);
  thinkHideTimer = setTimeout(() => {
    if (!thinkSlot.contains(document.activeElement)) setThinkingMenu(false);
  }, 160);
});
thinkSlot?.addEventListener('focusin', () => setThinkingMenu(true));
thinkSlot?.addEventListener('focusout', () => {
  setTimeout(() => {
    if (!thinkSlot.contains(document.activeElement)) setThinkingMenu(false);
  }, 0);
});
el('thinkingBtn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setThinkingMenu(el('thinkingMenu')?.hidden !== false);
});
document.addEventListener('click', (e) => {
  const menu = el('thinkingMenu');
  if (!menu || menu.hidden) return;
  if (!e.target.closest('.think-slot')) setThinkingMenu(false);
});
document.addEventListener('keydown', (e) => {
  const menu = el('thinkingMenu');
  if (e.key !== 'Escape' || !menu || menu.hidden) return;
  setThinkingMenu(false);
  el('thinkingBtn')?.focus();
});
el('undoBtn')?.addEventListener('click', undoLastMessage);

el('findInput')?.addEventListener('input', runFind);
el('findInput')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    focusFindMatch(findState.index + (e.shiftKey ? -1 : 1));
  } else if (e.key === 'Escape') {
    closeFind();
  }
});
el('findNext')?.addEventListener('click', () => focusFindMatch(findState.index + 1));
el('findPrev')?.addEventListener('click', () => focusFindMatch(findState.index - 1));
el('findClose')?.addEventListener('click', closeFind);

el('paletteInput')?.addEventListener('input', filterPalette);
el('paletteInput')?.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = paletteState.items.length;
    if (!n) return;
    paletteState.index = (paletteState.index + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
    renderPalette();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const item = paletteState.items[paletteState.index];
    if (item) runPaletteItem(item);
  } else if (e.key === 'Escape') {
    closePalette();
  }
});
el('paletteOverlay')?.addEventListener('click', (e) => {
  if (e.target === el('paletteOverlay')) closePalette();
});

// The agent's wait ended without an answer from this card (stop, or a newer
// question): the card goes too, so it cannot be clicked into a dead request.
api.onQuestionClosed?.((p) => {
  if (questionCard && p?.id === questionCard.id) removeQuestionCard();
});

/* ------------------------- the helper ------------------------- */

/** The helper set for every chat, or null. */
let helperPick = null;
/** The models listed while the menu is choosing a helper; null when it chooses the chat's model. */
let helperMenu = null;

function paintHelperButton() {
  const button = el('helperBtn');
  button.classList.toggle('on', Boolean(helperPick));
  el('helperRemove').hidden = !helperPick;
  const known = (activeView()?.models || []).find((m) => helperPick && modelKey(m) === modelKey(helperPick));
  const name = helperPick ? known?.name || helperPick.id : t('helperOff');
  el('helperName').textContent = name;
  button.title = helperPick ? `${t('helperRowTitle')}: ${FPProvider.providerLabel(helperPick.provider)} · ${name}` : t('helperMenuTitle');
  paintProviderMark(el('helperMark'), helperPick?.provider);
}

function setHelper(pick) {
  helperPick = pick;
  paintHelperButton();
  api.setPrefs({ helperPick: pick }).catch(() => {});
  input.focus();
}

function leaveHelperMenu() {
  helperMenu = null;
  el('modelMenuHelper').hidden = true;
  modelRefresh.hidden = false;
  renderModelMenu(menuModels, menuCurrent);
  syncModelMenuSelection();
}

async function openHelperMenu() {
  if (helperMenu) return closeModelMenu({ focus: true });
  closeModelMenu();
  const view = activeView();
  if (!view) return;
  const res = await api.helperOptions(view.tabId).catch(() => null);
  const allowed = new Set((res?.providers || []).flatMap((p) => p.models.map((id) => modelKey({ provider: p.id, id }))));
  const models = (view.models || []).filter((m) => allowed.has(modelKey(m)));
  if (!models.length) return showNotice(t('helperNone'), 6000);
  helperMenu = models;
  el('modelMenuHelper').hidden = false;
  modelRefresh.hidden = true;
  renderModelMenu(models, helperPick);
  openModelMenu();
  modelPickerBtn.setAttribute('aria-expanded', 'false');
  syncModelMenuSelection();
  modelList.querySelector('.model-option[aria-selected="true"]')?.scrollIntoView({ block: 'center' });
}

el('helperBtn').addEventListener('click', openHelperMenu);
el('helperRemove').addEventListener('click', () => {
  closeModelMenu();
  setHelper(null);
});
el('helperClear').addEventListener('click', () => {
  closeModelMenu({ focus: true });
  setHelper(null);
});

/** A helper's report saved in a chat by the 0.9.27 `/helper`. */
function renderHelperReport(m) {
  const card = document.createElement('details');
  card.className = 'helper-report';
  card.open = true;
  const head = document.createElement('summary');
  const [provider, ...rest] = String(m.label || '').split('/');
  head.append(providerLogoImg(provider));
  head.append(`${t('helperRowTitle')} · ${FPProvider.providerLabel(provider)} · ${rest.join('/')} · ${t(m.ok ? 'helperDone' : 'helperFailed')}`);
  const task = document.createElement('p');
  task.className = 'helper-report-task';
  task.textContent = `${t('helperTask')}: ${m.task || ''}`;
  const body = document.createElement('div');
  body.className = 'body';
  MD.renderInto(body, String(m.report || ''), { copiedLabel: t('copied') });
  card.append(head, task, body);
  transcript.appendChild(card);
}

SLASH_COMMANDS.push({
  name: '/helper',
  en: 'Choose the helper the chat’s model hands work to',
  th: 'เลือกผู้ช่วยที่โมเดลของแชทจะแบ่งงานให้',
  run: () => openHelperMenu(),
});

/* --------------------------- wiring: events ------------------------- */

api.onTodos((p) => {
  const view = viewFor(p);
  if (!view) return;
  view.todos = p.items || [];
  if (view.tabId === activeTabId) renderTodos(view.todos);
});

api.onQuestion((p) => {
  if (p.tabId && p.tabId !== activeTabId) return;
  showQuestion(p);
});

api.onHistory((p) => {
  if (!p?.state) return;
  // Only the chat on screen is repainted. History for another tab (compact,
  // undo/redo, a provider key change) updates that tab's stored state and
  // leaves the reader where they are.
  applyTabState(p.state, { show: p.state.tabId === activeTabId });
});

api.onSettled(() => {
  refreshContextMeter();
  const view = activeView();
  if (view) paintThinking(view.thinking);
});

/* --------------------------- wiring: shortcuts ---------------------- */

window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return;
  const key = e.key.toLowerCase();
  if (key === 'p' || (key === 'k' && !e.shiftKey)) {
    e.preventDefault();
    if (paletteState.open) closePalette();
    else openPalette();
    return;
  }
  if (key === 'f') {
    e.preventDefault();
    openFind();
    return;
  }
  if (key === 't') {
    e.preventDefault();
    el('newSession').click();
    return;
  }
  /*
   * Ctrl+Z is deliberately NOT bound here.
   *
   * It is the shortcut every text field on Windows has, and the composer is a text
   * field: people press it to fix a word they just typed. Binding it to "undo the
   * last message and the work that followed it" made that instinct destructive —
   * the wrong press rolled a whole turn back, and it fired even when the pending
   * question had nothing to do with what was being typed. The action still exists,
   * on the button in the composer and as `/undo` in the palette, where it is named
   * and cannot be hit by muscle memory.
   */
});

/* --------------------------- wiring: links -------------------------- */

document.addEventListener('click', (e) => {
  const link = e.target.closest?.('a.md-link');
  if (!link) return;
  e.preventDefault();
  api.openExternal(link.getAttribute('href') || '');
});

/* ---------------------------- initial paint ------------------------- */

paintContext(null, { clear: true });
renderTodos(activeView()?.todos || []);

/* ------------------------- extra slash commands ---------------------- */

SLASH_COMMANDS.push(
  {
    name: '/undo',
    en: 'Undo your last message and the work that followed it',
    th: 'ย้อนกลับข้อความล่าสุดและงานที่ตามมา',
    run: () => undoLastMessage(),
  },
  {
    name: '/redo',
    en: 'Restore what undo took away',
    th: 'ทำซ้ำสิ่งที่เพิ่งย้อนกลับ',
    run: () => redoLastMessage(),
  },
  {
    name: '/compact',
    en: 'Summarize the conversation to free context',
    th: 'ย่อบทสนทนาเพื่อคืนพื้นที่บริบท',
    run: () => compactConversation(),
  },
  {
    name: '/export',
    en: 'Save this conversation as an HTML file',
    th: 'บันทึกบทสนทนาเป็นไฟล์ HTML',
    run: () => exportConversation(),
  },
  {
    name: '/find',
    en: 'Search inside this conversation',
    th: 'ค้นหาข้อความในบทสนทนานี้',
    run: () => openFind(),
  },
  {
    name: '/files',
    en: 'Insert a file path from the workspace',
    th: 'แทรกพาธไฟล์จากโฟลเดอร์งาน',
    run: () => {
      input.value = '@';
      updateSendState();
      updateFileMenu();
      input.focus();
    },
  },
  {
    name: '/thinking',
    en: 'Change how hard the model reasons',
    th: 'ปรับระดับการคิดของโมเดล',
    run: () => {
      // The visible control is the switch; the select behind it is hidden, so
      // focusing it did nothing visible. Focus the chosen position so a
      // keyboard user lands on the control rather than nowhere.
      const chosen = el('thinkingSwitch')?.querySelector('input:checked') || el('thinkingSwitch')?.querySelector('input');
      if (chosen) chosen.focus();
      else showNotice(t('noMatches'), 2000);
    },
  },
  {
    name: '/changes',
    en: 'Review the files the agent changed this session',
    th: 'ตรวจไฟล์ที่ agent แก้ในเซสชันนี้',
    run: () => openChanges(),
  }
);

/* --------------------------- review changes ------------------------- */

Object.assign(STRINGS.en, {
  reviewChanges: 'Review',
  changesTitle: 'Changes in this session',
  changesSub: 'Files the agent edited. Reverting puts back the version from before it touched them.',
  revertAll: 'Revert all',
  revert: 'Revert',
  showDiff: 'Diff',
  hideDiff: 'Hide',
  filesChanged: '{n} file(s) changed',
  changesEmpty: 'No files changed yet',
  reverted: 'Reverted {n} file(s)',
  revertFailed: 'Could not revert: {why}',
  skills: 'Skills',
  useSkill: 'Use the skill',
});

Object.assign(STRINGS.th, {
  reviewChanges: 'ตรวจการแก้ไข',
  changesTitle: 'ไฟล์ที่แก้ในเซสชันนี้',
  changesSub: 'ไฟล์ที่ agent แก้ กดย้อนกลับเพื่อคืนเวอร์ชันก่อนที่ agent จะแตะ',
  revertAll: 'ย้อนทั้งหมด',
  revert: 'ย้อนกลับ',
  showDiff: 'ดู diff',
  hideDiff: 'ซ่อน',
  filesChanged: 'แก้ {n} ไฟล์',
  changesEmpty: 'ยังไม่มีไฟล์ที่ถูกแก้',
  reverted: 'ย้อนกลับแล้ว {n} ไฟล์',
  revertFailed: 'ย้อนไม่สำเร็จ: {why}',
  skills: 'สกิล',
  useSkill: 'ใช้สกิล',
});

/* ------------------------ what the wording audit added ------------------- */
/*
 * `t()` answers with the key itself when a string is missing, so a hole here
 * reaches the screen as the literal word `keyAria`. These are the surfaces that
 * had no entry at all: three placeholders, one warning paragraph and the
 * accessible names of icon-only controls — a screen reader is their only reader.
 */
Object.assign(STRINGS.en, {
  findInChat: 'Search this conversation',
  paletteTaskHint: 'Type a command or a task…',
  answerHint: 'Type your answer',
  resetHint:
    'This resets folder overrides and language. Your chats, skills, and API keys are not affected.',
  keyAria: 'API key field',
  accountIdAria: 'Account ID field',
  accountIdPh: 'Account ID (optional)',
  freeQuotaTitle: 'Free daily quota',
  ariaStatus: 'Status',
  ariaModelPick: 'Model list',
  ariaSponsored: 'Sponsored',
  ariaCommands: 'Commands',
  ariaFiles: 'Files',
  ariaSections: 'Settings sections',
  ariaProviders: 'Providers',
  ariaLanguage: 'Language',
  ariaImage: 'Image',
  ariaClose: 'Close',
  aboutCopyright: '© 2026 Chanathip Cheumklang · All rights reserved',
});

Object.assign(STRINGS.th, {
  findInChat: 'ค้นหาในบทสนทนานี้',
  paletteTaskHint: 'พิมพ์คำสั่งหรืองาน…',
  answerHint: 'พิมพ์คำตอบของคุณ',
  resetHint:
    'การรีเซ็ตนี้ล้างโฟลเดอร์ที่ตั้งไว้และการตั้งค่าภาษา — แชท สกิล และคีย์ API ยังอยู่ครบ',
  keyAria: 'ช่องคีย์ API',
  accountIdAria: 'ช่อง ID บัญชี',
  accountIdPh: 'ID บัญชี (ไม่บังคับ)',
  freeQuotaTitle: 'โควตาฟรีรายวัน',
  ariaStatus: 'สถานะ',
  ariaModelPick: 'รายการโมเดล',
  ariaSponsored: 'ผู้สนับสนุน',
  ariaCommands: 'คำสั่ง',
  ariaFiles: 'ไฟล์',
  ariaSections: 'หมวดในหน้าตั้งค่า',
  ariaProviders: 'ผู้ให้บริการ',
  ariaLanguage: 'ภาษา',
  ariaImage: 'รูปภาพ',
  ariaClose: 'ปิด',
  aboutCopyright: '© 2026 Chanathip Cheumklang · สงวนลิขสิทธิ์',
});

/**
 * The "files changed" strip used to sit above the composer on every turn, which
 * crowded the input. It is gone; review stays available from the command
 * palette (Ctrl+P) and from `/changes`. Callers keep calling this so nothing
 * has to know the element disappeared.
 */
function renderChangesBar() {}

/** Rebuild a unified-diff text block from the stored hunks, for the dialog. */
function diffTextFor(change) {
  const lines = [`--- a/${change.rel}`, `+++ b/${change.rel}`];
  for (const hunk of change.hunks || []) {
    const first = hunk.ops.find((op) => op.aLine) || hunk.ops[0];
    const last = [...hunk.ops].reverse().find((op) => op.bLine) || first;
    if (!first) continue;
    lines.push(`@@ -${first.aLine || 0} +${last.bLine || 0} @@`);
    for (const op of hunk.ops) {
      const mark = op.type === 'ins' ? '+' : op.type === 'del' ? '-' : ' ';
      lines.push(`${mark}${op.text}`);
    }
  }
  return `\`\`\`diff\n${lines.join('\n')}\n\`\`\``;
}

function renderChangesList(changes) {
  const list = el('changesList');
  if (!list) return;
  list.innerHTML = '';
  const rows = Array.isArray(changes) ? changes : [];
  if (!rows.length) {
    const empty = document.createElement('div');
    empty.className = 'slash-empty';
    empty.textContent = t('changesEmpty');
    list.appendChild(empty);
    return;
  }
  rows.forEach((change, i) => {
    const row = document.createElement('div');
    row.className = 'change-row';
    const head = document.createElement('div');
    head.className = 'change-head';
    const name = document.createElement('span');
    name.className = 'change-path';
    name.textContent = change.rel;
    name.title = change.path;
    const counts = document.createElement('span');
    counts.className = 'diff-counts';
    counts.innerHTML = `<span class="d-add">+${change.added || 0}</span>` +
      (change.removed ? `<span class="d-del">−${change.removed}</span>` : '');
    const diffBtn = document.createElement('button');
    diffBtn.type = 'button';
    diffBtn.className = 'ghost small';
    diffBtn.textContent = t('showDiff');
    const revertBtn = document.createElement('button');
    revertBtn.type = 'button';
    revertBtn.className = 'ghost small danger';
    revertBtn.textContent = t('revert');
    revertBtn.addEventListener('click', () => revertChanges(change.path));

    const body = document.createElement('div');
    body.className = 'change-diff';
    body.hidden = true;
    diffBtn.addEventListener('click', () => {
      body.hidden = !body.hidden;
      diffBtn.textContent = body.hidden ? t('showDiff') : t('hideDiff');
      if (!body.hidden && !body.dataset.painted) {
        body.dataset.painted = '1';
        MD.renderInto(body, diffTextFor(change), { copiedLabel: t('copied') });
      }
    });

    head.append(name, counts, diffBtn, revertBtn);
    row.append(head, body);
    list.appendChild(row);
    if (i === 0 && rows.length === 1) diffBtn.click();
  });
}

async function openChanges() {
  const view = activeView();
  if (!view) return;
  const res = await api.listChanges(view.tabId);
  view.changes = res?.changes || [];
  renderChangesList(view.changes);
  el('changesOverlay').hidden = false;
}

async function revertChanges(path, all) {
  const view = activeView();
  if (!view) return;
  const res = await api.revertChanges(view.tabId, path, Boolean(all));
  if (!res?.ok) {
    showNotice(t('revertFailed', { why: res?.reason || 'error' }), 4000);
    return;
  }
  const fresh = await api.listChanges(view.tabId);
  view.changes = fresh?.changes || [];
  renderChangesList(view.changes);
  renderChangesBar(view.changes);
  showNotice(t('reverted', { n: (res.reverted || []).length }), 2600);
}

el('changesClose')?.addEventListener('click', () => {
  el('changesOverlay').hidden = true;
});
el('changesRevertAll')?.addEventListener('click', () => {
  if (!el('changesList')?.children.length) return;
  revertChanges(null, true);
});
el('changesOverlay')?.addEventListener('click', (e) => {
  if (e.target === el('changesOverlay')) el('changesOverlay').hidden = true;
});

api.onChanges((p) => {
  const view = viewFor(p);
  if (!view) return;
  view.changes = p.changes || [];
  if (view.tabId !== activeTabId) return;
  renderChangesBar(view.changes);
  if (!el('changesOverlay')?.hidden) renderChangesList(view.changes);
});

/* ------------------------------ skills menu ------------------------- */

let skillsCache = null;
// Warm the list once this script has finished evaluating. The first `/skill`
// then opens with the skills already in hand instead of waiting on an IPC scan,
// and a failure is silent — the menu simply loads on demand as before.
setTimeout(() => loadSkills(), 0);
let skillsAt = 0;
let skillsPromise = null;
const SKILLS_TTL_MS = 60_000;
// How stale the list may be before `/skill` rescans it. The scan crosses IPC and
// walks a couple of dozen folders, so it is not run on every keystroke — but a
// minute of "I just installed it and it is not there" is exactly the report this
// fixes. Warmer paths (`@`, sending) keep the longer TTL; the menu itself is the
// one place a person looks right after installing something.
const SKILLS_MENU_REFRESH_MS = 2_000;

async function loadSkills(options) {
  // A skill installed while the app is open should appear without a restart;
  // 60 s keeps the IPC scan off every keystroke. `force` skips that window for
  // the caller that has a reason to believe the disk changed.
  const force = options === true || Boolean(options?.force);
  if (!force && skillsCache && Date.now() - skillsAt < SKILLS_TTL_MS) return skillsCache;
  if (skillsPromise) return skillsPromise;
  skillsPromise = (async () => {
    try {
      skillsCache = await api.listSkills({ cwd: activeView()?.cwd || '' });
    } catch {
      skillsCache = [];
    }
    skillsAt = Date.now();
    return skillsCache;
  })().finally(() => {
    skillsPromise = null;
  });
  return skillsPromise;
}

/**
 * A skill matches on its name, its own description, and the line the user wrote
 * for it — the last one is what makes a word they remember (in any language)
 * find a skill whose name they do not.
 */
function matchSkill(skill, query) {
  const hay = `${skill.name} ${skill.description || ''} ${skillNote(skill.name)}`.toLowerCase();
  return query.split(/\s+/).filter(Boolean).every((part) => hay.includes(part));
}

loadSkills();

/* ------------------------- first-run guide ------------------------- */
/**
 * Four coach marks for a machine that has never run NTAPI.
 *
 * Not a manual: a brand-new install has no key, no model, and no reason to guess
 * that Settings is where a key goes. Each mark points at the real control, and
 * the first two advance when that control is actually clicked — so the reader is
 * looking at the thing while reading about it, and the Settings window really
 * opens underneath.
 *
 * Skip is always on screen and is remembered for good (`prefs.guideDone`), which
 * is what the "if I install it again" case needs: a fresh install has fresh
 * prefs and sees the guide once.
 */
const GUIDE_STEPS = [
  {
    target: () => el('settingsBtn'),
    advanceOnTarget: true,
    title: 'guideSettingsTitle',
    text: 'guideSettingsText',
  },
  {
    target: () => el('settingsTabProviders'),
    advanceOnTarget: true,
    title: 'guideProvidersTitle',
    text: 'guideProvidersText',
    // Reached by "Next" as well, so the window has to be open here too.
    ensure: () => {
      if (el('settingsOverlay')?.hidden !== false) openSettings();
      showSettingsSection('providers');
    },
  },
  {
    target: () => el('modelPicker'),
    title: 'guideModelTitle',
    text: 'guideModelText',
    ensure: () => closeSettings(),
  },
  {
    target: () => el('input'),
    title: 'guideSendTitle',
    text: 'guideSendText',
  },
];

let guideAt = 0;
let guideLive = false;
// Repositioning runs on a short clock while a step's window is still opening.
let guidePlaceTimer = null;

function guideTargetOf(step) {
  try {
    return step && typeof step.target === 'function' ? step.target() : null;
  } catch {
    return null;
  }
}

/**
 * Put the ring around the target and the card beside it.
 *
 * Both are `position: fixed` and placed from the target's client rect, so this
 * has to run again on resize and on scroll — the settings dialog scrolls its own
 * column, which is why the listener is captured.
 */
function placeGuide() {
  const step = GUIDE_STEPS[guideAt];
  const node = guideTargetOf(step);
  const ring = el('guideRing');
  const card = el('guideCard');
  if (!node || !ring || !card) return;

  const box = node.getBoundingClientRect();
  // A window that is still opening (or a control that is not laid out yet)
  // reports 0x0 at 0,0. Placing the ring there put the card in the top-left
  // corner of the window with nothing to point at, so nothing is drawn until the
  // target has a real box.
  if (!box.width || !box.height) {
    ring.style.visibility = 'hidden';
    return;
  }
  ring.style.visibility = '';
  const pad = 5;
  ring.style.left = `${Math.round(box.left - pad)}px`;
  ring.style.top = `${Math.round(box.top - pad)}px`;
  ring.style.width = `${Math.round(box.width + pad * 2)}px`;
  ring.style.height = `${Math.round(box.height + pad * 2)}px`;

  const width = card.offsetWidth || 288;
  const height = card.offsetHeight || 148;
  const gap = 14;
  // Below the target when there is room, above it otherwise, always inside the
  // window: a card half off-screen teaches nothing.
  let top = box.bottom + gap;
  if (top + height > window.innerHeight - 10) top = Math.max(10, box.top - height - gap);
  let left = box.left + box.width / 2 - width / 2;
  left = Math.max(10, Math.min(left, window.innerWidth - width - 10));
  card.style.left = `${Math.round(left)}px`;
  card.style.top = `${Math.round(top)}px`;
}

function paintGuideStep() {  const step = GUIDE_STEPS[guideAt];
  if (!step) return;
  if (typeof step.ensure === 'function') {
    try {
      step.ensure();
    } catch {
      // A step whose window failed to open still shows its words.
    }
  }
  el('guideCount').textContent = `${guideAt + 1} / ${GUIDE_STEPS.length}`;
  el('guideTitle').textContent = t(step.title);
  el('guideText').textContent = t(step.text);
  el('guideNext').textContent = t(guideAt === GUIDE_STEPS.length - 1 ? 'guideDone' : 'guideNext');
  el('guideLayer').hidden = false;
  // The first measurement is on the next frame; the retry covers the slower
  // case — step two opens the Settings window, which animates in and only then
  // has a tab to ring.
  requestAnimationFrame(placeGuide);
  placeGuideSoon();
  el('guideCard').focus({ preventScroll: true });
}

/**
 * Keep re-measuring for about a second after a step appears.
 *
 * Settings is opened asynchronously (`openSettings()` awaits the settings
 * payload), so the Providers tab has no box yet when the step paints. One
 * measurement was enough only for steps that were already on screen.
 */
function placeGuideSoon() {
  clearInterval(guidePlaceTimer);
  let tries = 0;
  guidePlaceTimer = setInterval(() => {
    tries += 1;
    if (!guideLive || tries > 20) {
      clearInterval(guidePlaceTimer);
      guidePlaceTimer = null;
      return;
    }
    placeGuide();
  }, 50);
}

function advanceGuide() {
  if (!guideLive) return;
  if (guideAt >= GUIDE_STEPS.length - 1) {
    endGuide();
    return;
  }
  guideAt += 1;
  paintGuideStep();
}

function endGuide() {
  if (!guideLive) return;
  guideLive = false;
  clearInterval(guidePlaceTimer);
  guidePlaceTimer = null;
  el('guideLayer').hidden = true;
  window.removeEventListener('resize', placeGuide);
  window.removeEventListener('scroll', placeGuide, true);
  document.removeEventListener('click', onGuideTargetClick, true);
  document.removeEventListener('keydown', onGuideKey, true);
  // One preference, written once: the guide is a first-run thing.
  api.setPrefs({ guideDone: true }).catch(() => {});
}

function onGuideTargetClick(event) {
  if (!guideLive) return;
  const step = GUIDE_STEPS[guideAt];
  if (!step || !step.advanceOnTarget) return;
  const node = guideTargetOf(step);
  if (!node || !(node === event.target || node.contains(event.target))) return;
  // The control's own handler has to run first — Settings really opening is the
  // whole point of that step — so the move waits for the next turn.
  setTimeout(advanceGuide, 150);
}

function onGuideKey(event) {
  if (event.key === 'Escape' && guideLive) {
    event.preventDefault();
    endGuide();
  }
}

function startGuide() {
  if (guideLive || !GUIDE_STEPS.length) return;
  guideAt = 0;
  guideLive = true;
  document.addEventListener('click', onGuideTargetClick, true);
  document.addEventListener('keydown', onGuideKey, true);
  window.addEventListener('resize', placeGuide);
  window.addEventListener('scroll', placeGuide, true);
  paintGuideStep();
}

/**
 * Offered once per install, after the window has settled.
 *
 * Waiting matters: the guide measures real buttons, and the first tab is still
 * being restored while `boot()` runs, so an early start would describe a window
 * that is about to change shape.
 */
function maybeShowGuide() {
  if (!appPrefs || appPrefs.guideDone) return;
  if (!termsAccepted()) return;
  setTimeout(() => {
    if (!document.hidden) startGuide();
  }, 1500);
}

el('guideNext').addEventListener('click', advanceGuide);
el('guideSkip').addEventListener('click', endGuide);

/*
 * Resizable reading column. The handle sits on the column's right edge only;
 * the column stays centred, so its new width is twice the pointer's distance
 * from the pane's centre. Clamped between READ_MIN and the full main pane.
 */
(function setupReadResize() {
  const READ_KEY = 'ntapi.readWidth';
  const READ_MIN = 480;
  const main = el('main');
  const wrap = main && main.querySelector('.transcript-wrap');
  const box = main && main.querySelector('.composer-box');
  if (!main || !wrap || !box) return;

  const handle = document.createElement('div');
  handle.className = 'read-resize';
  handle.title = 'ลากเพื่อปรับความกว้าง · ดับเบิลคลิกเพื่อคืนค่าเดิม';
  main.appendChild(handle);

  const apply = (px) => {
    if (px) main.style.setProperty('--read-width', `min(${Math.round(px)}px, 100%)`);
    else main.style.removeProperty('--read-width');
  };
  const place = () => {
    const m = main.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const w = wrap.getBoundingClientRect();
    if (!b.width || !m.width) { handle.hidden = true; return; }
    handle.hidden = false;
    // Keep the grab strip inside the pane when the column fills it.
    handle.style.left = `${Math.min(b.right - m.left, m.width - 24)}px`;
    handle.style.top = `${w.top - m.top}px`;
  };

  const saved = Number(localStorage.getItem(READ_KEY));
  if (saved > 0) apply(saved);

  let dragging = false;
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    handle.setPointerCapture(e.pointerId);
    handle.classList.add('dragging');
    document.documentElement.classList.add('read-resizing');
    e.preventDefault();
  });
  handle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const m = main.getBoundingClientRect();
    const centre = m.left + m.width / 2;
    let px = Math.max(READ_MIN, 2 * (e.clientX - centre));
    // Within a few pixels of the edge means "use all of it", so the column
    // keeps filling the pane when the window grows later.
    if (px >= m.width - 8) px = 100000;
    apply(px);
    place();
  });
  const end = (e) => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('dragging');
    document.documentElement.classList.remove('read-resizing');
    try { handle.releasePointerCapture(e.pointerId); } catch {}
    const v = main.style.getPropertyValue('--read-width').match(/min\((\d+)px/);
    if (v) localStorage.setItem(READ_KEY, v[1]);
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  handle.addEventListener('dblclick', () => {
    localStorage.removeItem(READ_KEY);
    apply(0);
    place();
  });

  new ResizeObserver(place).observe(main);
  new ResizeObserver(place).observe(box);
  window.addEventListener('resize', place);
  place();
})();


/*
 * The line where a compaction happened (2026-11-28). The messages above it stay
 * on screen to scroll back through; only the summary under "Show summary" went
 * to the model from here on. /clear is how the person drops the whole history.
 */
function renderCompactionMark(m) {
  const row = document.createElement('div');
  row.className = 'compact-mark';
  // Title: a divider with the name of the step in a pill, so it reads as a break
  // in the chat and not as one more message.
  const line = document.createElement('div');
  line.className = 'compact-mark-line';
  const label = document.createElement('span');
  label.className = 'compact-mark-label';
  label.textContent = t('compactMark');
  label.title = t('compactMarkHint');
  line.appendChild(label);
  row.appendChild(line);
  // The explanation gets its own block under the title, and the token count sits
  // on its own chip, so neither is squeezed into one muddy line.
  const hint = document.createElement('p');
  hint.className = 'compact-mark-hint';
  hint.textContent = t('compactMarkHint');
  row.appendChild(hint);
  if (m.tokensBefore) {
    const chip = document.createElement('span');
    chip.className = 'compact-mark-chip';
    chip.textContent = t('compactMarkTokens', { n: Number(m.tokensBefore).toLocaleString() });
    row.appendChild(chip);
  }
  if (m.summary) {
    const details = document.createElement('details');
    details.className = 'compact-mark-summary';
    const sum = document.createElement('summary');
    sum.textContent = t('compactMarkSummary');
    const body = document.createElement('div');
    body.className = 'body';
    MD.renderInto(body, m.summary, { copiedLabel: t('copied') });
    details.append(sum, body);
    row.appendChild(details);
  }
  transcript.appendChild(row);
  return row;
}

/*
 * "My messages": a small index at the top of the chat listing what the reader
 * typed, in order. A pick scrolls to that message and flashes it. The list is
 * rebuilt every time it opens, so it always matches what is on screen now.
 */
(function setupMessageIndex() {
  const btn = el('msgIndexBtn');
  const list = el('msgIndexList');
  if (!btn || !list) return;

  const labelOf = (wrap) => {
    const text = (wrap.querySelector('.bubble')?.textContent || '').replace(/\s+/g, ' ').trim();
    return text || t('msgIndexNoText');
  };

  const close = () => {
    list.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  };

  const jumpTo = (wrap) => {
    if (!wrap || !wrap.isConnected) return;
    wrap.scrollIntoView({ block: 'center', behavior: 'smooth' });
    wrap.classList.remove('msg-index-hit');
    void wrap.offsetWidth; // restart the flash if the same message is picked twice
    wrap.classList.add('msg-index-hit');
    wrap.addEventListener('animationend', () => wrap.classList.remove('msg-index-hit'), { once: true });
  };

  const oneLine = (text) => String(text || '').replace(/\s+/g, ' ').trim() || t('msgIndexNoText');

  const build = async () => {
    list.replaceChildren();
    // Older messages are not drawn yet, so they are listed from the stored chat and
    // drawn when picked. The rest are the bubbles on screen. Both keep chat order.
    const older = await undrawnUserEntries();
    const rows = [
      ...older.map((e) => ({
        index: e.index,
        text: oneLine(e.text),
        time: Number(e.ts) > 0 ? clockLabel(Number(e.ts)) : '',
      })),
      ...[...transcript.querySelectorAll('.msg.user')].map((wrap) => ({
        wrap,
        text: labelOf(wrap),
        time: wrap.querySelector('.msg-time')?.textContent || '',
      })),
    ];
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'msg-index-empty';
      empty.textContent = t('msgIndexEmpty');
      list.appendChild(empty);
      return;
    }
    rows.forEach((row, i) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'msg-index-item';
      item.title = row.text;
      const num = document.createElement('span');
      num.className = 'msg-index-num';
      num.textContent = String(i + 1);
      const body = document.createElement('span');
      body.className = 'msg-index-text';
      body.textContent = row.text;
      const time = document.createElement('span');
      time.className = 'msg-index-time';
      time.textContent = row.time;
      item.append(num, body, time);
      item.addEventListener('click', async () => {
        close();
        if (row.wrap) return jumpTo(row.wrap);
        // The chunk that holds the message is fetched and drawn first.
        await loadOlderUntil(row.index);
        jumpTo(transcript.querySelector(`.msg.user[data-msg-index="${row.index}"]`));
      });
      list.appendChild(item);
    });
  };

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!list.hidden) return close();
    list.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    build();
  });
  document.addEventListener('pointerdown', (e) => {
    if (!list.hidden && !e.target.closest?.('#msgIndex')) close();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !list.hidden) {
      close();
      btn.focus();
    }
  });
})();


/*
 * Footer of the status panel: which chat the figures above belong to and when it
 * last saved anything (2026-11-28). Each chat has its own line, so switching chats
 * and opening the panel shows a different name and time.
 */
function paintChatInfo(view = activeView()) {
  const box = el('chatInfo');
  if (!box) return;
  if (!view) {
    box.hidden = true;
    return;
  }
  let last = 0;
  for (const m of view.messages || []) {
    const ts = Number(m && m.ts);
    if (Number.isFinite(ts) && ts > last) last = ts;
  }
  const name = view.name || sessionTitle.value || sessionTitle.placeholder || t('untitled');
  const when = last
    ? new Date(last).toLocaleString(lang === 'th' ? 'th-TH' : undefined, {
        day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
      })
    : t('chatInfoNone');
  box.textContent = '';
  const rows = [[t('chatInfoName'), name, 'chat-info-name'], [t('chatInfoSaved'), when, 'mono']];
  for (const [label, value, cls] of rows) {
    const row = document.createElement('div');
    row.className = 'chat-info-row';
    const a = document.createElement('span');
    a.textContent = label;
    const b = document.createElement('span');
    b.className = cls;
    b.textContent = value;
    b.title = value;
    row.append(a, b);
    box.appendChild(row);
  }
  box.hidden = false;
}
