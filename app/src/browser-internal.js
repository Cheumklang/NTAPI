/**
 * NTAPI's own browser backend: one Electron BrowserWindow per page, driven by
 * the same CDP commands as the extension (through webContents.debugger) and
 * the same DOM collector as browser-snapshot.js. Result shapes match the
 * extension bridge so ntapi-bridge.js and the tool UI use one code path.
 *
 * It uses its own persistent session partition, separate from the user's
 * Chrome profile. Switch to "extension" in the browser dialog when a
 * logged-in Chrome tab is needed.
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_PARTITION = 'persist:ntapi-agent';
const MAX_SNAPSHOT_NODES = 1500;
const LOG_KEEP = 200;
const DOWNLOAD_START_MS = 20000;
const DOWNLOAD_WAIT_DEFAULT_MS = 5 * 60 * 1000;
const DOWNLOAD_WAIT_MAX_MS = 15 * 60 * 1000;
const TOOLBAR_HEIGHT = 46;
const TOOLBAR_CHANNEL = 'ntapi-browser-toolbar';
const TOOLBAR_STATE_CHANNEL = 'ntapi-browser-state';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function errorWith(code, message) {
  return Object.assign(new Error(message), { code });
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(errorWith('TIMEOUT', message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function uniqueDownloadPath(folder, name) {
  fs.mkdirSync(folder, { recursive: true });
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length) || 'download';
  let candidate = path.join(folder, name);
  for (let n = 1; fs.existsSync(candidate); n += 1) candidate = path.join(folder, `${base} (${n})${ext}`);
  return candidate;
}

function fileNameOf(value) {
  return path.basename(String(value || 'download')).replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_') || 'download';
}

function flattenFrames(tree, out = []) {
  if (!tree || !tree.frame) return out;
  out.push({ cdpFrameId: tree.frame.id || '', url: tree.frame.url || '' });
  for (const child of tree.childFrames || []) flattenFrames(child, out);
  return out;
}

function argText(arg) {
  if (!arg) return '';
  if (arg.value !== undefined) return typeof arg.value === 'string' ? arg.value : JSON.stringify(arg.value);
  return arg.description || arg.unserializableValue || arg.type || '';
}

const ALERT_SILENCER = `(() => {
  if (window.__ntapiAlertSilenced) return;
  window.__ntapiAlertSilenced = true;
  window.alert = function alert(message) {
    try { console.info('[NTAPI] alert (not shown): ' + String(message)); } catch (err) {}
  };
})();`;

// The built-in browser ships on machines without a good Thai default, where
// Thai text can fall back to a font with broken shaping/metrics. We bundle
// Noto Sans Thai with the app and embed it as a data URI so the browser uses
// the exact same faces everywhere. Monospace stays separate so code blocks
// keep their usual look.
function fontDataUri(fileName) {
  try {
    const buf = fs.readFileSync(path.join(__dirname, 'renderer', 'assets', fileName));
    return `data:font/ttf;base64,${buf.toString('base64')}`;
  } catch {
    return '';
  }
}

const THAI_FONT_REGULAR_URI = fontDataUri('NotoSansThai-Regular.ttf');
const THAI_FONT_BOLD_URI = fontDataUri('NotoSansThai-Bold.ttf');
const thaiFontSrc = (uri, family) => (uri ? `url("${uri}"), local("${family}")` : `local("${family}")`);

const BROWSER_THAI_FONT_CSS = `
  @font-face {
    font-family: "NTAPI Thai";
    src: ${thaiFontSrc(THAI_FONT_REGULAR_URI, 'Noto Sans Thai')};
    font-weight: 400;
  }
  @font-face {
    font-family: "NTAPI Thai";
    src: ${thaiFontSrc(THAI_FONT_BOLD_URI, 'Noto Sans Thai')};
    font-weight: 700;
  }
  /* Icon fonts draw their glyph from the element's text: Material Symbols and
     Google Symbols render the word "trending_up" as an arrow, Font Awesome and
     Bootstrap Icons map a class to a private-use code point in their own font.
     Forcing the Thai face on those elements turns every icon into a long
     overlapping word, so elements that use an icon font keep their own. */
  body, body *:not([class*="symbols"]):not([class*="material-icon"]):not([class*="fa-"]):not(.fa):not(.fas):not(.far):not(.fab):not(.fal):not(.fad):not([class*="bi-"]):not([class*="codicon"]):not([class*="octicon"]):not([class*="lucide"]):not([class*="iconfont"]) {
    font-family: "NTAPI Thai", "Noto Sans Thai", system-ui, -apple-system, "Segoe UI", sans-serif !important;
  }
  code, pre, kbd, samp, var, .mono, .file-name, .usage-row .mono, .tool-name, .model-section-count {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace !important;
  }
`;

const TOOLBAR_FONT_CSS = `
  html, body, input, button, textarea, select {
    font-family: "Noto Sans Thai", system-ui, -apple-system, "Segoe UI", sans-serif;
  }
`;

function overlaySource(thai) {
  const working = thai ? 'NTAPI กำลังทำงานในแท็บนี้' : 'NTAPI is working in this tab';
  const stop = thai ? 'หยุด' : 'Stop';
  return `(() => {
    const ID = '__ntapi_overlay';
    let host = document.getElementById(ID);
    if (!host) {
      host = document.createElement('div');
      host.id = ID;
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
      const root = host.attachShadow({ mode: 'closed' });
      root.innerHTML = '<style>' +
        '.f{position:fixed;inset:0;pointer-events:none;box-shadow:inset 0 0 0 2px rgba(150,128,255,.95),inset 0 0 28px rgba(150,128,255,.45);border-radius:2px}' +
        '.p{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);display:flex;align-items:center;gap:10px;padding:7px 8px 7px 14px;border-radius:999px;background:rgba(28,28,32,.92);color:#f2f2f5;font:500 13px/1.2 system-ui,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.35);pointer-events:auto}' +
        '.d{width:8px;height:8px;border-radius:50%;background:#a090ff;animation:k 1.2s ease-in-out infinite}' +
        '@keyframes k{50%{opacity:.35}}' +
        'button{all:unset;cursor:pointer;padding:5px 12px;border-radius:999px;background:#fff;color:#1d1d20;font-weight:600}' +
        'button:hover{background:#e9e6ff}' +
        '.c{position:fixed;left:0;top:0;width:24px;height:24px;pointer-events:none;opacity:0;transition:transform .45s cubic-bezier(.2,.7,.2,1),opacity .2s;filter:drop-shadow(0 2px 4px rgba(0,0,0,.4));will-change:transform}' +
        '.c svg{display:block}' +
        '.t{position:absolute;left:20px;top:20px;padding:2px 8px;border-radius:999px;background:#6c58f0;color:#fff;font:600 11px/1.5 system-ui,sans-serif;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.25)}' +
        '.r{position:fixed;left:0;top:0;width:36px;height:36px;margin:-18px 0 0 -18px;border-radius:50%;border:2.5px solid rgba(124,102,245,.95);background:rgba(124,102,245,.18);pointer-events:none;animation:rp .55s ease-out forwards}' +
        '@keyframes rp{from{transform:var(--at) scale(.25);opacity:1}to{transform:var(--at) scale(1.5);opacity:0}}' +
        '</style><div class="f"></div>' +
        '<div class="c"><svg width="24" height="24" viewBox="0 0 24 24"><path d="M3 2.5 L3 19 L7.6 14.8 L10.9 21.6 L14 20.2 L10.8 13.6 L17 13.4 Z" fill="#6c58f0" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg><span class="t">NTAPI</span></div>' +
        '<div class="p"><span class="d"></span><span>${working}</span><button type="button">${stop}</button></div>';
      root.querySelector('button').addEventListener('click', (e) => {
        e.stopPropagation();
        try { window.__ntapiStop && window.__ntapiStop('stop'); } catch {}
        host.remove();
      });
      // The agent's own pointer, drawn in the page exactly like the extension's:
      // it never moves the person's real mouse, it travels to where the agent is
      // about to act, and it pulses on a click.
      const c = root.querySelector('.c');
      const start = window.__ntapiPtr || { x: innerWidth / 2, y: innerHeight - 90 };
      c.style.transition = 'none';
      c.style.transform = 'translate(' + start.x + 'px,' + start.y + 'px)';
      void c.offsetWidth;
      c.style.transition = '';
      const ripple = (x, y) => {
        const r = document.createElement('div');
        r.className = 'r';
        r.style.setProperty('--at', 'translate(' + x + 'px,' + y + 'px)');
        r.style.transform = 'translate(' + x + 'px,' + y + 'px)';
        root.appendChild(r);
        setTimeout(() => r.remove(), 600);
      };
      const go = (x, y) => {
        // The arrow's tip sits 3px into its box; aim the tip, not the corner.
        c.style.transform = 'translate(' + (x - 3) + 'px,' + (y - 2.5) + 'px)';
        window.__ntapiPtr = { x, y };
      };
      host.__point = (x, y, kind, label, tx, ty) => {
        c.style.opacity = '1';
        c.querySelector('.t').textContent = label || 'NTAPI';
        go(x, y);
        if (kind === 'click' || kind === 'right') setTimeout(() => ripple(x, y), 430);
        if (kind === 'double') { setTimeout(() => ripple(x, y), 430); setTimeout(() => ripple(x, y), 600); }
        if (kind === 'drag' && Number.isFinite(tx)) { setTimeout(() => go(tx, ty), 480); setTimeout(() => ripple(tx, ty), 950); }
      };
      host.__root = root;
      (document.documentElement || document.body).appendChild(host);
    }
    host.style.display = '';
    clearTimeout(host.__timer);
    host.__timer = setTimeout(() => host.remove(), 6000);
    return true;
  })()`;
}

function toolbarHtml(thai, theme) {
  const T = {
    back: thai ? 'ย้อนกลับ' : 'Back',
    forward: thai ? 'ไปข้างหน้า' : 'Forward',
    reload: thai ? 'โหลดใหม่' : 'Reload',
    stop: thai ? 'หยุดโหลด' : 'Stop loading',
    address: thai ? 'ค้นหาหรือพิมพ์ที่อยู่เว็บ' : 'Search or type a web address',
    go: thai ? 'ไป' : 'Go',
  };
  const light = theme === 'light';
  const bg = light ? '#f2f2f5' : '#1b1b20';
  const field = light ? '#ffffff' : '#282830';
  const text = light ? '#1c1c20' : '#f2f2f5';
  const muted = light ? '#6b6b77' : '#9c9caa';
  const line = light ? '#d8d8df' : '#3b3b46';
  const hover = light ? '#e4e4ea' : '#33333d';
  const accent = light ? '#6f5ae8' : '#967fff';
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; height: ${TOOLBAR_HEIGHT}px; overflow: hidden; background: ${bg}; color: ${text}; font: 13px/1.2 "Noto Sans Thai", system-ui, -apple-system, "Segoe UI", sans-serif; }
  form { display: flex; align-items: center; gap: 6px; height: ${TOOLBAR_HEIGHT}px; padding: 0 8px; border-bottom: 1px solid ${line}; }
  button { appearance: none; border: 0; background: transparent; color: ${text}; width: 30px; height: 30px; padding: 0; border-radius: 9px; cursor: pointer; font: 17px/1 "Noto Sans Thai", system-ui, sans-serif; display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; }
  button:hover:not(:disabled) { background: ${hover}; }
  button:disabled { opacity: .32; cursor: default; }
  #addr { flex: 1 1 auto; min-width: 80px; height: 30px; padding: 0 12px; border-radius: 10px; border: 1px solid ${line}; background: ${field}; color: ${text}; font: 13px/1.2 "Noto Sans Thai", system-ui, sans-serif; outline: none; }
  #addr:focus { border-color: ${accent}; box-shadow: 0 0 0 2px color-mix(in srgb, ${accent} 30%, transparent); }
  #addr.bad { border-color: #e05264; }
  #addr::placeholder { color: ${muted}; }
  #go { width: auto; padding: 0 12px; border-radius: 9px; background: ${accent}; color: #fff; font-size: 12.5px; font-weight: 600; }
  #go:hover { filter: brightness(1.08); }
  #reload.spin { animation: spin 1s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style></head>
<body>
  <form id="form" autocomplete="off">
    <button id="back" type="button" title="${T.back}" aria-label="${T.back}">←</button>
    <button id="forward" type="button" title="${T.forward}" aria-label="${T.forward}">→</button>
    <button id="reload" type="button" title="${T.reload}" aria-label="${T.reload}">↻</button>
    <input id="addr" type="text" spellcheck="false" placeholder="${T.address}" aria-label="${T.address}">
    <button id="go" type="submit">${T.go}</button>
  </form>
  <script>
    (() => {
      const T = ${JSON.stringify(T)};
      const api = window.ntapiChrome;
      const addr = document.getElementById('addr');
      const back = document.getElementById('back');
      const forward = document.getElementById('forward');
      const reload = document.getElementById('reload');
      const form = document.getElementById('form');
      let currentUrl = '';
      function apply(s) {
        if (!s || typeof s !== 'object') return;
        if (typeof s.url === 'string') {
          currentUrl = s.url;
          if (document.activeElement !== addr) addr.value = s.url === 'about:blank' ? '' : s.url;
        }
        back.disabled = s.canGoBack === false;
        forward.disabled = s.canGoForward === false;
        reload.textContent = s.loading ? '×' : '↻';
        reload.title = s.loading ? T.stop : T.reload;
        reload.setAttribute('aria-label', reload.title);
        reload.classList.toggle('spin', Boolean(s.loading) && s.loading !== 'stop');
        if (s.error) { addr.classList.add('bad'); addr.title = String(s.error); }
        else { addr.classList.remove('bad'); addr.removeAttribute('title'); }
        if (s.focusAddress) { addr.focus(); addr.select(); }
      }
      const send = (msg) => { try { if (api && api.action) api.action(msg); } catch {} };
      if (api && typeof api.onState === 'function') api.onState(apply);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const value = addr.value.trim();
        if (!value) return;
        send({ type: 'go', url: value });
        addr.blur();
      });
      back.addEventListener('click', () => send({ type: 'back' }));
      forward.addEventListener('click', () => send({ type: 'forward' }));
      reload.addEventListener('click', () => send({ type: 'reload' }));
      addr.addEventListener('focus', () => addr.select());
      addr.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        addr.value = currentUrl === 'about:blank' ? '' : currentUrl;
        addr.blur();
        send({ type: 'focusPage' });
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'F6' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l')) {
          e.preventDefault();
          addr.focus();
          addr.select();
        }
      });
    })();
  </script>
</body></html>`;
}

