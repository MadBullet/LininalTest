const { ipcRenderer, contextBridge } = require('electron');
contextBridge.exposeInMainWorld('coop', {
  send: payload => ipcRenderer.send('coop:send', payload),
  request: request => ipcRenderer.invoke('coop:request', request),
  onEvent: listener => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on('coop:event', handler);
    return () => ipcRenderer.removeListener('coop:event', handler);
  },
});
// No Node API or general-purpose IPC bridge is exposed to game code.
window.addEventListener('error', (event) => {
  ipcRenderer.send('game-diagnostic', `error: ${event.message}\n${event.error?.stack || ''}`);
});
window.addEventListener('unhandledrejection', (event) => {
  ipcRenderer.send('game-diagnostic', `unhandledrejection: ${event.reason?.stack || String(event.reason)}`);
});
window.addEventListener('DOMContentLoaded', () => {
  document.addEventListener('webglcontextlost', () => {
    ipcRenderer.send('game-diagnostic', 'WebGL context lost');
  }, true);
});
