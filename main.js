'use strict';

const { app, BrowserWindow, ipcMain, globalShortcut, dialog, shell, screen } = require('electron');
const path = require('path');
const fs = require('fs');

const { ConfigStore } = require('./src/config');
const { findFFmpeg, listAudioDevices, getDisplays } = require('./src/devices');
const { Recorder } = require('./src/recorder');

let config;
let recorder;
let mainWindow = null;
let regionWindow = null;
let regionResolve = null;
let ffmpegPath = null;
let failedShortcuts = [];
let lastRecordInfo = null;

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function outputPath(ext) {
  let dir = config.get('outputDir');
  if (!dir || !fs.existsSync(dir)) {
    dir = path.join(app.getPath('userData'), 'Recordings');
    fs.mkdirSync(dir, { recursive: true });
    config.set('outputDir', dir);
  }
  return path.join(dir, `${ext === 'png' ? '截图' : '录屏'}_${timestamp()}.${ext}`);
}

function notify(channel, payload) {
  if (mainWindow && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

/* ---------------- 录制动作（快捷键与界面共用） ---------------- */

async function doStart() {
  const c = config.get();
  const targetFormat = c.format || 'mp4';
  const file = outputPath(targetFormat === 'gif' ? 'mp4' : targetFormat);
  const result = recorder.start({
    output: file,
    fps: c.fps || 30,
    quality: c.quality,
    mode: c.captureMode,
    region: (c.captureMode === 'region' || c.captureMode === 'display') ? c.region : null,
    microphone: c.audio && c.audio.microphone,
    system: c.audio && c.audio.system
  });
  if (result.ok) {
    lastRecordInfo = { file, targetFormat, startedAt: Date.now() };
    notify('record-started', { file, targetFormat, state: 'recording' });
  }
  return result;
}

function doStop() {
  const s = recorder.getState().state;
  if (s === 'idle' || s === 'stopping') return { ok: false, error: '当前没有正在进行的录制' };
  notify('record:state', { state: 'stopping' });
  return { ok: recorder.stop() };
}

function doPause() {
  const s = recorder.getState().state;
  if (s === 'recording') {
    const ok = recorder.pause();
    // 立即反馈，无需等待 ffmpeg 片段进程结束
    notify('record:state', { state: 'paused' });
    return { ok, state: 'paused' };
  }
  if (s === 'paused') {
    const ok = recorder.resume();
    notify('record:state', { state: 'recording' });
    return { ok, state: 'recording' };
  }
  return { ok: false, error: '当前没有正在进行的录制' };
}

async function doScreenshot() {
  const c = config.get();
  const file = outputPath('png');
  const result = await recorder.screenshot({
    output: file,
    mode: c.captureMode,
    region: (c.captureMode === 'region' || c.captureMode === 'display') ? c.region : null
  });
  if (result.ok) {
    config.addHistory({ type: 'screenshot', file, size: fs.statSync(file).size, createdAt: Date.now() });
    notify('screenshot-done', { file });
  }
  return result;
}

async function handleHotkey(action) {
  if (action === 'start') {
    const s = recorder.getState().state;
    if (s === 'idle') return doStart();
    return { ok: false, error: '已在录制中' };
  }
  if (action === 'stop') return doStop();
  if (action === 'pause') return doPause();
  if (action === 'screenshot') return doScreenshot();
}

/* ---------------- 快捷键注册 ---------------- */

function registerShortcuts() {
  globalShortcut.unregisterAll();
  failedShortcuts = [];
  const sc = config.get('shortcuts') || {};
  for (const [action, accelerator] of Object.entries(sc)) {
    if (!accelerator) continue;
    try {
      const ok = globalShortcut.register(accelerator, () => handleHotkey(action));
      if (!ok) failedShortcuts.push(accelerator);
    } catch (e) {
      failedShortcuts.push(accelerator);
    }
  }
  return failedShortcuts;
}

/* ---------------- 区域选择窗口 ---------------- */

function openRegionSelector() {
  return new Promise((resolve) => {
    const display = screen.getPrimaryDisplay();
    regionResolve = resolve;
    regionWindow = new BrowserWindow({
      x: display.bounds.x, y: display.bounds.y,
      width: display.bounds.width, height: display.bounds.height,
      transparent: true, frame: false, fullscreen: true,
      alwaysOnTop: true, skipTaskbar: true, resizable: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    });
    regionWindow.loadFile(path.join(__dirname, 'renderer', 'region.html'));
    regionWindow.on('closed', () => {
      regionWindow = null;
      if (regionResolve) {
        regionResolve(null);
        regionResolve = null;
      }
    });
  });
}

/* ---------------- 主窗口 ---------------- */

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 940,
    minHeight: 620,
    frame: false,
    backgroundColor: '#0d1017',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
}

/* ---------------- IPC ---------------- */

function setupIPC() {
  ipcMain.handle('config:get', () => config.get());
  ipcMain.handle('config:patch', async (e, obj) => {
    config.patch(obj);
    if (obj.shortcuts) registerShortcuts();
    return { ok: true, failed: failedShortcuts };
  });
  ipcMain.handle('config:reset', () => {
    config.reset();
    registerShortcuts();
    return config.get();
  });

  ipcMain.handle('env:get', async () => {
    const audio = await listAudioDevices(ffmpegPath);
    return {
      ffmpeg: ffmpegPath,
      audio,
      displays: getDisplays(),
      outputDir: config.get('outputDir'),
      failedShortcuts
    };
  });

  ipcMain.handle('ffmpeg:set-path', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择 ffmpeg.exe',
      filters: [{ name: 'ffmpeg', extensions: ['exe'] }],
      properties: ['openFile']
    });
    if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    const candidate = res.filePaths[0];
    const found = findFFmpeg(candidate);
    if (!found) return { ok: false, error: '该文件不是有效的 ffmpeg 可执行文件' };
    ffmpegPath = found;
    config.set('ffmpegPath', found);
    recorder.ffmpegPath = found;
    return { ok: true, path: found };
  });

  ipcMain.handle('ffmpeg:auto-detect', () => {
    ffmpegPath = findFFmpeg('');
    config.set('ffmpegPath', ffmpegPath || '');
    if (recorder) recorder.ffmpegPath = ffmpegPath;
    return { ok: !!ffmpegPath, path: ffmpegPath };
  });

  ipcMain.handle('record:start', doStart);
  ipcMain.handle('record:stop', doStop);
  ipcMain.handle('record:pause', doPause);
  ipcMain.handle('record:state', () => recorder.getState());
  ipcMain.handle('screenshot:take', doScreenshot);
  ipcMain.handle('region:select', openRegionSelector);

  ipcMain.handle('file:show', (e, file) => {
    if (file && fs.existsSync(file)) shell.showItemInFolder(file);
  });
  ipcMain.handle('file:open', (e, file) => {
    if (file && fs.existsSync(file)) shell.openPath(file);
  });
  ipcMain.handle('file:open-dir', (e, dir) => {
    if (dir && fs.existsSync(dir)) shell.openPath(dir);
  });
  ipcMain.handle('file:delete', async (e, file) => {
    if (!file || !path.isAbsolute(file)) return { ok: false, error: '无效的文件路径' };
    // 只允许删除保存目录内的文件，避免误删
    const outputDir = path.resolve(config.get('outputDir') || '');
    const target = path.resolve(file);
    if (outputDir && !target.startsWith(outputDir + path.sep)) {
      return { ok: false, error: '只能删除保存目录内的文件' };
    }
    const removeRecord = () => {
      config.patch({ history: config.get('history').filter(h => h.file !== file) });
    };
    // 文件已被用户手动删除：直接清理记录，无需移入回收站
    if (!fs.existsSync(target)) {
      removeRecord();
      return { ok: true, alreadyGone: true };
    }
    try {
      await shell.trashItem(target);
      removeRecord();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: '删除失败：' + err.message };
    }
  });

  // 清理历史中已不存在的文件（例如用户在文件夹里手动删除）
  ipcMain.handle('history:sync', () => {
    const history = config.get('history') || [];
    const valid = history.filter(h => h.file && fs.existsSync(h.file));
    if (valid.length !== history.length) config.patch({ history: valid });
    return { removed: history.length - valid.length, history: valid };
  });

  ipcMain.handle('file:select-dir', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择保存位置',
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || !res.filePaths.length) return null;
    const dir = res.filePaths[0];
    config.set('outputDir', dir);
    return dir;
  });

  ipcMain.on('region:done', (e, rect) => {
    if (regionResolve) {
      regionResolve(rect);
      regionResolve = null;
    }
    if (regionWindow) regionWindow.close();
  });
  ipcMain.on('region:cancel', () => {
    if (regionResolve) { regionResolve(null); regionResolve = null; }
    if (regionWindow) regionWindow.close();
  });

  ipcMain.on('window:minimize', () => mainWindow && mainWindow.minimize());
  ipcMain.on('window:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on('window:close', () => mainWindow && mainWindow.close());
}

