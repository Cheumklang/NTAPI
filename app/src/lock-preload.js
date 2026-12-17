'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ntapiLock', {
  state: () => ipcRenderer.invoke('lock:state'),
  login: (id, password) => ipcRenderer.invoke('lock:login', { id, password }),
  create: (name, password, options = {}) =>
    ipcRenderer.invoke('lock:create', {
      name,
      password,
      passwordless: Boolean(options && options.passwordless),
    }),
  quit: () => ipcRenderer.invoke('lock:quit'),
  resize: (height) => ipcRenderer.invoke('lock:resize', { height: Number(height) }),
});
