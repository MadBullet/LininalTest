const { ipcRenderer } = require('electron');
// Diagnostics only: no Node API or general-purpose IPC bridge is exposed to game code.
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
