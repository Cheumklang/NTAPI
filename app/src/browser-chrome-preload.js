/**
 * Preload for the address-bar toolbar at the top of each NTAPI browser window.
 *
 * The toolbar is a local data: page with no network access of its own. It is
 * only allowed to send the four navigation actions back to the main process,
 * and to receive the current URL/title/loading state; the page being visited
 * never sees this bridge because it runs in a separate WebContentsView.
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ntapiChrome', {
  action: (payload) => {
    if (!payload || typeof payload !== 'object') return;
    ipcRenderer.send('ntapi-browser-toolbar', payload);
  },
  onState: (fn) => {
    if (typeof fn !== 'function') return;
    ipcRenderer.on('ntapi-browser-state', (_event, state) => {
      if (state && typeof state === 'object') fn(state);
    });
  },
});
