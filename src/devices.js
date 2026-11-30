'use strict';

const { execFile, execSync } = require('child_process');
const fs = require('fs');

/** 查找 ffmpeg 可执行文件 */
function findFFmpeg(configuredPath) {
  const candidates = [];
  if (configuredPath) candidates.push(configuredPath);
  candidates.push('ffmpeg');
  for (const p of [
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
    'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe',
    'C:\\tools\\ffmpeg\\bin\\ffmpeg.exe'
  ]) candidates.push(p);

  for (const c of candidates) {
    try {
      if (c !== 'ffmpeg' && !fs.existsSync(c)) continue;
      const cmd = c === 'ffmpeg' ? 'where ffmpeg' : `"${c}"`;
      const out = execSync(c === 'ffmpeg' ? 'where ffmpeg' : `"${c}" -version`, {
        encoding: 'utf-8',
        windowsHide: true,
        timeout: 5000
      });
      if (c === 'ffmpeg') {
        const first = out.split(/\r?\n/)[0].trim();
        if (first && fs.existsSync(first)) return first;
      } else {
        return c;
      }
    } catch (e) { /* 继续尝试下一个候选 */ }
  }
  return null;
}

/** 枚举 dshow 音频输入设备 */
function listAudioDevices(ffmpegPath) {
  return new Promise((resolve) => {
    const devices = [];
    if (!ffmpegPath) return resolve(devices);
    const child = execFile(
      ffmpegPath,
      ['-hide_banner', '-f', 'dshow', '-list_devices', 'true', '-i', 'dummy'],
      { windowsHide: true, timeout: 10000 },
      (err, stdout, stderr) => {
        const text = (stderr || '') + '\n' + (stdout || '');
        const lines = text.split(/\r?\n/);
        let inAudioSection = false;
        for (const line of lines) {
          if (/video devices/i.test(line)) { inAudioSection = false; continue; }
          if (/audio devices/i.test(line)) { inAudioSection = true; continue; }
          if (inAudioSection) {
            const m = line.match(/]"\s*(.+)"\s*\(audio\)/);
            if (m) devices.push(m[1].trim());
          }
        }
        resolve(devices);
      }
    );
    child.on('error', () => resolve(devices));
  });
}

/** 获取显示器信息 */
function getDisplays() {
  const { screen } = require('electron');
  return screen.getAllDisplays().map((d, i) => ({
    id: i,
    width: d.size.width,
    height: d.size.height,
    x: d.bounds.x,
    y: d.bounds.y,
    primary: d.primary,
    label: `显示器 ${i + 1} - ${d.size.width}×${d.size.height}${d.primary ? ' (主)' : ''}`
  }));
}

module.exports = { findFFmpeg, listAudioDevices, getDisplays };