function collectorSource() {
  return `(() => {
    const MAX = ${MAX_SNAPSHOT_NODES};
    const vw = typeof innerWidth === 'number' ? innerWidth : 1024;
    const vh = typeof innerHeight === 'number' ? innerHeight : 768;
    const BASE = 'a,button,input,select,textarea,summary,label,option,h1,h2,h3,h4,h5,h6,[role=button],[role=link],[role=tab],[role=checkbox],[role=radio],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=switch],[role=combobox],[role=textbox],[role=searchbox],[role=heading],[role=option],[role=slider],[role=spinbutton],[contenteditable="true"],[onclick],[tabindex]:not([tabindex="-1"])';
    const clear = (root) => {
      try { root.querySelectorAll('[data-ntapi-ref]').forEach((el) => el.removeAttribute('data-ntapi-ref')); } catch {}
      try { root.querySelectorAll('*').forEach((el) => { if (el.shadowRoot) clear(el.shadowRoot); }); } catch {}
    };
    clear(document);
    const visible = (el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return null;
      if (el.hidden) return null;
      let style;
      try { style = getComputedStyle(el); } catch { return rect; }
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return null;
      return rect;
    };
    const clickable = (el, rect) => {
      const tag = (el.tagName || '').toLowerCase();
      if (!tag || tag === 'html' || tag === 'body' || tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') return false;
      let style;
      try { style = getComputedStyle(el); } catch { return false; }
      if (style.cursor !== 'pointer') return false;
      if (rect.width < 4 || rect.height < 4) return false;
      if (rect.width * rect.height > Math.max(vw * vh * 0.35, 150000)) return false;
      const hint = el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('alt') || (el.innerText || '').trim().slice(0, 80);
      return Boolean(hint);
    };
    const out = [];
    let n = 0;
    const record = (el, rect, depth) => {
      const ref = 'e' + (++n);
      el.setAttribute('data-ntapi-ref', ref);
      let labelText = '';
      try { if (el.labels && el.labels.length) labelText = el.labels[0].innerText || ''; } catch {}
      if (!labelText) {
        const by = el.getAttribute('aria-labelledby');
        if (by) {
          const root = el.getRootNode ? el.getRootNode() : document;
          const target = root && root.getElementById ? root.getElementById(by) : null;
          if (target) labelText = target.innerText || '';
        }
      }
      let text = '';
      try { text = (el.innerText || el.textContent || '').slice(0, 300); } catch {}
      out.push({
        ref, tag: (el.tagName || '').toLowerCase(), type: el.getAttribute('type') || '',
        roleAttr: el.getAttribute('role') || '', ariaLabel: el.getAttribute('aria-label') || '',
        title: el.getAttribute('title') || '', alt: el.getAttribute('alt') || '',
        labelText, placeholder: el.getAttribute('placeholder') || '', text,
        value: 'value' in el ? String(el.value == null ? '' : el.value) : '',
        disabled: el.disabled === true, href: el.getAttribute('href') || '',
        contentEditable: el.isContentEditable === true, depth,
        inViewport: rect.bottom > 0 && rect.right > 0 && rect.top < vh && rect.left < vw,
      });
    };
    const visit = (el, depth) => {
      if (out.length >= MAX || !el) return;
      const tag = (el.tagName || '').toLowerCase();
      if (tag === 'html' || tag === 'head' || tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') return;
      let rect = null;
      let hit = false;
      try { hit = el.matches(BASE); } catch {}
      if (hit) rect = visible(el);
      else {
        const r = el.getBoundingClientRect();
        if ((r.width > 0 || r.height > 0) && clickable(el, r)) { rect = r; hit = true; }
      }
      let nextDepth = depth;
      if (hit && rect) { record(el, rect, depth); nextDepth = depth + 1; }
      if (out.length >= MAX) return;
      if (el.shadowRoot) {
        for (const child of el.shadowRoot.children) { visit(child, nextDepth); if (out.length >= MAX) return; }
      }
      for (const child of el.children) { visit(child, nextDepth); if (out.length >= MAX) return; }
    };
    if (document.documentElement) {
      for (const child of document.documentElement.children) { visit(child, 0); if (out.length >= MAX) break; }
    }
    return out;
  })()`;
}

const NAMED_KEYS = {
  enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  return: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', vk: 9 },
  escape: { key: 'Escape', code: 'Escape', vk: 27 },
  esc: { key: 'Escape', code: 'Escape', vk: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  delete: { key: 'Delete', code: 'Delete', vk: 46 },
  del: { key: 'Delete', code: 'Delete', vk: 46 },
  insert: { key: 'Insert', code: 'Insert', vk: 45 },
  space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  up: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  down: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  left: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  right: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  home: { key: 'Home', code: 'Home', vk: 36 },
  end: { key: 'End', code: 'End', vk: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', vk: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', vk: 34 },
};
for (let i = 1; i <= 12; i += 1) NAMED_KEYS[`f${i}`] = { key: `F${i}`, code: `F${i}`, vk: 111 + i };

const MODIFIER_BITS = { alt: 1, option: 1, control: 2, ctrl: 2, meta: 4, cmd: 4, command: 4, super: 4, shift: 8 };

function parseKey(name) {
  const parts = String(name || 'Enter').split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) parts.push('Enter');
  let modifiers = 0;
  for (const mod of parts.slice(0, -1)) {
    const bit = MODIFIER_BITS[mod.toLowerCase()];
    if (!bit) throw errorWith('BAD_ARGS', `Unknown modifier: ${mod}`);
    modifiers |= bit;
  }
  const last = parts[parts.length - 1];
  const named = NAMED_KEYS[last.toLowerCase()];
  let spec;
  if (named) spec = { ...named };
  else if ([...last].length === 1) {
    const ch = last;
    const upper = ch.toUpperCase();
    const isLetter = /[a-z]/i.test(ch);
    const isDigit = /[0-9]/.test(ch);
    const isThai = /[\u0E00-\u0E7F]/.test(ch);
    spec = {
      key: modifiers & 8 && isLetter ? upper : ch,
      code: isLetter ? `Key${upper}` : isDigit ? `Digit${ch}` : '',
      vk: isLetter || isDigit ? upper.charCodeAt(0) : (isThai ? ch.charCodeAt(0) : 0),
      text: ch,
    };
  } else {
    throw errorWith('BAD_ARGS', `Unsupported key: ${name}. Use names like Enter, Tab, Escape, PageDown, F5, a letter, or combos like Control+a.`);
  }
  if (modifiers & 7) delete spec.text;
  if (spec.text && modifiers & 8) spec.text = spec.key.length === 1 ? spec.key : spec.text;
  return { ...spec, modifiers };
}

function frameSelector(selector, frameId) {
  if (!frameId || typeof selector !== 'string') return selector;
  const m = selector.match(/^\[data-ntapi-ref="([^"]+)"\]$/);
  if (!m || !m[1].includes(':')) return selector;
  return `[data-ntapi-ref="${m[1].slice(m[1].indexOf(':') + 1)}"]`;
}

