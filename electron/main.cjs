const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

// Keep Chromium's default GPU policy. Forcing zero-copy/rasterization bypassed
// driver fallbacks on machines that do not support these paths reliably.
let mainWindow = null;
let logPath;
function log(event, details = {}) {
  try {
    logPath ||= path.join(app.getPath('userData'), 'diagnostics.log');
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 2 * 1024 * 1024) {
      fs.renameSync(logPath, `${logPath}.previous`);
    }
    fs.appendFileSync(logPath, `${new Date().toISOString()} ${event} ${JSON.stringify(details)}\n`);
  } catch (error) { console.error('Diagnostic log failed:', error); }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1600, height: 900, fullscreenable: true, autoHideMenuBar: true,
    backgroundColor: '#0b0805', title: 'Свод Тысячи Полок — Лиминальная Библиотека',
    webPreferences: {
      contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  // Retain a strong reference for the full lifetime of the native window.
  mainWindow = win;
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  win.webContents.on('render-process-gone', async (_event, details) => {
    log('render-process-gone', details);
    if (win.isDestroyed()) return;
    const result = await dialog.showMessageBox(win, {
      type: 'error', title: 'Игра остановлена',
      message: 'Процесс игры неожиданно завершился.',
      detail: `Причина: ${details.reason} (${details.exitCode}).\nЖурнал: ${logPath}\nМожно перезапустить игру; текущий прогресс будет сброшен.`,
      buttons: ['Перезапустить', 'Закрыть'], defaultId: 0, cancelId: 1,
    });
    if (win.isDestroyed()) return;
    if (result.response === 0) win.reload(); else win.close();
  });
  win.webContents.on('did-fail-load', (_event, code, description) => log('load-failed', {code, description}));
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

ipcMain.on('game-diagnostic', (event, payload) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || typeof payload !== 'string') return;
  log('renderer', {message: payload.slice(0, 4096)});
});
app.on('child-process-gone', (_event, details) => log('child-process-gone', details));
app.whenReady().then(() => {
  log('startup', {version: app.getVersion(), platform: process.platform});
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
