const { app, BrowserWindow } = require('electron');
const path = require('path');

// Force maximum discrete GPU performance & uncapped shader precision
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');

function createWindow() {
  const win = new BrowserWindow({
    width: 1600,
    height: 900,
    fullscreenable: true,
    autoHideMenuBar: true,
    backgroundColor: '#0b0805',
    title: 'Свод Тысячи Полок — Лиминальная Библиотека',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