/* ---------------- 录制事件 ---------------- */

function setupRecorderEvents() {
  recorder.on('duration', (d) => notify('record:duration', d));
  recorder.on('error', (msg) => notify('record:error', msg));

  recorder.on('stopped', async ({ code, file, duration }) => {
    if (!file) return;
    // 立即让 UI 回到就绪，转换在后台进行
    notify('record:state', { state: 'idle' });
    let finalFile = file;
    let type = 'video';
    const targetFormat = lastRecordInfo && lastRecordInfo.targetFormat === 'gif' ? 'gif' : config.get('format');

    if (targetFormat === 'gif') {
      const gifFile = file.replace(/\.mp4$/i, '.gif');
      notify('conversion:progress', '正在生成 GIF…');
      const res = await recorder.convertToGif(file, gifFile, config.get('quality'));
      if (res.ok) {
        try { fs.unlinkSync(file); } catch (e) { /* 忽略 */ }
        finalFile = gifFile;
        type = 'gif';
      } else {
        type = 'video';
        notify('record:error', 'GIF 转换失败，已保留 MP4 文件');
      }
    }

    let size = 0;
    try { size = fs.statSync(finalFile).size; } catch (e) { /* 文件可能尚未写入完成 */ }
    config.addHistory({ type, file: finalFile, size, duration, createdAt: Date.now() });
    lastRecordInfo = null;
    notify('record:finished', { file: finalFile, type, duration, size });
  });
}

/* ---------------- 应用生命周期 ---------------- */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    config = new ConfigStore(app.getPath('userData'));
    if (!config.get('outputDir')) {
      const dir = path.join(app.getPath('userData'), 'Recordings');
      fs.mkdirSync(dir, { recursive: true });
      config.set('outputDir', dir);
    }
    ffmpegPath = findFFmpeg(config.get('ffmpegPath'));
    if (ffmpegPath && ffmpegPath !== config.get('ffmpegPath')) config.set('ffmpegPath', ffmpegPath);

    recorder = new Recorder(ffmpegPath);
    setupRecorderEvents();
    setupIPC();
    createWindow();
    registerShortcuts();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    if (recorder && recorder.getState().state !== 'idle') recorder.stop();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
