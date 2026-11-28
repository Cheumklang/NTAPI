/**
 * The reading column can be widened from a handle on its right edge.
 *
 * Drags the real handle in the real renderer: the column must grow on both sides
 * (stay centred), stop at the main pane's edges, survive a reload via
 * localStorage, and return to the default on double-click.
 *
 * Run: electron --no-sandbox scripts/check-read-resize.js
 */
'use strict';

const { app, BrowserWindow } = require('electron');
const path = require('node:path');

let failures = 0;
function check(name, ok, extra) {
  const tail = extra === undefined ? '' : ` — ${JSON.stringify(extra)}`;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${tail}`);
  if (!ok) failures += 1;
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1600, height: 900, show: false,
    webPreferences: { preload: path.join(__dirname, '..', 'src', 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  const load = async () => {
    await win.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
    await new Promise((r) => setTimeout(r, 800));
  };
  const js = (s) => win.webContents.executeJavaScript(s);
  const measure = () => js(`(() => {
    const m = document.getElementById('main').getBoundingClientRect();
    const b = document.querySelector('.composer-box').getBoundingClientRect();
    const h = document.querySelector('.read-resize').getBoundingClientRect();
    return { mL: m.left, mR: m.right, bL: b.left, bR: b.right, bW: b.width, hX: h.left + h.width / 2, hTop: h.top, hH: h.height };
  })()`);
  const drag = async (fromX, y, toX) => {
    const send = (type, x) => win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
    send('mouseMove', fromX); send('mouseDown', fromX);
    for (let i = 1; i <= 8; i++) { send('mouseMove', fromX + (toX - fromX) * i / 8); await new Promise((r) => setTimeout(r, 20)); }
    send('mouseUp', toX);
    await new Promise((r) => setTimeout(r, 150));
  };

  await load();
  await js(`localStorage.removeItem('ntapi.readWidth')`);
  await load();
  const a = await measure();
  check('handle sits on the column right edge', Math.abs(a.hX - a.bR) < 3, a);
  const y = a.hTop + a.hH / 2;
  const centre = (a.mL + a.mR) / 2;

  await drag(a.hX, y, a.hX + 150);
  const b = await measure();
  check('column grew', b.bW > a.bW + 200, { before: a.bW, after: b.bW });
  check('column stays centred', Math.abs((b.bL + b.bR) / 2 - centre) < 2, b);
  check('handle follows the edge', Math.abs(b.hX - b.bR) < 3, b);

  await drag(b.hX, y, a.mR + 300);
  const c = await measure();
  check('max: left stops at the sidebar edge', c.bL >= c.mL - 1 && c.bL - c.mL < 40, c);
  check('max: right stops at the window edge', c.bR <= c.mR + 1, c);

  await drag(c.hX, y, centre + 10);
  const d = await measure();
  check('min width holds', d.bW >= 430, d);

  await drag(d.hX, y, centre + 500);
  const saved = await js(`localStorage.getItem('ntapi.readWidth')`);
  await load();
  const e = await measure();
  check('width survives reload', Number(saved) > 0 && Math.abs(e.bW - Number(saved)) < 2, { saved, w: e.bW });

  const send = (type, n) => win.webContents.sendInputEvent({ type, x: Math.round(e.hX), y: Math.round(y), button: 'left', clickCount: n });
  send('mouseDown', 1); send('mouseUp', 1); send('mouseDown', 2); send('mouseUp', 2);
  await new Promise((r) => setTimeout(r, 200));
  const f = await measure();
  const left = await js(`localStorage.getItem('ntapi.readWidth')`);
  check('double-click resets', Math.abs(f.bW - a.bW) < 2 && left === null, { w: f.bW, def: a.bW, left });

  await js(`localStorage.removeItem('ntapi.readWidth')`);
  console.log(failures ? `\n${failures} FAILED` : '\nall passed');
  app.exit(failures ? 1 : 0);
});
