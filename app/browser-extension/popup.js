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
  if (!reply) setStatus('The extension could not check its connection. Reopen this popup to retry.', 'bad');
  else if (reply.connected) setStatus('Connected to the NTAPI browser bridge.', 'ok');
  else setStatus('Disconnected. Open NTAPI and enable browser control, then check again.', 'bad');
}

refresh();
