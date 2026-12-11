/**
 * One mark per tool, for the tool cards and the "what is it doing now" line.
 *
 * A tool name is code, not prose: `bash` and `read` are told apart by shape far
 * faster than by reading a monospace word, so each row leads with a 24×24
 * stroke path drawn in `currentColor`. No emoji — an emoji renders as a
 * different picture on every platform and cannot take the theme colour.
 *
 * Dependency-free and CSP-safe: a classic script loaded before app.js that
 * exposes pure functions and touches no DOM. Loadable from Node so the map can
 * be tested without Electron (scripts/selftest-tool-icons.js).
 */
(function (root) {
  'use strict';

  // Every id /mcp, /skill and the built-in toolset can send, plus the prefixes
  // that name a family (`browser_click`, `system_keys`).
  const TOOL_ICONS = {
    bash: 'M4 17l6-6-6-6M12 19h8',
    read: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4',
    write: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M12 12v6M9 15h6',
    edit: 'M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z',
    grep: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35',
    find: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM14 12l2.5 2.5M15.5 12a2.5 2.5 0 1 0-3.6 3.6',
    ls: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    glob: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM14 12l2.5 2.5M15.5 12a2.5 2.5 0 1 0-3.6 3.6',
    todo: 'M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17M11 6h9M11 12h9M11 18h9',
    web_search: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M3 12h18M12 3c2.5 2.6 3.9 5.7 3.9 9s-1.4 6.4-3.9 9c-2.5-2.6-3.9-5.7-3.9-9S9.5 5.6 12 3z',
    docs_lookup: 'M4 4h7a3 3 0 0 1 3 3v13a3 3 0 0 0-3-3H4zM20 4h-7a3 3 0 0 0-3 3v13a3 3 0 0 1 3-3h7z',
    web_fetch: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 8v7m-3-3 3 3 3-3',
    read_pdf: 'M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 16h6M9 10h2',
    agent_list: 'M4 6h4v4H4zM16 6h4v4h-4zM10 14h4v4h-4zM8 8h8M12 12v2',
    agent_message: 'M4 5h16v11H9l-4 3v-3H4zM8 9h8M8 12h5',
    provider_call: 'M12 3l1.7 4.6L18 9.3l-4.3 1.7L12 15.6l-1.7-4.6L6 9.3l4.3-1.7zM18 16l.9 2.1 2.1.9-2.1.9L18 22l-.9-2.1-2.1-.9 2.1-.9z',
    generate_image: 'M3 5h18v14H3zM8.5 11a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 16l-5-5-4 4-2-2-5 5',
    look_at_image:
      'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    ntfy_send: 'M18 9a6 6 0 1 0-12 0c0 6-2 7-2 7h16s-2-1-2-7M10.5 20a2 2 0 0 0 3 0',
    // A family root: `browser_*` is the user's own Chrome, `system_*` the desktop.
    browser: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M3 12h18M12 3c2.5 2.6 3.9 5.7 3.9 9s-1.4 6.4-3.9 9c-2.5-2.6-3.9-5.7-3.9-9S9.5 5.6 12 3z',
    system: 'M3 5h18v11H3zM8 20h8M12 16v4',
    // Not a tool anyone chose: an unknown id still gets a row that lines up.
    default: 'M12 12h.01',
  };

  /** `browser_click` → `browser`, `system_keys` → `system`, else the whole name. */
  function toolIconKey(name) {
    const id = String(name || '').trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(TOOL_ICONS, id)) return id;
    const family = id.replace(/[_-].*$/, '');
    if (Object.prototype.hasOwnProperty.call(TOOL_ICONS, family)) return family;
    // MCP servers arrive as `server__tool`, skills as `skill:name`.
    const tail = id.split(/[^a-z0-9]+/).filter(Boolean).pop();
    return tail && Object.prototype.hasOwnProperty.call(TOOL_ICONS, tail) ? tail : 'default';
  }

  /** Ready-to-insert markup; the path is static, the name is not in here. */
  function toolIconSvg(name, className) {
    const d = TOOL_ICONS[toolIconKey(name)];
    return (
      `<svg class="${className || 'tool-icon'}" viewBox="0 0 24 24" fill="none" stroke="currentColor"` +
      ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      `<path d="${d}"/></svg>`
    );
  }

  root.FPToolIcon = { icon: toolIconSvg, key: toolIconKey, paths: TOOL_ICONS };
  if (typeof module === 'object' && module.exports) {
    module.exports = { toolIconSvg, toolIconKey, TOOL_ICONS };
  }
})(typeof window !== 'undefined' ? window : globalThis);
