'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const VALID_EVENTS = [
  'record:started', 'record:stopped', 'record:finished', 'record:state',
  'record:duration', 'record:error', 'screenshot-done', 'conversion:progress'
];

contextBridge.exposeInMainWorld('api', {
  config: {
    get: () => ipcRenderer.invoke('config:get'),
    patch: (obj) => ipcRenderer.invoke('config:patch', obj),
    reset: () => ipcRenderer.invoke('config:reset')
  },
  env: {
    get: () => ipcRenderer.invoke('env:get')
  },
  ffmpeg: {
    setPath: () => ipcRenderer.invoke('ffmpeg:set-path'),
    autoDetect: () => ipcRenderer.invoke('ffmpeg:auto-detect')
  },
  record: {
    start: () => ipcRenderer.invoke('record:start'),
    stop: () => ipcRenderer.invoke('record:stop'),
    pause: () => ipcRenderer.invoke('record:pause'),
    state: () => ipcRenderer.invoke('record:state')
  },
  screenshot: {
    take: () => ipcRenderer.invoke('screenshot:take')
  },
  region: {
    select: () => ipcRenderer.invoke('region:select'),
    done: (rect) => ipcRenderer.send('region:done', rect),
    cancel: () => ipcRenderer.send('region:cancel')
  },
  file: {
    show: (file) => ipcRenderer.invoke('file:show', file),
    open: (file) => ipcRenderer.invoke('file:open', file),
    openDir: (dir) => ipcRenderer.invoke('file:open-dir', dir),
    selectDir: () => ipcRenderer.invoke('file:select-dir'),
    remove: (file) => ipcRenderer.invoke('file:delete', file),
    syncHistory: () => ipcRenderer.invoke('history:sync')
  },
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    maximize: () => ipcRenderer.send('window:maximize'),
    close: () => ipcRenderer.send('window:close')
  },
  on: (channel, cb) => {
    if (!VALID_EVENTS.includes(channel)) return;
    ipcRenderer.on(channel, (event, ...args) => cb(...args));
  }
});