function createInternalBrowser(options = {}) {
  const {
    BrowserWindow, WebContentsView, ipcMain, session, partition = DEFAULT_PARTITION,
    downloadDir = path.join(os.tmpdir(), 'ntapi-internal-downloads'),
    thai = () => false, theme = () => 'dark', log = () => {},
    onEvent: optionOnEvent = () => {}, onStatus: optionOnStatus = () => {},
  } = options;
  if (typeof BrowserWindow !== 'function') throw new Error('BrowserWindow is required');
  if (typeof WebContentsView !== 'function') throw new Error('WebContentsView is required');
  if (!ipcMain || typeof ipcMain.on !== 'function') throw new Error('ipcMain is required');
  const preloadPath = path.join(__dirname, 'browser-chrome-preload.js');
  // Resolve the partition lazily: main.js loads this module before app.whenReady().
  let ses = null;
  function getSession() {
    if (ses) return ses;
    if (!session) throw new Error('session is required');
    ses = typeof session.fromPartition === 'function' ? session.fromPartition(partition) : session;
    if (!ses) throw new Error('session is required');
    if (typeof ses.on === 'function') {
      try { ses.on('will-download', handleWillDownload); } catch {}
    }
    return ses;
  }

  const tabs = new Map();
  const wcToTab = new Map();
  const toolbarWcToTab = new Map();
  let sequence = 0;
  let activeTabId = null;
  const attachedTabs = new Set();
  const fileChoosers = new Map();
  const pendingChoosers = new Map();
  const chooserInterceptDepth = new Map();
  const dialogWaiters = new Map();
  const openDialogs = new Map();
  const inflight = new Map();
  const consoleLog = new Map();
  const networkLog = new Map();
  const downloadWaiters = new Map();
  const statusListeners = new Set();
  const eventListeners = new Set();

  function status() { return { ready: true, tabs: tabs.size, activeTabId }; }
  function onStatus(fn) { statusListeners.add(fn); return () => statusListeners.delete(fn); }
  function onEvent(fn) { eventListeners.add(fn); return () => eventListeners.delete(fn); }
  function emitStatus() {
    const s = status();
    try { optionOnStatus(s); } catch {}
    for (const fn of statusListeners) { try { fn(s); } catch {} }
  }
  function emitEvent(event) {
    try { optionOnEvent(event); } catch {}
    for (const fn of eventListeners) { try { fn(event); } catch {} }
  }

  function toolbarTheme() {
    try { return String(theme() || 'dark') === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
  }

  function layoutPageView(tab) {
    const view = tab && tab.view;
    if (!view || typeof view.setBounds !== 'function') return;
    let width = 1180;
    let height = 820;
    try {
      if (typeof tab.win.getContentSize === 'function') {
        const size = tab.win.getContentSize();
        if (Array.isArray(size) && size[0] > 0 && size[1] > 0) { width = size[0]; height = size[1]; }
      } else if (typeof tab.win.getBounds === 'function') {
        const b = tab.win.getBounds();
        if (b && b.width > 0 && b.height > 0) { width = b.width; height = b.height; }
      }
    } catch {}
    try { view.setBounds({ x: 0, y: TOOLBAR_HEIGHT, width, height: Math.max(0, height - TOOLBAR_HEIGHT) }); } catch {}
  }

  function focusAddressBar(tab) {
    if (!tab || tab.closed) return;
    // If the toolbar is still loading, updateToolbar stores the request and
    // delivers it in the did-finish-load handler instead of dropping it.
    tab.focusAddress = true;
    try { if (tab.toolbarWc && typeof tab.toolbarWc.focus === 'function') tab.toolbarWc.focus(); } catch {}
    updateToolbar(tab);
  }

  function focusPage(tab) {
    if (!tab || tab.closed) return;
    try { if (tab.win && typeof tab.win.focus === 'function') tab.win.focus(); } catch {}
    try { if (tab.wc && typeof tab.wc.focus === 'function') tab.wc.focus(); } catch {}
  }

  function updateToolbar(tab, extra = {}) {
    if (!tab || tab.closed || !tab.toolbarWc) return;
    let title = '';
    try { title = tab.wc.getTitle ? tab.wc.getTitle() : tab.title || ''; } catch { title = tab.title || ''; }
    const state = {
      url: currentUrl(tab) || tab.url || '',
      title: title || tab.title || '',
      loading: Boolean(tab.loading),
      canGoBack: false,
      canGoForward: false,
    };
    try {
      const nav = tab.wc.navigationHistory;
      if (nav) {
        state.canGoBack = typeof nav.canGoBack === 'function' ? Boolean(nav.canGoBack()) : false;
        state.canGoForward = typeof nav.canGoForward === 'function' ? Boolean(nav.canGoForward()) : false;
      }
    } catch {}
    if (extra && extra.error) state.error = String(extra.error);
    tab.toolbarState = state;
    if (!tab.toolbarReady) return;
    const outgoing = { ...state };
    if (tab.focusAddress) { outgoing.focusAddress = true; tab.focusAddress = false; }
    try {
      if (tab.toolbarWc.isDestroyed && tab.toolbarWc.isDestroyed()) return;
      if (typeof tab.toolbarWc.send === 'function') tab.toolbarWc.send(TOOLBAR_STATE_CHANNEL, outgoing);
    } catch {}
  }

  function addressBarTarget(raw) {
    const text = String(raw || '').trim();
    if (!text) return 'about:blank';
    if (/^(https?|file|about):/i.test(text)) return text;
    if (/^localhost(:\d+)?(\/|$)/i.test(text) || /^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:\/|$)/.test(text)) return `http://${text}`;
    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(text);
    const looksLikeHost = !hasScheme && !/\s/.test(text) && /^[^/]+\.[^/]+/.test(text);
    if (looksLikeHost) return `https://${text}`;
    return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
  }

  function onToolbarAction(event, msg) {
    const sender = event && event.sender;
    const tab = sender ? toolbarWcToTab.get(sender) : null;
    if (!tab || tab.closed || !msg || typeof msg !== 'object') return;
    const type = String(msg.type || '');
    if (type === 'go') {
      const target = addressBarTarget(msg.url);
      if (!target) return;
      loadInTab(tab, target)
        .then(() => { tab.addressError = null; updateToolbar(tab); focusPage(tab); })
        .catch((err) => updateToolbar(tab, { error: (err && err.message) || 'Could not open that address.' }));
      return;
    }
    if (type === 'back' || type === 'forward') {
      history({ tab: tab.id, action: type }).catch(() => {});
      return;
    }
    if (type === 'reload') {
      if (tab.loading && typeof tab.wc.stop === 'function') {
        try { tab.wc.stop(); } catch {}
        tab.loading = false;
        for (const finish of [...tab.loadWaiters]) finish();
        tab.loadWaiters.clear();
        updateToolbar(tab);
      } else {
        reloadTab({ tab: tab.id }).catch(() => {});
      }
      return;
    }
    if (type === 'focusPage') focusPage(tab);
  }
  ipcMain.on(TOOLBAR_CHANNEL, onToolbarAction);

  function tabSummary(tab) {
    let title = '';
    try { title = tab.wc.getTitle ? tab.wc.getTitle() : ''; } catch {}
    if (!title) title = tab.title || '';
    let url = '';
    try { url = tab.wc.getURL ? tab.wc.getURL() : ''; } catch {}
    if (!url) url = tab.url || '';
    return { tabId: tab.id, url, title };
  }

  function currentUrl(tab) {
    try { const url = tab.wc.getURL ? tab.wc.getURL() : ''; if (url) return url; } catch {}
    return tab.url || '';
  }

  function resolveTab(id) {
    if (Number.isInteger(id)) {
      const found = tabs.get(id);
      if (!found) throw errorWith('NO_TAB', `No NTAPI browser tab with id ${id}. browser_tabs lists the open tabs.`);
      return found;
    }
    if (activeTabId && tabs.has(activeTabId)) return tabs.get(activeTabId);
    const last = [...tabs.values()].pop();
    if (!last) throw errorWith('NO_TAB', 'No tab is open in the NTAPI browser.');
    return last;
  }

  function pushLog(map, tabId, entry) {
    const list = map.get(tabId) || [];
    list.push(entry);
    if (list.length > LOG_KEEP) list.splice(0, list.length - LOG_KEEP);
    map.set(tabId, list);
  }

  function noteDialogOpened(tabId, info) {
    for (const wake of dialogWaiters.get(tabId) || []) wake(info);
  }

  async function untilDialog(tab, work) {
    let wake = null;
    const opened = new Promise((resolve) => { wake = resolve; });
    const waiters = dialogWaiters.get(tab.id) || new Set();
    waiters.add(wake);
    dialogWaiters.set(tab.id, waiters);
    const settled = Promise.resolve().then(work);
    settled.catch(() => {});
    try {
      const winner = await Promise.race([settled.then((value) => ({ value })), opened.then((dialog) => ({ dialog }))]);
      return Object.assign(winner, { settled });
    } finally {
      waiters.delete(wake);
      if (!waiters.size) dialogWaiters.delete(tab.id);
    }
  }

  function onCdpEvent(tab, method, params = {}) {
    if (method === 'Page.fileChooserOpened') {
      const waiting = fileChoosers.get(tab.id) || [];
      if (waiting.length) { fileChoosers.set(tab.id, waiting.slice(1)); waiting[0](params); }
      else pendingChoosers.set(tab.id, params);
      return;
    }
    if (method === 'Page.javascriptDialogOpening') {
      const info = { type: params.type || 'alert', message: params.message || '', defaultPrompt: params.defaultPrompt || '' };
      if (info.type === 'beforeunload') { cdp(tab, 'Page.handleJavaScriptDialog', { accept: false }).catch(() => {}); return; }
      openDialogs.set(tab.id, info);
      tab.dialog = info;
      noteDialogOpened(tab.id, info);
      return;
    }
    if (method === 'Page.javascriptDialogClosed') { openDialogs.delete(tab.id); tab.dialog = null; return; }
    if (method === 'Page.frameNavigated') {
      const frame = params.frame;
      if (frame && !frame.parentId) {
        pendingChoosers.delete(tab.id);
        emitEvent({ event: 'navigate', tabId: tab.id, url: frame.url || '' });
      }
      return;
    }
    if (method === 'Network.requestWillBeSent') {
      inflight.set(tab.id, (inflight.get(tab.id) || 0) + 1);
      const req = params.request;
      if (req) pushLog(networkLog, tab.id, { id: params.requestId, method: req.method, url: String(req.url || '').slice(0, 500), type: params.type || '', status: null, failed: false });
      return;
    }
    if (method === 'Network.responseReceived') {
      const row = (networkLog.get(tab.id) || []).find((r) => r.id === params.requestId);
      if (row && params.response) { row.status = params.response.status; row.mimeType = params.response.mimeType || ''; }
      return;
    }
    if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      inflight.set(tab.id, Math.max(0, (inflight.get(tab.id) || 0) - 1));
      if (method === 'Network.loadingFailed') {
        const row = (networkLog.get(tab.id) || []).find((r) => r.id === params.requestId);
        if (row) { row.failed = true; row.error = params.errorText || 'failed'; }
      }
      return;
    }
    if (method === 'Runtime.consoleAPICalled') {
      const level = params.type === 'error' || params.type === 'assert' ? 'error' : params.type === 'warning' ? 'warning' : params.type || 'log';
      const text = (params.args || []).map(argText).join(' ').slice(0, 2000);
      if (!text.startsWith('LOG __ntapi')) pushLog(consoleLog, tab.id, { level, text, ts: Date.now() });
      return;
    }
    if (method === 'Runtime.exceptionThrown') {
      const d = params.exceptionDetails || {};
      const text = ((d.exception && d.exception.description) || d.text || 'Uncaught exception').slice(0, 2000);
      pushLog(consoleLog, tab.id, { level: 'error', text, ts: Date.now(), source: d.url || '' });
      return;
    }
    if (method === 'Log.entryAdded') {
      const e = params.entry || {};
      pushLog(consoleLog, tab.id, { level: e.level === 'error' ? 'error' : e.level || 'log', text: String(e.text || '').slice(0, 2000) + (e.url ? ` (${e.url})` : ''), ts: Date.now(), source: e.source || '' });
      return;
    }
    if (method === 'Runtime.bindingCalled' && params.name === '__ntapiStop') emitEvent({ event: 'userStop', tabId: tab.id });
  }

  async function attach(tab) {
    if (attachedTabs.has(tab.id)) return;
    const dbg = tab.wc && tab.wc.debugger;
    if (!dbg) throw errorWith('DEBUGGER_UNAVAILABLE', 'The internal browser could not attach its debugger.');
    try {
      if (!dbg.isAttached || !dbg.isAttached()) dbg.attach('1.3');
      attachedTabs.add(tab.id);
      dbg.on('message', (_event, method, params) => onCdpEvent(tab, method, params));
      await dbg.sendCommand('Page.enable');
      try { await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: ALERT_SILENCER, runImmediately: true }); } catch {}
      await dbg.sendCommand('Runtime.enable');
      try { await dbg.sendCommand('Runtime.addBinding', { name: '__ntapiStop' }); } catch {}
      try { await dbg.sendCommand('Log.enable'); } catch {}
      try { await dbg.sendCommand('Network.enable'); } catch {}
    } catch (err) {
      attachedTabs.delete(tab.id);
      throw errorWith('DEBUGGER_BUSY', `NTAPI browser debugger could not attach: ${(err && err.message) || err}`);
    }
  }

  async function cdp(tab, method, params) {
    await attach(tab);
    const result = await tab.wc.debugger.sendCommand(method, params || {});
    return result || {};
  }

  async function ensureFrameContexts(tab) {
    await cdp(tab, 'Page.enable');
    const tree = await cdp(tab, 'Page.getFrameTree');
    const all = flattenFrames(tree && tree.frameTree ? tree.frameTree : tree);
    const rootId = all.length ? all[0].cdpFrameId : '';
    const contexts = [];
    for (const frame of all) {
      let contextId = null;
      try {
        const world = await cdp(tab, 'Page.createIsolatedWorld', { frameId: frame.cdpFrameId, worldName: 'ntapi-snapshot' });
        contextId = world.executionContextId;
      } catch {}
      contexts.push({ cdpFrameId: frame.cdpFrameId, frameId: frame.cdpFrameId === rootId ? '' : frame.cdpFrameId, url: frame.url, contextId });
    }
    return contexts;
  }

  async function frameContextId(tab, frameId) {
    if (!frameId) return null;
    try {
      const contexts = await ensureFrameContexts(tab);
      const found = contexts.find((c) => c.cdpFrameId === frameId || c.frameId === frameId);
      return found ? found.contextId : null;
    } catch { return null; }
  }

  async function evalInFrame(tab, frameId, expression, extra) {
    const params = Object.assign({ expression, returnByValue: true }, extra || {});
    const contextId = await frameContextId(tab, frameId);
    if (contextId !== null && contextId !== undefined) params.contextId = contextId;
    return cdp(tab, 'Runtime.evaluate', params);
  }

  function waitForLoad(tab, timeoutMs = 20000) {
    if (!tab.loading) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => { if (done) return; done = true; tab.loadWaiters.delete(finish); clearTimeout(timer); resolve(); };
      const timer = setTimeout(finish, timeoutMs);
      tab.loadWaiters.add(finish);
    });
  }

  async function awaitNavigation(tab, beforeUrl, timeoutMs = 12000) {
    const started = Date.now();
    let sawLoading = Boolean(tab.loading);
    await sleep(80);
    while (Date.now() - started < timeoutMs) {
      if (tab.loading) sawLoading = true;
      if (sawLoading && !tab.loading) return true;
      const url = currentUrl(tab);
      if (!sawLoading && beforeUrl && url && url !== beforeUrl && Date.now() - started > 250) return true;
      if (!sawLoading && Date.now() - started > 1500 && url === beforeUrl) return false;
      await sleep(80);
    }
    return sawLoading;
  }

  async function loadInTab(tab, url) {
    tab.loading = true;
    tab.lastLoadError = null;
    updateToolbar(tab);
    try {
      const loading = tab.wc.loadURL(url);
      await withTimeout(Promise.resolve(loading), 25000, `The page took too long to open: ${url}`);
    } catch (err) {
      tab.loading = false;
      const message = (err && err.message) || String(err);
      updateToolbar(tab, { error: message });
      throw errorWith('NAVIGATION_FAILED', `Could not open ${url}: ${message}`);
    }
    tab.loading = false;
    tab.url = currentUrl(tab);
    try { tab.title = tab.wc.getTitle ? tab.wc.getTitle() : tab.title; } catch {}
    updateToolbar(tab);
    for (const finish of [...tab.loadWaiters]) finish();
    tab.loadWaiters.clear();
  }

  async function pageHidden(tab) {
    try {
      const res = await cdp(tab, 'Runtime.evaluate', { expression: 'document.visibilityState', returnByValue: true });
      return Boolean(res.result && res.result.value === 'hidden');
    } catch { return false; }
  }

  async function showWorking(tab) {
    try { await evalInFrame(tab, '', overlaySource(Boolean(thai && thai()))); } catch {}
  }

  const POINTER_LABELS = {
    en: { click: 'Click', double: 'Double-click', right: 'Right-click', hover: 'Hover', type: 'Type', drag: 'Drag' },
    th: { click: 'คลิก', double: 'ดับเบิลคลิก', right: 'คลิกขวา', hover: 'ชี้', type: 'พิมพ์', drag: 'ลาก' },
  };

  /**
   * Shows where the agent is about to act, with a pointer drawn in the page —
   * the person's real mouse is never moved. Same overlay and labels as the
   * Chrome extension; when the tab is on screen the action waits for the arrow
   * to arrive so the move can be followed by eye, while a hidden tab skips the
   * wait because nobody is watching.
   */
  async function showPointer(tab, frameId, x, y, kind, to) {
    // Frame coordinates are not page coordinates; a pointer in the wrong place
    // is worse than none.
    if (frameId || !Number.isFinite(x) || !Number.isFinite(y)) return;
    try {
      await showWorking(tab);
      const label = (thai && thai() ? POINTER_LABELS.th : POINTER_LABELS.en)[kind] || 'NTAPI';
      const tx = to && Number.isFinite(to.x) ? to.x : 'undefined';
      const ty = to && Number.isFinite(to.y) ? to.y : 'undefined';
      await cdp(tab, 'Runtime.evaluate', {
        expression: `(() => { const h = document.getElementById('__ntapi_overlay'); if (h && h.__point) h.__point(${x}, ${y}, ${JSON.stringify(kind)}, ${JSON.stringify(label)}, ${tx}, ${ty}); })()`,
        returnByValue: true,
      });
      if (!(await pageHidden(tab))) await sleep(kind === 'drag' ? 950 : 460);
    } catch {}
  }

  async function beginActionProbe(tab, frameId = '') {
    try {
      const res = await evalInFrame(tab, frameId, `(() => { try {
        const old = window.__ntapiActionProbe;
        if (old && old.observer) { try { old.observer.disconnect(); } catch {} }
        const state = { mutations: 0, last: 0 };
        const observer = new MutationObserver((records) => { if (records && records.length) { state.mutations += records.length; state.last = Date.now(); } });
        observer.observe(document.documentElement || document, { childList: true, subtree: true, attributes: true, characterData: true });
        window.__ntapiActionProbe = { observer, state }; return true;
      } catch { return false; } })()`);
      return Boolean(res.result && res.result.value);
    } catch { return false; }
  }

  async function readActionProbe(tab, frameId = '') {
    try {
      const res = await evalInFrame(tab, frameId, `(() => { const p = window.__ntapiActionProbe; if (!p || !p.state) return null; return { mutations: p.state.mutations, last: p.state.last }; })()`);
      const value = res.result ? res.result.value : null;
      return value && typeof value === 'object' && Number.isFinite(value.mutations) ? value : null;
    } catch { return null; }
  }

  async function stopActionProbe(tab, frameId = '') {
    try {
      await evalInFrame(tab, frameId, `(() => { const p = window.__ntapiActionProbe; if (p && p.observer) { try { p.observer.disconnect(); } catch {} } try { delete window.__ntapiActionProbe; } catch {} return true; })()`);
    } catch {}
  }

  async function settleAfterAction(tab, beforeUrl, mayNavigate = true, frameId = '') {
    const started = Date.now();
    let navigated = false;
    try {
      do {
        await sleep(120);
        if (!tabs.has(tab.id)) break;
        if (tab.loading || (beforeUrl && currentUrl(tab) && currentUrl(tab) !== beforeUrl)) break;
      } while (Date.now() - started < (mayNavigate ? 1200 : 250));
      if (tab.loading) { await waitForLoad(tab, 10000); navigated = true; }
    } catch {
      return { changed: false, urlChanged: false, mutations: 0, navigation: false, networkIdle: true, waitedMs: Date.now() - started };
    }
    const baseUntil = Date.now() + 400;
    const hardUntil = Date.now() + 1800;
    let mutations = 0;
    let networkIdle = (inflight.get(tab.id) || 0) === 0;
    while (Date.now() < hardUntil) {
      if (!tabs.has(tab.id)) break;
      if (tab.loading) { await waitForLoad(tab, 10000); navigated = true; }
      const probe = await readActionProbe(tab, frameId);
      const now = Date.now();
      networkIdle = (inflight.get(tab.id) || 0) === 0;
      if (probe) {
        if (probe.mutations > mutations) mutations = probe.mutations;
        if (mutations > 0) { if (now - (probe.last || now) >= 180 && networkIdle) break; }
        else if (now >= baseUntil) break;
      } else if (now >= baseUntil) break;
      await sleep(100);
    }
    if ((inflight.get(tab.id) || 0) > 0) {
      const netStart = Date.now();
      while ((inflight.get(tab.id) || 0) > 0 && Date.now() - netStart < 800) await sleep(80);
      networkIdle = (inflight.get(tab.id) || 0) === 0;
    }
    let afterUrl = beforeUrl || '';
    try { if (tabs.has(tab.id)) afterUrl = currentUrl(tab) || afterUrl; } catch {}
    await stopActionProbe(tab, frameId);
    const urlChanged = Boolean(beforeUrl && afterUrl && afterUrl !== beforeUrl);
    return { changed: Boolean(urlChanged || mutations > 0 || navigated), urlChanged, mutations, navigation: navigated, networkIdle, waitedMs: Date.now() - started };
  }

  async function armInputProbe(tab, frameId, type) {
    try {
      await evalInFrame(tab, frameId, `(() => { window.__ntapiSeen = false; addEventListener(${JSON.stringify(type)}, () => { window.__ntapiSeen = true; }, { capture: true, once: true }); return true; })()`);
      return true;
    } catch { return false; }
  }

  async function inputLanded(tab, frameId, beforeUrl) {
    if (beforeUrl && currentUrl(tab) !== beforeUrl) return true;
    try {
      const res = await evalInFrame(tab, frameId, 'window.__ntapiSeen === true');
      return Boolean(res.result && res.result.value);
    } catch { return true; }
  }

  function withDialog(result) {
    if (!result || typeof result !== 'object') return result;
    const tab = Number.isInteger(result.tabId) ? tabs.get(result.tabId) : null;
    if (!tab || !tab.dialog) return result;
    return Object.assign({}, result, { dialog: tab.dialog });
  }

  /* ------------------------------------------------------------- tabs ---- */

