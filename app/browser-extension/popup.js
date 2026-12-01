/**
 * Popup: hand the tab you are looking at to the agent.
 *
 * Pairing used to live here (a six-digit code typed into the app's dialog).
 * The app's on/off switch is the gate now and the bridge accepts only the
 * extension's own pinned origin, so there is nothing left to paste.
 */
'use strict';

const statusEl = document.getElementById('status');
const claimEl = document.getElementById('claim');

function setStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.className = kind || '';
}

async function refresh() {
  const reply = await chrome.runtime.sendMessage({ type: 'status' }).catch(() => null);
  if (reply && reply.connected) setStatus('Connected to NTAPI.', 'ok');
  else setStatus('Waiting for NTAPI. Is browser control on?', 'bad');
}

// Hand the active tab of this window to the agent. The worker resolves the tab
// and tells the app, which asks the user to confirm it in its own dialog.
if (claimEl) {
  claimEl.addEventListener('click', async () => {
    claimEl.disabled = true;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) {
      setStatus('No tab to hand over.', 'bad');
      claimEl.disabled = false;
      return;
    }
    await chrome.runtime.sendMessage({ type: 'claim-here', tabId: tab.id }).catch(() => {});
    setStatus('Handing this tab over — confirm it in NTAPI.');
    setTimeout(() => {
      claimEl.disabled = false;
      refresh();
    }, 900);
  });
}

refresh();
