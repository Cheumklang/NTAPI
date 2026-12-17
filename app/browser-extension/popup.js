/**
 * Popup: shows whether browser control is on.
 */
'use strict';

const statusEl = document.getElementById('status');

function setStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.className = kind || '';
}

async function refresh() {
  const reply = await chrome.runtime.sendMessage({ type: 'status' }).catch(() => null);
  if (reply && reply.connected) setStatus('Browser control is on.', 'ok');
  else setStatus('Browser control is off.', 'bad');
}

refresh();
