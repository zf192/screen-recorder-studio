'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_CONFIG = {
  shortcuts: {
    start: 'Ctrl+Alt+S',
    stop: 'Ctrl+Alt+E',
    pause: 'Ctrl+Alt+P',
    screenshot: 'Ctrl+Alt+G'
  },
  ffmpegPath: '',
  outputDir: '', // 运行时由 main 设置为 userData/Recordings
  fps: 30,
  format: 'mp4',
  quality: 'high', // high | medium | low
  captureMode: 'fullscreen',
  region: { x: 0, y: 0, width: 0, height: 0 },
  audio: {
    microphone: '',
    system: ''
  },
  history: []
};

class ConfigStore {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'config.json');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    this.data = this._load();
  }

  _load() {
    try {
      if (!fs.existsSync(this.file)) return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf-8'));
      return this._merge(JSON.parse(JSON.stringify(DEFAULT_CONFIG)), raw);
    } catch (e) {
      return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    }
  }

  _merge(base, extra) {
    for (const key of Object.keys(extra)) {
      if (extra[key] && typeof extra[key] === 'object' && !Array.isArray(extra[key])) {
        base[key] = this._merge(base[key] || {}, extra[key]);
      } else {
        base[key] = extra[key];
      }
    }
    return base;
  }

  get(key) {
    return key ? this.data[key] : this.data;
  }

  set(key, value) {
    this.data[key] = value;
    this.save();
  }

  patch(obj) {
    this.data = this._merge(this.data, obj);
    this.save();
  }

  save() {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf-8');
    } catch (e) {
      console.error('[config] save failed:', e.message);
    }
  }

  reset() {
    this.data = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    this.save();
  }

  addHistory(item) {
    this.data.history.unshift(item);
    this.data.history = this.data.history.slice(0, 30);
    this.save();
  }
}

module.exports = { ConfigStore, DEFAULT_CONFIG };
