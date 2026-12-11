/**
 * Tool rows lead with a shape, not an emoji: `bash` is a prompt, `read` is a
 * page, `edit` is a pencil. What has to hold:
 *
 *   1. No emoji and no font glyph anywhere in a mark — an emoji draws a
 *      different picture per platform and ignores `currentColor`.
 *   2. Every tool the app can call maps to a mark of its own, and the common
 *      ones are told apart by shape (`bash` ≠ `read` ≠ `edit`).
 *   3. An id nobody knows still produces valid markup, so one MCP tool cannot
 *      leave a hole in the transcript.
 *   4. Both rows that show a tool name actually use it (wired, not dead code).
 *
 * Run: node scripts/selftest-tool-icons.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { toolIconSvg, toolIconKey, TOOL_ICONS } = require('../src/renderer/tool-icons.js');

let failures = 0;
function check(name, ok, detail) {
  if (ok) {
    console.log(`PASS ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL ${name}${detail === undefined ? '' : ` — ${detail}`}`);
  }
}

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
const NAMED = ['bash', 'read', 'write', 'edit', 'grep', 'find', 'ls', 'todo', 'web_search', 'docs_lookup', 'provider_call', 'generate_image', 'look_at_image', 'ntfy_send', 'web_fetch', 'read_pdf', 'agent_list', 'agent_message'];

check('every named tool has a mark', NAMED.every((n) => TOOL_ICONS[n]), NAMED.filter((n) => !TOOL_ICONS[n]).join(','));
check('no mark contains an emoji', !EMOJI.test(Object.values(TOOL_ICONS).join(' ')));
check('every mark is a stroke path', Object.values(TOOL_ICONS).every((d) => /^M/.test(d) && d.length > 3));

const shapes = NAMED.map((n) => TOOL_ICONS[n]);
check('the file tools are told apart by shape', new Set(shapes).size === NAMED.length, `${new Set(shapes).size}/${NAMED.length}`);

check('bash is a prompt', toolIconKey('bash') === 'bash');
check('a family name falls back to its root', toolIconKey('browser_click') === 'browser' && toolIconKey('system_keys') === 'system');
check('an MCP id falls back to the tool it names', toolIconKey('myserver__grep') === 'grep', toolIconKey('myserver__grep'));
check('an unknown id still gets the default', toolIconKey('something-new') === 'default', toolIconKey('something-new'));

const svg = toolIconSvg('bash');
check('the mark is an inline svg', /^<svg class="tool-icon" viewBox="0 0 24 24"/.test(svg), svg.slice(0, 60));
check('the mark takes the text colour', svg.includes('stroke="currentColor"'));
check('the mark is hidden from a screen reader, the name is not', svg.includes('aria-hidden="true"') && !svg.includes('bash'));
check('an unknown tool still renders', /<svg[^>]*><path d="M12 12h\.01"\/><\/svg>$/.test(toolIconSvg('mcp__never-heard-of-it')));

const renderer = path.join(__dirname, '..', 'src', 'renderer');
const app = fs.readFileSync(path.join(renderer, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(renderer, 'index.html'), 'utf8');
check('the tool card draws the mark', /tool-head">\s*\$\{FPToolIcon\.icon\(name\)\}/.test(app));
check('the newest-tool line draws the mark', /innerHTML: FPToolIcon\.icon\(latestName\)/.test(app));
check('the script is loaded before app.js', html.indexOf('tool-icons.js') > 0 && html.indexOf('tool-icons.js') < html.indexOf('src="app.js"'));

const css = fs.readFileSync(path.join(renderer, 'styles.css'), 'utf8');
check('the mark has a size', /\.tool-icon\s*\{[^}]*width:\s*15px/.test(css));

console.log(failures === 0 ? '\nAll tool-icon checks passed.' : `\n${failures} tool-icon check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