function insertBrowserFont(tab) {
  const wc = tab && tab.wc;
  if (!wc || typeof wc.insertCSS !== 'function') return;
  try { wc.insertCSS(BROWSER_THAI_FONT_CSS); } catch (err) { log(`browser font css failed: ${(err && err.message) || err}`); }
  const toolbar = tab.toolbarWc;
  if (toolbar && typeof toolbar.insertCSS === 'function') {
    try { toolbar.insertCSS(TOOLBAR_FONT_CSS); } catch {}
  }
}

  function wireTab(tab) {
    const wc = tab.wc;
    const on = (name, fn) => { if (typeof wc.on === 'function') wc.on(name, fn); };
    on('dom-ready', () => insertBrowserFont(tab));
    on('did-start-loading', () => { tab.loading = true; updateToolbar(tab); });
    on('did-stop-loading', () => {
      tab.loading = false;
      tab.url = currentUrl(tab);
      try { tab.title = wc.getTitle ? wc.getTitle() : tab.title; } catch {}
      updateToolbar(tab);
      for (const finish of [...tab.loadWaiters]) finish();
      tab.loadWaiters.clear();
    });
    on('did-finish-load', () => {
      insertBrowserFont(tab);
      tab.url = currentUrl(tab);
      try { tab.title = wc.getTitle ? wc.getTitle() : tab.title; } catch {}
      updateToolbar(tab);
    });
    on('did-navigate', () => {
      tab.url = currentUrl(tab);
      updateToolbar(tab);
    });
    on('did-navigate-in-page', () => {
      tab.url = currentUrl(tab);
      updateToolbar(tab);
    });
    on('did-fail-load', (_event, code, description, validatedURL, isMainFrame) => {
      if (isMainFrame === false) return;
      tab.lastLoadError = { code, description, url: validatedURL };
      tab.loading = false;
      updateToolbar(tab, { error: description || 'The page failed to load.' });
      for (const finish of [...tab.loadWaiters]) finish();
      tab.loadWaiters.clear();
    });
    on('page-title-updated', (_event, title) => {
      if (title) tab.title = String(title);
      try { tab.win.setTitle(`${tab.title || 'NTAPI Browser'} — NTAPI Browser`); } catch {}
      updateToolbar(tab);
    });
    if (typeof wc.setWindowOpenHandler === 'function') {
      wc.setWindowOpenHandler(({ url }) => {
        openNewTab(url, true).catch((err) => log(`popup failed: ${err.message}`));
        return { action: 'deny' };
      });
    }
    // Ctrl/Cmd+L focuses the address bar even while the page has focus.
    const onToolbarKey = (event, input) => {
      if (!input || input.type !== 'keyDown') return;
      const key = String(input.key || '').toLowerCase();
      if (key === 'l' && (input.control || input.meta) && !input.alt && !input.shift) {
        event.preventDefault();
        focusAddressBar(tab);
      }
    };
    if (typeof wc.on === 'function') wc.on('before-input-event', onToolbarKey);
    if (typeof tab.win.on === 'function') tab.win.on('focus', () => { activeTabId = tab.id; emitStatus(); });
    tab.win.on('closed', () => cleanupTab(tab));
  }

  function cleanupTab(tab) {
    if (tab.closed) return;
    tab.closed = true;
    tabs.delete(tab.id);
    wcToTab.delete(tab.wc);
    if (tab.toolbarWc) toolbarWcToTab.delete(tab.toolbarWc);
    attachedTabs.delete(tab.id);
    for (const finish of [...tab.loadWaiters]) finish();
    tab.loadWaiters.clear();
    fileChoosers.delete(tab.id);
    pendingChoosers.delete(tab.id);
    chooserInterceptDepth.delete(tab.id);
    dialogWaiters.delete(tab.id);
    openDialogs.delete(tab.id);
    inflight.delete(tab.id);
    networkLog.delete(tab.id);
    consoleLog.delete(tab.id);
    if (activeTabId === tab.id) activeTabId = [...tabs.keys()].pop() || null;
    const dbg = tab.wc && tab.wc.debugger;
    if (dbg && typeof dbg.isAttached === 'function' && dbg.isAttached() && typeof dbg.detach === 'function') {
      try { dbg.detach(); } catch {}
    }
    try {
      if (tab.view && tab.win && tab.win.contentView && typeof tab.win.contentView.removeChildView === 'function') {
        tab.win.contentView.removeChildView(tab.view);
      }
    } catch {}
    try {
      const pageWc = tab.view && tab.view.webContents;
      if (pageWc && typeof pageWc.close === 'function' && !(typeof pageWc.isDestroyed === 'function' && pageWc.isDestroyed())) pageWc.close();
    } catch {}
    emitEvent({ event: 'tabClosed', tabId: tab.id });
    emitStatus();
  }

  async function createTab(url, foreground, options = {}) {
    sequence += 1;
    const id = sequence;
    const light = toolbarTheme() === 'light';
    const win = new BrowserWindow({
      width: 1180, height: 820, minWidth: 520, minHeight: 360, show: false,
      title: 'NTAPI Browser', backgroundColor: light ? '#f2f2f5' : '#1b1b20', autoHideMenuBar: true,
      webPreferences: {
        session: getSession(),
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        spellcheck: false,
        backgroundThrottling: false,
      },
    });
    // The window's own webContents is the local address-bar toolbar; the page
    // lives in a child WebContentsView below it, so pages can never touch the
    // toolbar or its narrow IPC bridge.
    const toolbarWc = win.webContents;
    const view = new WebContentsView({
      webPreferences: {
        session: getSession(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        spellcheck: false,
        backgroundThrottling: false,
      },
    });
    try { if (win.contentView && typeof win.contentView.addChildView === 'function') win.contentView.addChildView(view); } catch {}
    const wc = view.webContents;
    const tab = {
      id, win, toolbarWc, view, wc, url: '', title: '', loading: true, dialog: null,
      loadWaiters: new Set(), closed: false, toolbarReady: false, toolbarState: null,
      focusAddress: Boolean(options.focusAddress),
    };
    tabs.set(id, tab);
    wcToTab.set(wc, tab);
    toolbarWcToTab.set(toolbarWc, tab);
    activeTabId = id;
    wireTab(tab);
    layoutPageView(tab);
    const relayout = () => layoutPageView(tab);
    for (const eventName of ['resize', 'maximize', 'restore', 'enter-full-screen', 'leave-full-screen', 'show']) {
      if (typeof win.on === 'function') {
        try { win.on(eventName, relayout); } catch {}
      }
    }
    if (typeof toolbarWc.on === 'function') {
      toolbarWc.on('page-title-updated', (event) => {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
      });
      toolbarWc.on('did-finish-load', () => {
        tab.toolbarReady = true;
        updateToolbar(tab);
      });
      toolbarWc.on('before-input-event', (event, input) => {
        if (!input || input.type !== 'keyDown') return;
        const key = String(input.key || '').toLowerCase();
        if (key === 'l' && (input.control || input.meta) && !input.alt && !input.shift) {
          event.preventDefault();
          focusAddressBar(tab);
        }
      });
    }
    try {
      Promise.resolve(
        toolbarWc.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(toolbarHtml(Boolean(thai && thai()), toolbarTheme()))}`)
      ).catch((err) => log(`toolbar failed: ${(err && err.message) || err}`));
    } catch (err) {
      log(`toolbar failed: ${(err && err.message) || err}`);
    }
    try {
      // Attach after the first navigation: Electron's debugger on a brand-new
      // hidden window can leave Page.enable pending until a document exists.
      await loadInTab(tab, url);
      await attach(tab);
      try { await evalInFrame(tab, '', ALERT_SILENCER); } catch {}
    } catch (err) {
      cleanupTab(tab);
      try { win.destroy ? win.destroy() : win.close && win.close(); } catch {}
      throw err;
    }
    try {
      if (foreground) {
        if (win.show) win.show();
        if (win.focus) win.focus();
      } else if (win.showInactive) win.showInactive();
      else if (win.show) win.show();
    } catch {}
    layoutPageView(tab);
    updateToolbar(tab);
    emitStatus();
    return tab;
  }

  async function openNewTab(rawUrl, foreground, options = {}) {
    const text = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!text) throw errorWith('BAD_ARGS', '`url` is required.');
    let url = text;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
    if (!/^(https?|file|about):/i.test(url)) throw errorWith('BAD_ARGS', '`url` must be an http, https, file or about address.');
    return createTab(url, foreground, options);
  }

  async function openUrl(args = {}) {
    const url = args.url;
    const tab = await openNewTab(url, args.foreground !== false, { focusAddress: args.focusAddress === true });
    return Object.assign({}, tabSummary(tab), { opened: true });
  }

  /** A person opening the browser from the control dialog: show the latest tab,
   *  or start a blank page with the address bar focused. */
  async function openWindow(args = {}) {
    const requested = typeof args.url === 'string' && args.url.trim() ? args.url.trim() : '';
    if (!requested && tabs.size > 0) {
      const tab = (activeTabId && tabs.get(activeTabId)) || [...tabs.values()].pop();
      if (tab && !tab.closed) {
        activeTabId = tab.id;
        try { if (tab.win.isMinimized && tab.win.isMinimized()) tab.win.restore(); } catch {}
        try { if (tab.win.show) tab.win.show(); if (tab.win.focus) tab.win.focus(); } catch {}
        emitStatus();
        return Object.assign({ opened: false, focused: true }, tabSummary(tab));
      }
    }
    const tab = await openNewTab(requested || 'about:blank', true, { focusAddress: true });
    return Object.assign({ opened: true, focused: true }, tabSummary(tab));
  }

  function listTabs(args = {}) {
    if (args.focus && Number.isInteger(args.tab)) {
      const tab = tabs.get(args.tab);
      if (tab) {
        activeTabId = tab.id;
        try { tab.win.show(); tab.win.focus(); } catch {}
      }
    }
    const rows = [...tabs.values()].map((tab) => ({
      id: tab.id,
      title: (() => { try { return tab.wc.getTitle ? tab.wc.getTitle() : tab.title || ''; } catch { return tab.title || ''; } })(),
      url: currentUrl(tab),
      active: Boolean(tab.win.isFocused && tab.win.isFocused()),
    }));
    return { tabs: rows };
  }

  function listRealTabs(args = {}) {
    const needle = typeof args.match === 'string' ? args.match.trim().toLowerCase() : '';
    let rows = [...tabs.values()].map((tab) => {
      const url = currentUrl(tab);
      let title = '';
      try { title = tab.wc.getTitle ? tab.wc.getTitle() : tab.title || ''; } catch {}
      return {
        id: tab.id,
        windowId: (tab.win && tab.win.id) || 0,
        title: title || '',
        url: url || '',
        active: Boolean(tab.win && tab.win.isFocused && tab.win.isFocused()),
        pinned: false, audible: false, groupId: -1, agent: true,
        blank: !url || url === 'about:blank',
      };
    });
    if (needle) rows = rows.filter((row) => `${row.url} ${row.title}`.toLowerCase().includes(needle));
    const limit = Number.isInteger(args.limit) && args.limit > 0 ? args.limit : rows.length;
    return { tabs: rows.slice(0, limit) };
  }

  async function goToUrl(args = {}) {
    if (typeof args.url !== 'string' || !args.url.trim()) throw errorWith('BAD_ARGS', '`url` is required.');
    const tab = resolveTab(args.tab);
    let url = args.url.trim();
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
    if (!/^(https?|file|about):/i.test(url)) throw errorWith('BAD_ARGS', '`url` must be an http, https, file or about address.');
    await loadInTab(tab, url);
    return tabSummary(tab);
  }

  async function reloadTab(args = {}) {
    const tab = resolveTab(args.tab);
    const waiter = new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        tab.loadWaiters.delete(finish);
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, 20000);
      tab.loadWaiters.add(finish);
    });
    if (typeof tab.wc.reload === 'function') tab.wc.reload();
    else await cdp(tab, 'Page.reload', { ignoreCache: Boolean(args.hard) });
    await Promise.race([waiter, sleep(1500)]);
    if (tab.loading) await waitForLoad(tab, 10000);
    return tabSummary(tab);
  }

  async function history(args = {}) {
    const tab = resolveTab(args.tab);
    const action = String(args.action || 'back').toLowerCase();
    if (action === 'reload') return reloadTab(args);
    if (action !== 'back' && action !== 'forward') throw errorWith('BAD_ARGS', '`action` is back, forward or reload.');
    const beforeUrl = currentUrl(tab);
    const nav = tab.wc.navigationHistory;
    if (nav && typeof nav.canGoBack === 'function') {
      if (action === 'back' && !nav.canGoBack()) throw errorWith('NO_HISTORY', 'There is nothing to go back to.');
      if (action === 'forward' && !nav.canGoForward()) throw errorWith('NO_HISTORY', 'There is nothing to go forward to.');
    }
    if (action === 'back') {
      if (nav && typeof nav.goBack === 'function') nav.goBack();
      else if (typeof tab.wc.goBack === 'function') tab.wc.goBack();
      else throw errorWith('NO_HISTORY', 'History is unavailable in this browser.');
    } else if (nav && typeof nav.goForward === 'function') nav.goForward();
    else if (typeof tab.wc.goForward === 'function') tab.wc.goForward();
    else throw errorWith('NO_HISTORY', 'History is unavailable in this browser.');
    const navigated = await awaitNavigation(tab, beforeUrl, 10000);
    if (navigated) await waitForLoad(tab, 10000);
    return Object.assign({ navigated }, tabSummary(tab));
  }

  async function closeTabs(args = {}) {
    const closed = [];
    if (Number.isInteger(args.tab)) {
      const tab = tabs.get(args.tab);
      if (tab) {
        closed.push(tab.id);
        cleanupTab(tab);
        try { tab.win.close ? tab.win.close() : tab.win.destroy && tab.win.destroy(); } catch {}
      }
      return { closed };
    }
    if (args.all) {
      for (const tab of [...tabs.values()]) {
        closed.push(tab.id);
        cleanupTab(tab);
        try { tab.win.close ? tab.win.close() : tab.win.destroy && tab.win.destroy(); } catch {}
      }
    }
    return { closed };
  }

  function closeAll() {
    for (const tab of [...tabs.values()]) {
      cleanupTab(tab);
      try { tab.win.destroy ? tab.win.destroy() : tab.win.close && tab.win.close(); } catch {}
    }
  }

  async function answerDialog(args = {}) {
    const tab = resolveTab(args.tab);
    const dialog = openDialogs.get(tab.id) || null;
    if (!dialog) return Object.assign({ handled: false }, tabSummary(tab));
    const accept = args.accept !== false;
    try {
      await cdp(tab, 'Page.handleJavaScriptDialog', { accept, promptText: typeof args.promptText === 'string' ? args.promptText : undefined });
    } catch (err) {
      throw errorWith('DIALOG_FAILED', `Could not answer the dialog: ${(err && err.message) || err}`);
    }
    openDialogs.delete(tab.id);
    tab.dialog = null;
    return Object.assign({ handled: true, accepted: accept, type: dialog.type, message: dialog.message }, tabSummary(tab));
  }

  async function consoleLogs(args = {}) {
    const tab = resolveTab(args.tab);
    const limit = Number.isInteger(args.limit) && args.limit > 0 ? Math.min(200, args.limit) : 50;
    const errorOnly = Boolean(args.onlyErrors);
    const pattern = typeof args.pattern === 'string' ? args.pattern : '';
    let rows = consoleLog.get(tab.id) || [];
    if (errorOnly) rows = rows.filter((row) => row.level === 'error');
    if (pattern) rows = rows.filter((row) => row.text.includes(pattern));
    if (args.clear) consoleLog.set(tab.id, []);
    return Object.assign({ entries: rows.slice(-limit) }, tabSummary(tab));
  }

  async function networkLogs(args = {}) {
    const tab = resolveTab(args.tab);
    const limit = Number.isInteger(args.limit) && args.limit > 0 ? Math.min(500, args.limit) : 50;
    let rows = networkLog.get(tab.id) || [];
    if (typeof args.pattern === 'string' && args.pattern) rows = rows.filter((row) => row.url.includes(args.pattern));
    if (args.onlyFailed) rows = rows.filter((row) => row.failed || (typeof row.status === 'number' && row.status >= 400));
    if (args.clear) networkLog.set(tab.id, []);
    return Object.assign({ requests: rows.slice(-limit) }, tabSummary(tab));
  }

  function nextFileChooser(tabId, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const waiting = fileChoosers.get(tabId) || [];
      let timer = null;
      const settle = (params) => { clearTimeout(timer); resolve(params); };
      timer = setTimeout(() => {
        fileChoosers.set(tabId, (fileChoosers.get(tabId) || []).filter((entry) => entry !== settle));
        reject(errorWith('NO_FILE_CHOOSER', 'The page did not open a file picker.'));
      }, timeoutMs);
      waiting.push(settle);
      fileChoosers.set(tabId, waiting);
    });
  }

  async function withChooserIntercept(tab, work) {
    const depth = chooserInterceptDepth.get(tab.id) || 0;
    if (depth === 0) {
      try {
        await cdp(tab, 'Page.enable');
        await cdp(tab, 'Page.setInterceptFileChooserDialog', { enabled: true });
      } catch {}
    }
    chooserInterceptDepth.set(tab.id, depth + 1);
    try {
      return await work();
    } finally {
      const left = (chooserInterceptDepth.get(tab.id) || 1) - 1;
      if (left <= 0) {
        chooserInterceptDepth.delete(tab.id);
        try { await cdp(tab, 'Page.setInterceptFileChooserDialog', { enabled: false }); } catch {}
      } else {
        chooserInterceptDepth.set(tab.id, left);
      }
    }
  }

  function takePendingChooser(tabId) {
    const chooser = pendingChoosers.get(tabId) || null;
    pendingChoosers.delete(tabId);
    return chooser;
  }

  /* --------------------------------------------------------- read commands */

  async function readPage(args = {}) {
    const tab = resolveTab(args.tab);
    const maxChars = Number.isInteger(args.maxChars) ? Math.max(20, args.maxChars) : 8000;
    const selector = typeof args.selector === 'string' && args.selector ? frameSelector(args.selector, args.frameId) : null;
    const expression = `(() => {
      const sel = ${JSON.stringify(selector)};
      const deep = (root, q) => {
        if (!root) return null;
        let direct = null;
        try { direct = root.querySelector ? root.querySelector(q) : null; } catch {}
        if (direct) return direct;
        let kids = [];
        try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
        for (const n of kids) { if (n.shadowRoot) { const hit = deep(n.shadowRoot, q); if (hit) return hit; } }
        return null;
      };
      if (sel) { const el = deep(document, sel); return el ? (el.innerText || el.textContent || '') : ''; }
      return document.body ? (document.body.innerText || '') : '';
    })()`;
    const res = await evalInFrame(tab, args.frameId, expression);
    const text = String((res.result && res.result.value) || '').slice(0, maxChars);
    return { ...tabSummary(tab), text };
  }

  async function snapshotPage(args = {}) {
    const tab = resolveTab(args.tab);
    const contexts = await ensureFrameContexts(tab);
    const nodes = [];
    for (const ctx of contexts) {
      if (ctx.contextId === null || ctx.contextId === undefined) continue;
      const res = await cdp(tab, 'Runtime.evaluate', { expression: collectorSource(), contextId: ctx.contextId, returnByValue: true });
      const list = (res.result && res.result.value) || [];
      for (const node of list) nodes.push(Object.assign({}, node, { frameId: ctx.frameId }));
    }
    let fileInputs = { total: 0, hidden: 0 };
    for (const ctx of contexts) {
      if (ctx.contextId === null || ctx.contextId === undefined) continue;
      try {
        const probe = await cdp(tab, 'Runtime.evaluate', {
          expression: "(() => { const all = Array.from(document.querySelectorAll('input[type=file]')); const hidden = all.filter((el) => { const r = el.getBoundingClientRect(); return r.width === 0 || r.height === 0; }).length; return { total: all.length, hidden }; })()",
          contextId: ctx.contextId, returnByValue: true,
        });
        const value = (probe.result && probe.result.value) || null;
        if (value) fileInputs = { total: fileInputs.total + (value.total || 0), hidden: fileInputs.hidden + (value.hidden || 0) };
      } catch {}
    }
    return Object.assign(
      { frames: contexts.map((c) => ({ frameId: c.frameId, url: c.url })), nodes, fileInputs, truncated: nodes.length >= MAX_SNAPSHOT_NODES },
      tabSummary(tab)
    );
  }

  async function screenshot(args = {}) {
    const tab = resolveTab(args.tab);
    let data = '';
    try {
      const res = await cdp(tab, 'Page.captureScreenshot', { format: 'png', captureBeyondViewport: Boolean(args.fullPage), fromSurface: true });
      data = (res && res.data) || '';
    } catch {}
    if (!data) {
      try {
        const img = await tab.wc.capturePage();
        const png = img && typeof img.toPNG === 'function' ? img.toPNG() : img;
        if (png) data = Buffer.from(png).toString('base64');
      } catch {}
    }
    if (!data) throw errorWith('NO_IMAGE', 'The page produced no image.');
    return Object.assign({ data, mimeType: 'image/png' }, tabSummary(tab));
  }

  async function scrollPage(args = {}) {
    const tab = resolveTab(args.tab);
    const dy = Number.isFinite(Number(args.dy)) ? Number(args.dy) : 600;
    if (typeof args.selector === 'string' && args.selector) {
      const selector = frameSelector(args.selector, args.frameId);
      await evalInFrame(tab, args.frameId, `(() => {
        const q = ${JSON.stringify(selector)};
        const deep = (root) => {
          if (!root) return null;
          let direct = null;
          try { direct = root.querySelector ? root.querySelector(q) : null; } catch {}
          if (direct) return direct;
          let kids = [];
          try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
          for (const n of kids) { if (n.shadowRoot) { const f = deep(n.shadowRoot); if (f) return f; } }
          return null;
        };
        const el = deep(document);
        if (el) el.scrollIntoView({ block: 'center', inline: 'center' });
      })()`);
    } else {
      await evalInFrame(tab, args.frameId, `window.scrollBy(0, ${dy})`);
    }
    return Object.assign({ scrolled: dy }, tabSummary(tab));
  }

  async function evaluate(args = {}) {
    if (typeof args.expression !== 'string' || !args.expression) throw errorWith('BAD_ARGS', '`expression` is required.');
    const tab = resolveTab(args.tab);
    const res = await cdp(tab, 'Runtime.evaluate', { expression: args.expression, awaitPromise: true, returnByValue: true });
    const value = res.result ? res.result.value : undefined;
    return Object.assign({ value: typeof value === 'string' ? value.slice(0, 8000) : value }, tabSummary(tab));
  }

  async function waitFor(args = {}) {
    const timeoutMs = Number.isInteger(args.timeoutMs) ? Math.max(200, args.timeoutMs) : 10000;
    const tab = resolveTab(args.tab);
    if (args.networkIdle) {
      const startedAt = Date.now();
      while (Date.now() - startedAt < timeoutMs && (inflight.get(tab.id) || 0) > 0) await sleep(100);
      return Object.assign({ waited: Date.now() - startedAt, idle: (inflight.get(tab.id) || 0) === 0 }, tabSummary(tab));
    }
    const expression = `(() => {
      const sel = ${JSON.stringify(args.selector || null)};
      const text = ${JSON.stringify(args.text || null)};
      const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      const deepQuery = (root, q) => {
        if (!root) return null;
        let direct = null;
        try { direct = root.querySelector ? root.querySelector(q) : null; } catch {}
        if (direct) return direct;
        let kids = [];
        try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
        for (const n of kids) { if (n.shadowRoot) { const found = deepQuery(n.shadowRoot, q); if (found) return found; } }
        return null;
      };
      const deepAll = (root, out) => {
        if (!root) return out;
        let kids = [];
        try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
        for (const n of kids) { out.push(n); if (n.shadowRoot) deepAll(n.shadowRoot, out); }
        return out;
      };
      if (sel) return Boolean(document.querySelector(sel) || deepQuery(document, sel));
      if (text) {
        const wanted = norm(text);
        if (document.body && norm(document.body.innerText).includes(wanted)) return true;
        return deepAll(document, []).some((n) => {
          const label = n.innerText || n.getAttribute('aria-label') || n.getAttribute('title') || n.getAttribute('alt') || '';
          return norm(label).includes(wanted);
        });
      }
      return true;
    })()`;
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const res = await evalInFrame(tab, args.frameId, expression);
      if (res.result && res.result.value) return Object.assign({ waited: Date.now() - started }, tabSummary(tab));
      await sleep(100);
    }
    throw errorWith('NO_ELEMENT', 'The page never showed what was asked for.');
  }

  /* ------------------------------------------------------ page interactions */

  async function locate(tab, args = {}) {
    const selector = frameSelector(args.selector || null, args.frameId);
    const expression = `(() => {
      const sel = ${JSON.stringify(selector)};
      const text = ${JSON.stringify(args.text || null)};
      const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      const deepQuery = (root, q) => {
        if (!root) return null;
        let direct = null;
        try { direct = root.querySelector ? root.querySelector(q) : null; } catch {}
        if (direct) return direct;
        let kids = [];
        try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
        for (const n of kids) { if (n.shadowRoot) { const found = deepQuery(n.shadowRoot, q); if (found) return found; } }
        return null;
      };
      const deepAll = (root, out) => {
        if (!root) return out;
        let kids = [];
        try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
        for (const n of kids) { out.push(n); if (n.shadowRoot) deepAll(n.shadowRoot, out); }
        return out;
      };
      const INTERACTIVE = 'a,button,input,textarea,select,summary,label,[role=button],[role=link],[role=tab],[role=checkbox],[role=radio],[role=menuitem],[role=switch],[role=option],[contenteditable="true"],[onclick],[tabindex]:not([tabindex="-1"])';
      const labelOf = (n) => n.innerText || n.textContent || n.value || n.getAttribute('aria-label') || n.getAttribute('title') || n.getAttribute('alt') || '';
      let el = null;
      if (sel) el = deepQuery(document, sel);
      else if (text) {
        const wanted = norm(text);
        const all = deepAll(document, []);
        const visible = (n) => { const r = n.getBoundingClientRect(); return r.width > 0 || r.height > 0; };
        const interactive = all.filter((n) => {
          try { if (n.matches(INTERACTIVE)) return true; } catch {}
          try { return getComputedStyle(n).cursor === 'pointer'; } catch { return false; }
        });
        const pool = interactive.length ? interactive : all;
        el = pool.find((n) => visible(n) && norm(labelOf(n)).includes(wanted)) || null;
      }
      if (!el) return { found: false };
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      return { found: true, x: r.left + r.width / 2, y: r.top + r.height / 2, tag: (el.tagName || '').toLowerCase(), label: String(labelOf(el)).trim().slice(0, 80) };
    })()`;
    const res = await evalInFrame(tab, args.frameId, expression);
    return (res.result && res.result.value) || { found: false };
  }

  async function domClickAt(tab, frameId, x, y, opts = {}) {
    const clickCount = Number(opts.clickCount) || 1;
    const button = opts.button === 'right' ? 2 : opts.button === 'middle' ? 1 : 0;
    const expression = `(() => {
      const hitAt = (px, py) => {
        let hit = document.elementFromPoint(px, py);
        let guard = 0;
        while (hit && hit.shadowRoot && guard++ < 12) {
          let inner = null;
          try { inner = hit.shadowRoot.elementFromPoint ? hit.shadowRoot.elementFromPoint(px, py) : null; } catch {}
          if (!inner || inner === hit) break;
          hit = inner;
        }
        return hit;
      };
      const hit = hitAt(${x}, ${y});
      if (!hit) return null;
      const el = ${button === 0 ? "hit.closest('a,button,input,label,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=option],[onclick]') || hit" : 'hit'};
      const base = { bubbles: true, cancelable: true, composed: true, clientX: ${x}, clientY: ${y}, button: ${button}, view: window };
      const fire = (type, extra) => { try { el.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, Object.assign({}, base, extra || {}))); } catch {} };
      fire('pointerover'); fire('mouseover'); fire('pointermove'); fire('mousemove');
      for (let i = 1; i <= ${clickCount}; i++) {
        fire('pointerdown', { buttons: ${button === 2 ? 2 : 1}, detail: i }); fire('mousedown', { buttons: ${button === 2 ? 2 : 1}, detail: i });
        if (i === 1 && typeof el.focus === 'function') el.focus();
        fire('pointerup', { detail: i }); fire('mouseup', { detail: i });
        ${button === 0 ? 'if (i === 1) el.click(); else fire("click", { detail: i });' : ''}
      }
      ${clickCount >= 2 && button === 0 ? 'fire("dblclick", { detail: 2 });' : ''}
      ${button === 2 ? 'fire("contextmenu", { buttons: 2 });' : ''}
      return (el.innerText || el.value || el.getAttribute('aria-label') || el.tagName || '').trim().slice(0, 80);
    })()`;
    const res = await evalInFrame(tab, frameId, expression);
    return res.result ? res.result.value : null;
  }

  async function clickInTab(args, tab) {
    let x = args.x;
    let y = args.y;
    let label = '';
    if (typeof args.selector === 'string' || typeof args.text === 'string') {
      const spot = await locate(tab, args);
      if (!spot.found) throw errorWith('NO_ELEMENT', 'Nothing on the page matched the target. If it lives in a menu, hover its parent first (browser_hover), then snapshot again.');
      x = spot.x;
      y = spot.y;
      label = spot.label;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw errorWith('BAD_ARGS', 'Give a selector, text, or x/y coordinates.');
    const clickCount = Math.max(1, Math.min(3, Number(args.clickCount) || (args.double ? 2 : 1)));
    const button = args.button === 'right' || args.button === 'middle' ? args.button : 'left';
    await showPointer(tab, args.frameId, x, y, button === 'right' ? 'right' : clickCount > 1 ? 'double' : 'click');
    const beforeUrl = currentUrl(tab);
    await beginActionProbe(tab, args.frameId);
    let via = 'mouse';
    let domTarget;
    const stoppedAtDialog = () => Object.assign({ clicked: label, via, clickCount, button, dialogOpened: true }, tabSummary(tab));
    if (await pageHidden(tab)) {
      const found = await untilDialog(tab, () => domClickAt(tab, args.frameId, x, y, { clickCount, button }));
      if (found.dialog) return stoppedAtDialog();
      if (found.value === null) throw errorWith('NO_ELEMENT', 'Nothing on the page at that point could be clicked.');
      domTarget = found.value;
      if (!label) label = domTarget;
      via = 'dom';
    } else {
      const probed = await armInputProbe(tab, args.frameId, button === 'right' ? 'contextmenu' : 'mousedown');
      const buttons = button === 'right' ? 2 : button === 'middle' ? 4 : 1;
      const mouse = (params) => untilDialog(tab, () => cdp(tab, 'Input.dispatchMouseEvent', params));
      if ((await mouse({ type: 'mouseMoved', x, y })).dialog) return stoppedAtDialog();
      for (let i = 1; i <= clickCount; i += 1) {
        const pressed = await mouse({ type: 'mousePressed', x, y, button, buttons, clickCount: i });
        if (pressed.dialog) {
          pressed.settled.then(() => cdp(tab, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: i })).catch(() => {});
          return stoppedAtDialog();
        }
        if ((await mouse({ type: 'mouseReleased', x, y, button, buttons: 0, clickCount: i })).dialog) return stoppedAtDialog();
      }
    }
    let mayNavigate = button === 'left';
    if (mayNavigate) {
      try {
        const res = await evalInFrame(tab, args.frameId, `(() => { const el = document.elementFromPoint(${x}, ${y}); if (!el) return true;
          const c = el.closest('a[href],button,input[type=submit],input[type=image],[role=link]');
          if (!c) return false; if (c.tagName === 'BUTTON') return Boolean(c.form) && c.type === 'submit'; return true; })()`);
        mayNavigate = res.result ? res.result.value !== false : true;
      } catch { mayNavigate = true; }
    }
    let settled = await settleAfterAction(tab, beforeUrl, mayNavigate, args.frameId);
    if (via === 'mouse' && !settled.changed) {
      // Some controls ignore a trusted mouse click that lands on an overlay or
      // a wrapper (TikTok's Save button, Facebook's cover tile), or need the
      // element's own click() handler. When the trusted click changed nothing,
      // try a DOM click at the same spot before reporting no change.
      await beginActionProbe(tab, args.frameId);
      const found = await untilDialog(tab, () => domClickAt(tab, args.frameId, x, y, { clickCount, button }));
      if (found.dialog) return stoppedAtDialog();
      if (found.value !== null) {
        domTarget = found.value;
        if (!label) label = domTarget;
        via = 'dom';
        settled = await settleAfterAction(tab, beforeUrl, mayNavigate, args.frameId);
      }
    }
    const result = { clicked: label, via, clickCount, button, changed: settled.changed, urlChanged: settled.urlChanged, mutations: settled.mutations, waitedMs: settled.waitedMs };
    if (via === 'dom') {
      result.actualTarget = domTarget;
      result.outcome = settled.changed ? 'event_dispatched_page_changed' : 'event_dispatched_effect_unverified';
    }
    return Object.assign(result, tabSummary(tab));
  }

  async function click(args = {}) {
    const tab = resolveTab(args.tab);
    pendingChoosers.delete(tab.id);
    return withChooserIntercept(tab, async () => {
      const result = await clickInTab(args, tab);
      const chooser = pendingChoosers.get(tab.id);
      if (chooser) {
        result.fileChooserOpened = true;
        result.chooser = { mode: chooser.mode || '', backendNodeId: chooser.backendNodeId };
        result.nextStep = 'A file picker is open for this tab. Call browser_upload with files to fill it; do not click the upload button again.';
      }
      return result;
    });
  }

  async function hover(args = {}) {
    const tab = resolveTab(args.tab);
    let x = args.x;
    let y = args.y;
    let label = '';
    if (typeof args.selector === 'string' || typeof args.text === 'string') {
      const spot = await locate(tab, args);
      if (!spot.found) throw errorWith('NO_ELEMENT', 'Nothing on the page matched the target.');
      x = spot.x;
      y = spot.y;
      label = spot.label;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw errorWith('BAD_ARGS', 'Give a ref, selector, text, or x/y coordinates.');
    await showPointer(tab, args.frameId, x, y, 'hover');
    if (!(await pageHidden(tab))) await cdp(tab, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }).catch(() => {});
    await evalInFrame(tab, args.frameId, `(() => { const el = document.elementFromPoint(${x}, ${y}); if (!el) return false;
      const o = { bubbles: true, composed: true, clientX: ${x}, clientY: ${y}, view: window };
      for (const t of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']) {
        try { el.dispatchEvent(new (t.startsWith('pointer') ? PointerEvent : MouseEvent)(t, o)); } catch {}
      }
      window.__ntapiHoverChain = []; for (let n = el; n && n.nodeType === 1; n = n.parentElement) window.__ntapiHoverChain.push(n);
      return true; })()`);
    if (!args.frameId) {
      try {
        await cdp(tab, 'DOM.enable');
        await cdp(tab, 'CSS.enable');
        await cdp(tab, 'DOM.getDocument', { depth: 0 });
        for (let i = 0; i < 25; i += 1) {
          const res = await cdp(tab, 'Runtime.evaluate', { expression: `window.__ntapiHoverChain && window.__ntapiHoverChain[${i}]` });
          const objectId = res.result && res.result.objectId;
          if (!objectId) break;
          const node = await cdp(tab, 'DOM.requestNode', { objectId });
          if (!node || !node.nodeId) continue;
          await cdp(tab, 'CSS.forcePseudoState', { nodeId: node.nodeId, forcedPseudoClasses: ['hover'] });
        }
      } catch {}
    }
    await settleAfterAction(tab, currentUrl(tab), false, args.frameId);
    return Object.assign({ hovered: label }, tabSummary(tab));
  }

  async function drag(args = {}) {
    const tab = resolveTab(args.tab);
    const from = await locate(tab, { selector: args.selector, text: args.text, frameId: args.frameId });
    const to = await locate(tab, { selector: args.toSelector, text: args.toText, frameId: args.frameId });
    if (!from.found || !to.found) throw errorWith('NO_ELEMENT', `Could not find the ${from.found ? 'drop target' : 'thing to drag'}.`);
    await showPointer(tab, args.frameId, from.x, from.y, 'drag', { x: to.x, y: to.y });
    const res = await evalInFrame(tab, args.frameId, `(() => {
      const a = document.elementFromPoint(${from.x}, ${from.y});
      const b = document.elementFromPoint(${to.x}, ${to.y});
      if (!a || !b) return 'missing';
      const dt = new DataTransfer();
      const o = (x, y) => ({ bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, dataTransfer: dt });
      a.dispatchEvent(new DragEvent('dragstart', o(${from.x}, ${from.y})));
      b.dispatchEvent(new DragEvent('dragenter', o(${to.x}, ${to.y})));
      b.dispatchEvent(new DragEvent('dragover', o(${to.x}, ${to.y})));
      b.dispatchEvent(new DragEvent('drop', o(${to.x}, ${to.y})));
      a.dispatchEvent(new DragEvent('dragend', o(${to.x}, ${to.y})));
      const m = (t, x, y, el) => el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: t === 'mouseup' ? 0 : 1, view: window }));
      m('mousedown', ${from.x}, ${from.y}, a); m('mousemove', ${(from.x + to.x) / 2}, ${(from.y + to.y) / 2}, a); m('mousemove', ${to.x}, ${to.y}, b); m('mouseup', ${to.x}, ${to.y}, b);
      return 'ok';
    })()`);
    if (res.result && res.result.value === 'missing') throw errorWith('NO_ELEMENT', 'The drag ends moved away.');
    await settleAfterAction(tab, currentUrl(tab), false, args.frameId);
    return Object.assign({ dragged: from.label, onto: to.label }, tabSummary(tab));
  }

  async function prepareField(tab, selector, clearFirst, frameId) {
    const clean = frameSelector(selector, frameId);
    const expression = `(() => {
      const el = document.querySelector(${JSON.stringify(clean)});
      if (!el) return { found: false };
      const tag = (el.tagName || '').toLowerCase();
      const type = String(el.type || '').toLowerCase();
      if (tag === 'select') return { found: true, kind: 'select' };
      if (tag === 'input' && (type === 'checkbox' || type === 'radio')) return { found: true, kind: 'check' };
      try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch {}
      el.focus();
      if (${clearFirst ? 'true' : 'false'}) {
        if ('value' in el) {
          const proto = Object.getPrototypeOf(el);
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(el, ''); else el.value = '';
          el.dispatchEvent(new Event('input', { bubbles: true }));
        } else if (el.isContentEditable) {
          const r = document.createRange(); r.selectNodeContents(el);
          const s = getSelection(); s.removeAllRanges(); s.addRange(r);
          document.execCommand('delete');
        }
      }
      if (typeof el.setSelectionRange === 'function') {
        try { const n = String(el.value || '').length; el.setSelectionRange(n, n); } catch {}
      } else if (el.isContentEditable) {
        const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      }
      const active = document.activeElement;
      const before = 'value' in el ? String(el.value) : String(el.textContent || '');
      return { found: true, kind: 'text', focused: active === el || el.contains(active), before };
    })()`;
    const res = await evalInFrame(tab, frameId, expression);
    return (res.result && res.result.value) || { found: false };
  }

  async function chooseOption(tab, selector, value, frameId) {
    const clean = frameSelector(selector, frameId);
    const res = await evalInFrame(tab, frameId, `(() => {
      const el = document.querySelector(${JSON.stringify(clean)});
      if (!el) return { ok: false, error: 'gone' };
      const want = ${JSON.stringify(String(value ?? ''))}.trim().toLowerCase();
      const opts = Array.from(el.options || []);
      const o = opts.find((x) => x.value.toLowerCase() === want) || opts.find((x) => x.text.trim().toLowerCase() === want) || opts.find((x) => x.text.toLowerCase().includes(want));
      if (!o) return { ok: false, options: opts.map((x) => x.text.trim()).filter(Boolean).slice(0, 40) };
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      if (setter) setter.call(el, o.value); else el.value = o.value;
      o.selected = true;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, chosen: o.text.trim() };
    })()`);
    const out = (res.result && res.result.value) || { ok: false };
    if (!out.ok) {
      const list = out.options ? ` Options: ${out.options.join(' | ')}` : '';
      throw errorWith('NO_OPTION', `No option matched "${value}".${list}`);
    }
    return out.chosen;
  }

  async function setChecked(tab, selector, value, frameId) {
    const clean = frameSelector(selector, frameId);
    const want = !/^(false|0|no|off|unchecked|ไม่)$/i.test(String(value ?? 'true').trim());
    const res = await evalInFrame(tab, frameId, `(() => { const el = document.querySelector(${JSON.stringify(clean)}); if (!el) return null;
      if (el.checked !== ${want}) el.click(); return el.checked; })()`);
    return res.result ? res.result.value : null;
  }

  async function focusAndInsert(tab, selector, text, clearFirst, frameId) {
    const prep = await prepareField(tab, selector, clearFirst, frameId);
    if (!prep.found) throw errorWith('NO_ELEMENT', `No element matched ${selector}.`);
    if (prep.kind === 'select') return { chosen: await chooseOption(tab, selector, text, frameId) };
    if (prep.kind === 'check') return { checked: await setChecked(tab, selector, text, frameId) };
    const value = String(text ?? '');
    if (!value) return {};
    const clean = frameSelector(selector, frameId);
    const esc = (s) => JSON.stringify(s);

    await evalInFrame(tab, frameId, `(() => {
      const el = document.querySelector(${clean});
      if (!el) return false;
      el.focus();
      const setText = ${esc(value)};
      const clear = ${clearFirst};
      if ('value' in el) {
        const nextValue = clear ? setText : String(el.value || '') + setText;
        // React/Vue keep their own value tracker on the element. Assigning
        // el.value directly goes through that tracker, so the framework never
        // sees a change and resets the field on its next render. Calling the
        // prototype setter bypasses the tracker, then the input event is what
        // the framework listens to.
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value') && Object.getOwnPropertyDescriptor(proto, 'value').set;
        if (setter) setter.call(el, nextValue); else el.value = nextValue;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: clear ? 'insertFromPaste' : 'insertText', data: setText }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (el.isContentEditable) {
        if (clear) {
          const r = document.createRange(); r.selectNodeContents(el);
          const s = getSelection(); s.removeAllRanges(); s.addRange(r);
          document.execCommand('delete');
        }
        const lines = setText.split('\\n');
        for (let i = 0; i < lines.length; i += 1) {
          if (i > 0) { document.execCommand('insertLineBreak'); }
          if (lines[i]) { document.execCommand('insertText', false, lines[i]); }
        }
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: setText }));
      }
      return true;
    })()`);

    // Some editors commit async (or clear the draft when a dialog closes). Wait
    // briefly and make sure the text is still there before telling the caller
    // it worked. If it vanished and we were allowed to clear, insert once more.
    await sleep(250);
    const readText = `(() => { const el = document.querySelector(${clean}); if (!el) return null;
      return 'value' in el ? String(el.value) : String(el.textContent || ''); })()`;
    const readNow = async () => {
      const res = await evalInFrame(tab, frameId, readText);
      return res.result ? res.result.value : null;
    };
    let after = await readNow();
    let stable = typeof after === 'string' && after.includes(value);
    if (!stable && (!prep.before || clearFirst)) {
      await evalInFrame(tab, frameId, `(() => {
        const el = document.querySelector(${clean}); if (!el) return;
        el.focus();
        if ('value' in el) {
          const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
          if (setter) setter.call(el, ''); else el.value = '';
          el.dispatchEvent(new Event('input', { bubbles: true }));
        } else if (el.isContentEditable) {
          const r = document.createRange(); r.selectNodeContents(el);
          const s = getSelection(); s.removeAllRanges(); s.addRange(r);
          document.execCommand('delete');
        }
      })()`);
      await evalInFrame(tab, frameId, `(() => {
        const el = document.querySelector(${clean}); if (!el) return;
        el.focus();
        const setText = ${esc(value)};
        if ('value' in el) {
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value') && Object.getOwnPropertyDescriptor(proto, 'value').set;
          if (setter) setter.call(el, setText); else el.value = setText;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: setText }));
        } else if (el.isContentEditable) {
          const lines = setText.split('\\n');
          for (let i = 0; i < lines.length; i += 1) {
            if (i > 0) { document.execCommand('insertLineBreak'); }
            if (lines[i]) { document.execCommand('insertText', false, lines[i]); }
          }
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: setText }));
        }
      })()`);
      await sleep(250);
      after = await readNow();
      stable = typeof after === 'string' && after.includes(value);
    }
    if (!stable) throw errorWith('TYPE_NOT_STABLE', 'The text did not stay in the field after typing. The page may have reset the form; try again when it is idle.');
    await evalInFrame(tab, frameId, `(() => { const el = document.querySelector(${clean}); if (el && 'value' in el) el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    return { typed: value.length, via: 'dom', stable };
  }

  async function typeText(args = {}) {
    if (typeof args.selector !== 'string' || !args.selector) throw errorWith('BAD_ARGS', '`selector` is required.');
    const tab = resolveTab(args.tab);
    try {
      const spot = await locate(tab, { selector: args.selector, frameId: args.frameId });
      if (spot && spot.found) await showPointer(tab, args.frameId, spot.x, spot.y, 'type');
    } catch {}
    const done = await focusAndInsert(tab, args.selector, args.text, Boolean(args.clear), args.frameId);
    if (args.submit) await pressKey({ tab: tab.id, key: 'Enter', frameId: args.frameId });
    return Object.assign({}, done, tabSummary(tab));
  }

  async function fillFields(args = {}) {
    const fields = Array.isArray(args.fields) ? args.fields : [];
    if (!fields.length) throw errorWith('BAD_ARGS', '`fields` is required.');
    const tab = resolveTab(args.tab);
    const results = [];
    for (const field of fields) {
      if (!field || typeof field.selector !== 'string') continue;
      try {
        const spot = await locate(tab, { selector: field.selector, frameId: field.frameId });
        if (spot && spot.found) await showPointer(tab, field.frameId, spot.x, spot.y, 'type');
      } catch {}
      const done = await focusAndInsert(tab, field.selector, field.value, true, field.frameId);
      results.push(done.chosen ? `chose "${done.chosen}"` : done.checked !== undefined ? `checked=${done.checked}` : `typed ${done.typed || 0}`);
    }
    return Object.assign({ filled: results.length, results }, tabSummary(tab));
  }

  async function pressKey(args = {}) {
    const name = String(args.key || 'Enter');
    const spec = parseKey(name);
    const tab = resolveTab(args.tab);
    if (typeof args.selector === 'string' && args.selector) await prepareField(tab, args.selector, false, args.frameId);
    const beforeUrl = currentUrl(tab);
    await beginActionProbe(tab, args.frameId);
    const repeat = Math.max(1, Math.min(50, Number(args.repeat) || 1));
    const hidden = await pageHidden(tab);
    let via = 'keyboard';
    const domKey = `(() => {
      const el = document.activeElement || document.body;
      const init = { key: ${JSON.stringify(spec.key)}, code: ${JSON.stringify(spec.code || '')}, keyCode: ${spec.vk || 0}, which: ${spec.vk || 0},
        ctrlKey: ${Boolean(spec.modifiers & 2)}, altKey: ${Boolean(spec.modifiers & 1)}, metaKey: ${Boolean(spec.modifiers & 4)}, shiftKey: ${Boolean(spec.modifiers & 8)},
        bubbles: true, cancelable: true, composed: true };
      const go = el.dispatchEvent(new KeyboardEvent('keydown', init));
      el.dispatchEvent(new KeyboardEvent('keyup', init));
      if (!go) return 'handled';
      const key = init.key;
      const tag = (el.tagName || '').toLowerCase();
      const role = el.getAttribute && el.getAttribute('role');
      if (key === 'Enter' && !init.ctrlKey && !init.altKey) {
        if (tag === 'a' || tag === 'button' || role === 'button' || role === 'link') { el.click(); return 'clicked'; }
        if (tag === 'input' && el.form) { if (el.form.requestSubmit) el.form.requestSubmit(); else el.form.submit(); return 'submitted'; }
        if (tag === 'textarea' || el.isContentEditable) { document.execCommand('insertLineBreak'); return 'newline'; }
      }
      if (key === ' ' && (tag === 'button' || role === 'button' || role === 'checkbox' || (tag === 'input' && /checkbox|radio/.test(el.type)))) { el.click(); return 'clicked'; }
      if (key === 'Backspace' && (tag === 'input' || tag === 'textarea' || el.isContentEditable)) { document.execCommand('delete'); return 'deleted'; }
      if (key === 'Delete' && (tag === 'input' || tag === 'textarea' || el.isContentEditable)) { document.execCommand('forwardDelete'); return 'deleted'; }
      if (init.ctrlKey && key.toLowerCase() === 'a' && (tag === 'input' || tag === 'textarea')) { el.select(); return 'selected'; }
      if (init.ctrlKey && key.toLowerCase() === 'a') { document.execCommand('selectAll'); return 'selected'; }
      // Clipboard: Copy / Paste / Cut work on inputs, textareas, contenteditable, and textbox roles.
      // They require a user gesture (a real key press) which this provides via dispatchKeyEvent.
      if (init.ctrlKey && key.toLowerCase() === 'c' && (tag === 'input' || tag === 'textarea' || el.isContentEditable || role === 'textbox')) { document.execCommand('copy'); return 'copied'; }
      if (init.ctrlKey && key.toLowerCase() === 'v' && (tag === 'input' || tag === 'textarea' || el.isContentEditable || role === 'textbox')) { document.execCommand('paste'); return 'pasted'; }
      if (init.ctrlKey && key.toLowerCase() === 'x' && (tag === 'input' || tag === 'textarea' || el.isContentEditable || role === 'textbox')) { document.execCommand('cut'); return 'cut'; }
      if (key === 'PageDown' || key === 'PageUp' || key === 'Home' || key === 'End') {
        const h = innerHeight * 0.85;
        if (key === 'PageDown') scrollBy(0, h); else if (key === 'PageUp') scrollBy(0, -h); else if (key === 'Home') scrollTo(0, 0); else scrollTo(0, document.body.scrollHeight);
        return 'scrolled';
      }
      if (${JSON.stringify(spec.text || '')} && !init.ctrlKey && !init.altKey && !init.metaKey && (tag === 'input' || tag === 'textarea' || el.isContentEditable)) {
        document.execCommand('insertText', false, ${JSON.stringify(spec.text || '')}); return 'typed';
      }
      return 'dispatched';
    })()`;
    for (let i = 0; i < repeat; i += 1) {
      if (hidden) {
        await evalInFrame(tab, args.frameId, domKey).catch(() => {});
        via = 'dom';
        continue;
      }
      const probed = await armInputProbe(tab, args.frameId, 'keydown');
      const base = { modifiers: spec.modifiers, key: spec.key, code: spec.code, windowsVirtualKeyCode: spec.vk, nativeVirtualKeyCode: spec.vk };
      await cdp(tab, 'Input.dispatchKeyEvent', Object.assign({ type: spec.text ? 'keyDown' : 'rawKeyDown' }, base, spec.text ? { text: spec.text, unmodifiedText: spec.text } : {}));
      await cdp(tab, 'Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
      if (probed && !(await inputLanded(tab, args.frameId, beforeUrl))) {
        await evalInFrame(tab, args.frameId, domKey).catch(() => {});
        via = 'dom';
      }
    }
    const settled = await settleAfterAction(tab, beforeUrl, spec.key === 'Enter' || spec.key === 'F5', args.frameId);
    return Object.assign({ pressed: name, repeat, via, changed: settled.changed, urlChanged: settled.urlChanged, mutations: settled.mutations, waitedMs: settled.waitedMs }, tabSummary(tab));
  }

  /* ------------------------------------------------------------- upload -- */

  async function pressWithGesture(tab, args = {}) {
    const selector = frameSelector(args.selector || null, args.frameId);
    const text = typeof args.text === 'string' && args.text ? args.text : null;
    const res = await evalInFrame(tab, args.frameId, `(() => {
      const sel = ${JSON.stringify(selector)};
      const text = ${JSON.stringify(text)};
      const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      const deepQuery = (root, q) => {
        if (!root) return null;
        let direct = null;
        try { direct = root.querySelector ? root.querySelector(q) : null; } catch {}
        if (direct) return direct;
        let kids = [];
        try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
        for (const n of kids) { if (n.shadowRoot) { const found = deepQuery(n.shadowRoot, q); if (found) return found; } }
        return null;
      };
      const deepAll = (root, out) => {
        if (!root) return out;
        let kids = [];
        try { kids = root.querySelectorAll ? root.querySelectorAll('*') : []; } catch {}
        for (const n of kids) { out.push(n); if (n.shadowRoot) deepAll(n.shadowRoot, out); }
        return out;
      };
      let el = null;
      if (sel) el = deepQuery(document, sel);
      else if (text) {
        const wanted = norm(text);
        el = deepAll(document, []).find((n) => {
          const r = n.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) return false;
          const label = n.innerText || n.textContent || n.value || n.getAttribute('aria-label') || n.getAttribute('title') || n.getAttribute('alt') || '';
          return norm(label).includes(wanted);
        }) || null;
      }
      if (!el) return false;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      if (el.tagName === 'INPUT' && el.type === 'file' && typeof el.showPicker === 'function') el.showPicker();
      else el.click();
      return true;
    })()`, { userGesture: true });
    return Boolean(res.result && res.result.value);
  }

  const MIME_BY_EXT = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
    '.webp': 'image/webp', '.heic': 'image/heic', '.heif': 'image/heif', '.bmp': 'image/bmp',
    '.mp4': 'video/mp4', '.m4v': 'video/x-m4v', '.mov': 'video/quicktime', '.webm': 'video/webm',
    '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
    '.pdf': 'application/pdf', '.txt': 'text/plain', '.csv': 'text/csv', '.json': 'application/json',
  };

  // When a page has several file inputs (Facebook's composer has a general
  // media input plus a cover-only input), the generic "first input" pick can
  // attach the file to the wrong control. Rank inputs by how specifically
  // their accept attribute matches the files being uploaded: an exact
  // extension or MIME match beats a type wildcard (image/*), which beats none.
  function scoreAcceptForFiles(accept, files) {
    const tokens = String(accept || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
    if (!tokens.length) return 1;
    let score = 0;
    for (const file of files) {
      const ext = path.extname(file).toLowerCase();
      const mime = (MIME_BY_EXT[ext] || '').toLowerCase();
      const family = mime ? mime.split('/')[0] : '';
      let best = 0;
      for (const token of tokens) {
        if (token === ext) best = Math.max(best, 100);
        else if (mime && token === mime) best = Math.max(best, 90);
        else if (family && token === `${family}/*`) best = Math.max(best, 10);
        else if (token.startsWith('.') && ext && token === ext) best = Math.max(best, 100);
      }
      score += best;
    }
    return score;
  }

  async function fileInputNodes(tab, files = []) {
    try { await cdp(tab, 'DOM.enable'); } catch {}
    const doc = await cdp(tab, 'DOM.getDocument', { depth: -1, pierce: true });
    const root = doc && doc.root;
    if (!root) return [];
    const found = [];
    const attrOf = (node, name) => {
      const flat = node.attributes || [];
      for (let i = 0; i + 1 < flat.length; i += 2) if (flat[i] === name) return String(flat[i + 1]);
      return '';
    };
    const walk = (node) => {
      if (!node || found.length > 8) return;
      const name = String(node.nodeName || '').toLowerCase();
      if (name === 'input' && attrOf(node, 'type').toLowerCase() === 'file') {
        if (Number.isInteger(node.backendNodeId)) found.push({ id: node.backendNodeId, accept: attrOf(node, 'accept'), multiple: attrOf(node, 'multiple') !== '' });
      }
      for (const child of node.children || []) walk(child);
      for (const shadow of node.shadowRoots || []) walk(shadow);
      if (node.contentDocument) walk(node.contentDocument);
    };
    walk(root);
    if (!found.length) return [];
    const list = files && files.length ? found : found.map((f, i) => Object.assign(f, { acceptScore: 0, order: i }));
    if (files && files.length) {
      list.forEach((f, i) => { f.acceptScore = scoreAcceptForFiles(f.accept, files); f.order = i; });
      list.sort((a, b) => (b.acceptScore - a.acceptScore) || (a.order - b.order));
    }
    return list.map((f) => f.id);
  }

  async function namedFileInput(tab, selector) {
    try { await cdp(tab, 'DOM.enable'); } catch {}
    const doc = await cdp(tab, 'DOM.getDocument', { depth: 1 });
    const hit = await cdp(tab, 'DOM.querySelector', { nodeId: doc.root.nodeId, selector });
    if (!hit || !hit.nodeId) return null;
    const described = await cdp(tab, 'DOM.describeNode', { nodeId: hit.nodeId });
    const node = described && described.node;
    if (!node || String(node.nodeName || '').toLowerCase() !== 'input') return null;
    const flat = node.attributes || [];
    let type = '';
    for (let i = 0; i + 1 < flat.length; i += 2) if (flat[i] === 'type') type = String(flat[i + 1]).toLowerCase();
    if (type !== 'file' || !Number.isInteger(node.backendNodeId)) return null;
    return node.backendNodeId;
  }

  async function confirmAttached(tab, backendNodeId, files) {
    let names = [];
    try {
      const resolved = await cdp(tab, 'DOM.resolveNode', { backendNodeId });
      const objectId = resolved && resolved.object && resolved.object.objectId;
      if (objectId) {
        const read = await cdp(tab, 'Runtime.callFunctionOn', {
          objectId,
          functionDeclaration: 'function () { return this.files ? Array.from(this.files, (f) => f.name) : []; }',
          returnByValue: true,
        });
        const value = read && read.result && read.result.value;
        if (Array.isArray(value)) names = value;
      }
    } catch {}
    if (!names.length) {
      throw errorWith('NOT_ATTACHED', `None of the ${files.length} file(s) is on the file input: the page dropped them, or the input could not be read back. Pass the selector of the file input the page really uses.`);
    }
    return names;
  }

const UPLOAD_LABELS = [
  'Select video', 'Upload video', 'Add video', 'Upload', 'Browse', 'Choose file',
  'เลือกวิดีโอ', 'อัปโหลดวิดีโอ', 'เพิ่มวิดีโอ', 'อัปโหลด', 'เลือกไฟล์',
];

  async function readInputFiles(tab, backendNodeId) {
    try {
      const resolved = await cdp(tab, 'DOM.resolveNode', { backendNodeId });
      const objectId = resolved && resolved.object && resolved.object.objectId;
      if (!objectId) return [];
      const read = await cdp(tab, 'Runtime.callFunctionOn', {
        objectId,
        functionDeclaration: 'function () { return this.files ? Array.from(this.files, (f) => f.name) : []; }',
        returnByValue: true,
      });
      const value = read && read.result && read.result.value;
      return Array.isArray(value) ? value : [];
    } catch {}
    return [];
  }

  async function setFilesOnNode(tab, backendNodeId, files, attempts = 4) {
    let last = null;
    for (let i = 0; i < attempts; i += 1) {
      try {
        await cdp(tab, 'DOM.setFileInputFiles', { files, backendNodeId });
        const names = await readInputFiles(tab, backendNodeId);
        if (names.length) return names;
        last = errorWith('NOT_ATTACHED', 'The file input did not keep the files.');
      } catch (err) { last = err; }
      await sleep(200);
    }
    throw last || errorWith('NOT_ATTACHED', 'Could not attach the file.');
  }

  async function attachFiles(tab, files, preferredNodeId) {
    const seen = new Set();
    if (Number.isInteger(preferredNodeId)) seen.add(preferredNodeId);
    let last = null;
    for (let round = 0; round < 3; round += 1) {
      const nodes = await fileInputNodes(tab, files).catch(() => []);
      for (const id of nodes) seen.add(id);
      for (const id of [...seen]) {
        try {
          const names = await setFilesOnNode(tab, id, files);
          return { attached: names, backendNodeId: id };
        } catch (err) { last = err; }
      }
      await sleep(250);
    }
    throw last || errorWith('NOT_ATTACHED', `None of the ${files.length} file(s) is on the file input: the page dropped them, or the input could not be read back. Pass the selector of the file input the page really uses.`);
  }

  async function uploadFiles(args = {}) {
    const files = Array.isArray(args.files) ? args.files.filter((f) => typeof f === 'string' && f) : [];
    if (!files.length) throw errorWith('BAD_ARGS', '`files` is required.');
    const tab = resolveTab(args.tab);
    const named = typeof args.selector === 'string' && args.selector ? args.selector : null;
    const held = takePendingChooser(tab.id);
    if (held && Number.isInteger(held.backendNodeId)) {
      try {
        const attached = await attachFiles(tab, files, held.backendNodeId);
        await settleAfterAction(tab, currentUrl(tab), false);
        return Object.assign({ uploaded: files, attached: attached.attached, count: files.length, via: 'pending-chooser' }, tabSummary(tab));
      } catch {}
    }
    if (named) {
      const target = await namedFileInput(tab, named).catch(() => null);
      if (target) {
        const attached = await attachFiles(tab, files, target);
        await settleAfterAction(tab, currentUrl(tab), false);
        return Object.assign({ uploaded: files, attached: attached.attached, count: files.length, via: 'named-input' }, tabSummary(tab));
      }
    }
    const nodes = await fileInputNodes(tab, files).catch(() => []);
    if (nodes.length) {
      const attached = await attachFiles(tab, files, nodes[0]);
      await settleAfterAction(tab, currentUrl(tab), false);
      return Object.assign({ uploaded: files, attached: attached.attached, count: files.length, via: 'input' }, tabSummary(tab));
    }
    const text = typeof args.text === 'string' && args.text ? args.text : null;
    if (!named && !text) {
      throw errorWith('NO_FILE_INPUT', 'This page has no file input until its upload button is pressed. Call upload again with the `text` or `selector` of that button.');
    }
    const candidates = [];
    if (named) candidates.push({ selector: named });
    else if (text) candidates.push({ text });
    else for (const label of UPLOAD_LABELS) candidates.push({ text: label });
    return withChooserIntercept(tab, async () => {
      let chooser = takePendingChooser(tab.id);
      if (!chooser || !Number.isInteger(chooser.backendNodeId)) {
        for (const candidate of candidates) {
          const waiter = nextFileChooser(tab.id, 2500);
          waiter.catch(() => {});
          try {
            if (candidate.selector) await click({ tab: tab.id, selector: candidate.selector });
            else await click({ tab: tab.id, text: candidate.text });
          } catch {}
          chooser = await waiter.catch(() => null);
          if (chooser && Number.isInteger(chooser.backendNodeId)) break;
          chooser = null;
        }
      }
      if (!chooser || !Number.isInteger(chooser.backendNodeId)) {
        const late = await fileInputNodes(tab).catch(() => []);
        if (late.length) {
          const attached = await attachFiles(tab, files, late[0]);
          await settleAfterAction(tab, currentUrl(tab), false);
          return Object.assign({ uploaded: files, attached: attached.attached, count: files.length, via: 'input' }, tabSummary(tab));
        }
        throw errorWith('NO_FILE_CHOOSER', 'The upload control did not open a file picker. Pass the `text` of a different button on the page, or a `selector` for the file input itself.');
      }
      const attached = await attachFiles(tab, files, chooser.backendNodeId);
      await settleAfterAction(tab, currentUrl(tab), false);
      return Object.assign({ uploaded: files, attached: attached.attached, count: files.length, via: 'file-chooser' }, tabSummary(tab));
    });
  }

  /* ----------------------------------------------------------- downloads -- */

  function armDownloadWaiter(tabId, startTimeoutMs, waitMs) {
    let timer = null;
    let cancelled = false;
    let waiter = null;
    const promise = new Promise((resolve, reject) => {
      waiter = {
        waitMs,
        resolve,
        reject,
        timer: setTimeout(() => {
          const list = downloadWaiters.get(tabId) || [];
          const at = list.indexOf(waiter);
          if (at >= 0) list.splice(at, 1);
          if (!list.length) downloadWaiters.delete(tabId);
          reject(errorWith('NO_DOWNLOAD', 'The page did not start a download in time.'));
        }, startTimeoutMs),
      };
      const list = downloadWaiters.get(tabId) || [];
      list.push(waiter);
      downloadWaiters.set(tabId, list);
    });
    promise.catch(() => {});
    return {
      promise,
      cancel(reason) {
        if (cancelled) return;
        cancelled = true;
        if (waiter && waiter.timer) clearTimeout(waiter.timer);
        const list = downloadWaiters.get(tabId) || [];
        const at = list.indexOf(waiter);
        if (at >= 0) list.splice(at, 1);
        if (!list.length) downloadWaiters.delete(tabId);
        waiter.reject(reason || errorWith('NO_DOWNLOAD', 'The download was cancelled.'));
      },
    };
  }

  function handleWillDownload(event, item, wc) {
    const tab = wcToTab.get(wc);
    if (!tab) {
      try { if (event && typeof event.preventDefault === 'function') event.preventDefault(); } catch {}
      return;
    }
    const list = downloadWaiters.get(tab.id) || [];
    const waiter = list.shift();
    if (!waiter) {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      return;
    }
    if (!list.length) downloadWaiters.delete(tab.id);
    clearTimeout(waiter.timer);
    const suggested = item && typeof item.getFilename === 'function' ? item.getFilename() : 'download';
    let target = '';
    try {
      target = uniqueDownloadPath(downloadDir, fileNameOf(suggested));
      if (item && typeof item.setSavePath === 'function') item.setSavePath(target);
    } catch {}
    const donePromise = new Promise((resolve) => {
      let settled = false;
      const finish = (state) => {
        if (settled) return;
        settled = true;
        resolve(state);
      };
      try { item.once('done', (_event, state) => finish(state || 'completed')); } catch { finish('failed'); }
      setTimeout(() => finish('timeout'), waiter.waitMs);
    });
    waiter.resolve({ item, target, donePromise });
  }

  async function downloadFile(args = {}, timeoutMs = 30000) {
    const tab = resolveTab(args.tab);
    const waitMs = Math.min(Math.max(Number(args.timeoutMs) || DOWNLOAD_WAIT_DEFAULT_MS, 5000), DOWNLOAD_WAIT_MAX_MS);
    const rawUrl = typeof args.url === 'string' && args.url.trim() ? args.url.trim() : '';
    if (rawUrl) {
      let absolute;
      try { absolute = new URL(rawUrl, currentUrl(tab) || undefined).href; } catch { throw errorWith('BAD_ARGS', '`url` must be a valid address.'); }
      if (!/^https?:/i.test(absolute)) throw errorWith('BAD_ARGS', '`url` must be an http or https address.');
      const armed = armDownloadWaiter(tab.id, DOWNLOAD_START_MS, waitMs);
      try {
        if (typeof tab.wc.downloadURL !== 'function') throw errorWith('NO_DOWNLOAD', 'This browser cannot download a URL directly.');
        tab.wc.downloadURL(absolute);
      } catch (err) {
        armed.cancel(err);
        throw err;
      }
      const download = await armed.promise;
      return finishDownload(tab, download, absolute);
    }
    if (typeof args.selector !== 'string' && typeof args.text !== 'string') {
      throw errorWith('BAD_ARGS', 'Give a `url`, `selector` or `text` for the download link or button.');
    }
    const armed = armDownloadWaiter(tab.id, DOWNLOAD_START_MS, waitMs);
    try {
      await click({ tab: tab.id, selector: args.selector, text: args.text, x: args.x, y: args.y, frameId: args.frameId });
    } catch (err) {
      armed.cancel(err);
      throw err;
    }
    const download = await armed.promise;
    return finishDownload(tab, download, '');
  }

  async function finishDownload(tab, download, fallbackUrl) {
    const state = await download.donePromise;
    if (state !== 'completed') {
      throw errorWith('DOWNLOAD_FAILED', `The download ${state === 'cancelled' ? 'was cancelled' : state === 'timeout' ? 'timed out' : 'failed'}.`);
    }
    let saved = download.target;
    try {
      const fromItem = download.item && typeof download.item.getSavePath === 'function' ? download.item.getSavePath() : '';
      if (fromItem) saved = fromItem;
    } catch {}
    let bytes = 0;
    try { bytes = fs.statSync(saved).size; } catch {}
    let total = 0;
    try { total = download.item && typeof download.item.getTotalBytes === 'function' ? download.item.getTotalBytes() : bytes; } catch {}
    let url = fallbackUrl || '';
    try { if (download.item && typeof download.item.getURL === 'function') url = download.item.getURL() || url; } catch {}
    return Object.assign({
      download: { name: path.basename(saved), url, state, bytes, total: total || bytes, path: saved, via: 'downloads' },
    }, tabSummary(tab));
  }

  /* ------------------------------------------------------------ dispatch -- */

  async function call(cmd, args = {}, callOptions = {}) {
    const a = args && typeof args === 'object' ? args : {};
    const result = await (async () => {
      switch (cmd) {
        case 'open': return openUrl(a);
        case 'goto': return goToUrl(a);
        case 'tabs': return listTabs(a);
        case 'tabs-real': return listRealTabs(a);
        case 'read': return readPage(a);
        case 'snapshot': return snapshotPage(a);
        case 'screenshot': return screenshot(a);
        case 'click': return click(a);
        case 'type': return typeText(a);
        case 'fill': return fillFields(a);
        case 'key': return pressKey(a);
        case 'scroll': return scrollPage(a);
        case 'wait': return waitFor(a);
        case 'eval': return evaluate(a);
        case 'close': return closeTabs(a);
        case 'reload': return reloadTab(a);
        case 'history': return history(a);
        case 'console': return consoleLogs(a);
        case 'network': return networkLogs(a);
        case 'hover': return hover(a);
        case 'drag': return drag(a);
        case 'dialog': return answerDialog(a);
        case 'upload': return uploadFiles(a);
        case 'download': return downloadFile(a, callOptions.timeoutMs);
        default: throw errorWith('UNKNOWN_COMMAND', `The NTAPI browser has no command "${cmd}".`);
      }
    })();
    // A page dialog blocks the tab until browser_dialog answers it, so every
    // result that left one open carries it back to the model.
    return withDialog(result);
  }

  return { call, status, closeAll, openWindow, onEvent, onStatus };
}

module.exports = { createInternalBrowser };
