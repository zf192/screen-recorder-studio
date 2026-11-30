'use strict';

const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const { EventEmitter } = require('events');

const QUALITY_PRESETS = {
  high: { crf: '18', preset: 'ultrafast', gifFps: 20, gifWidth: 960 },
  medium: { crf: '23', preset: 'ultrafast', gifFps: 15, gifWidth: 800 },
  low: { crf: '28', preset: 'ultrafast', gifFps: 10, gifWidth: 640 }
};

class Recorder extends EventEmitter {
  constructor(ffmpegPath) {
    super();
    this.ffmpegPath = ffmpegPath;
    this.process = null;
    this.state = 'idle'; // idle | recording | pausing | paused | stopping
    this.baseOpts = null;
    this.segments = [];        // [{ file, duration }]
    this.totalDuration = 0;
    this._segmentDuration = 0;
    this._pendingAction = null; // 'pause' | 'stop'
    this._durationTimer = null;
  }

  _buildSegmentArgs(opts, output) {
    const q = QUALITY_PRESETS[opts.quality] || QUALITY_PRESETS.high;
    const args = ['-y', '-hide_banner', '-loglevel', 'warning', '-stats'];

    args.push('-f', 'gdigrab', '-framerate', String(opts.fps || 30), '-draw_mouse', '1');
    if (opts.mode !== 'fullscreen' && opts.region) {
      const r = opts.region;
      args.push('-offset_x', String(r.x), '-offset_y', String(r.y));
      args.push('-video_size', `${Math.floor(r.width)}x${Math.floor(r.height)}`);
    }
    args.push('-i', 'desktop');

    const audios = [];
    if (opts.microphone) {
      args.push('-f', 'dshow', '-i', `audio=${opts.microphone}`);
      audios.push(opts.microphone);
    }
    if (opts.system && opts.system !== opts.microphone) {
      args.push('-f', 'dshow', '-i', `audio=${opts.system}`);
      audios.push(opts.system);
    }

    if (audios.length === 1) {
      args.push('-map', '0:v:0', '-map', '1:a:0');
    } else if (audios.length >= 2) {
      args.push('-filter_complex', `[1:a:0][2:a:0]amix=inputs=2:duration=first:dropout_transition=2[a]`);
      args.push('-map', '0:v:0', '-map', '[a]');
    } else {
      args.push('-map', '0:v:0');
    }

    args.push(
      '-c:v', 'libx264', '-preset', q.preset, '-tune', 'zerolatency',
      '-crf', q.crf, '-pix_fmt', 'yuv420p'
    );
    if (audios.length) args.push('-c:a', 'aac', '-b:a', '128k');

    args.push(output);
    return args;
  }

  _segmentPath(index) {
    const output = this.baseOpts.output;
    const dir = path.dirname(output);
    const ext = path.extname(output) || '.mp4';
    const base = path.basename(output, ext);
    return path.join(dir, `.${base}.part${index}${ext}`);
  }

  _startSegment() {
    const file = this._segmentPath(this.segments.length);
    const args = this._buildSegmentArgs(this.baseOpts, file);
    let child;
    try {
      child = spawn(this.ffmpegPath, args, {
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true
      });
    } catch (e) {
      this.state = 'idle';
      this.emit('error', e.message);
      return;
    }

    this.process = child;
    this._segmentDuration = 0;

    child.stderr.on('data', (buf) => {
      const text = buf.toString('utf-8');
      const matches = [...text.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
      if (matches.length) {
        const m = matches[matches.length - 1];
        const sec = parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
        if (!isNaN(sec)) this._segmentDuration = sec;
      }
    });

    child.on('error', (err) => {
      this.state = 'idle';
      this.process = null;
      this._clearTimer();
      this.emit('error', err.message);
    });

    child.on('close', () => {
      this.process = null;
      const duration = this._segmentDuration;
      this.segments.push({ file, duration });
      this.totalDuration += duration;
      const action = this._pendingAction;
      this._pendingAction = null;

      if (action === 'pause') {
        this.state = 'paused';
        this.emit('paused');
      } else if (action === 'stop') {
        this._finalize();
      }
    });
  }

  start(opts) {
    if (this.state !== 'idle') return { ok: false, error: '当前已在录制中' };
    if (!this.ffmpegPath || !fs.existsSync(this.ffmpegPath)) {
      return { ok: false, error: '未找到 ffmpeg，请在设置中指定路径' };
    }
    const dir = path.dirname(opts.output);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    this.baseOpts = { ...opts };
    this.segments = [];
    this.totalDuration = 0;
    this._pendingAction = null;
    this.state = 'recording';
    this._startSegment();

    this._durationTimer = setInterval(() => {
      if (this.state === 'recording' || this.state === 'paused') {
        this.emit('duration', this.totalDuration + this._segmentDuration);
      }
    }, 500);

    this.emit('started', { file: opts.output });
    return { ok: true, file: opts.output };
  }

  pause() {
    if (this.state !== 'recording' || !this.process) return false;
    this.state = 'pausing';
    this._pendingAction = 'pause';
    try { this.process.stdin.write('q\n'); } catch (e) { /* 管道已关闭 */ }
    return true;
  }

  resume() {
    if (this.state !== 'paused') return false;
    this.state = 'recording';
    this._startSegment();
    this.emit('resumed');
    return true;
  }

  stop() {
    if (this.state === 'idle' || this.state === 'stopping') return false;
    this.state = 'stopping';

    if (this.process) {
      this._pendingAction = 'stop';
      try { this.process.stdin.write('q\n'); } catch (e) { /* 管道已关闭 */ }
      const child = this.process;
      setTimeout(() => {
        if (child && !child.killed) {
          try { child.kill(); } catch (e) { /* 已退出 */ }
        }
      }, 5000).unref();
    } else {
      // 暂停状态下没有活动进程，直接合成
      this._finalize();
    }
    return true;
  }

  getState() {
    return {
      state: this.state,
      duration: this.totalDuration + this._segmentDuration,
      file: this.baseOpts ? this.baseOpts.output : null
    };
  }

  _clearTimer() {
    if (this._durationTimer) clearInterval(this._durationTimer);
    this._durationTimer = null;
  }

  async _finalize() {
    this._clearTimer();
    const output = this.baseOpts.output;
    const dir = path.dirname(output);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const segments = this.segments.filter(s =>
      fs.existsSync(s.file) && fs.statSync(s.file).size > 0
    );

    try {
      if (segments.length === 1) {
        if (fs.existsSync(output)) fs.unlinkSync(output);
        fs.renameSync(segments[0].file, output);
      } else if (segments.length > 1) {
        const listFile = path.join(dir, `.${path.basename(output)}.concat.txt`);
        fs.writeFileSync(listFile, segments.map(s =>
          `file '${s.file.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`
        ).join('\n'), 'utf-8');
        await new Promise((resolve) => {
          const child = execFile(this.ffmpegPath,
            ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', output],
            { windowsHide: true, timeout: 120000 }, () => resolve());
          child.on('error', () => resolve());
        });
        try { fs.unlinkSync(listFile); } catch (e) { /* 忽略 */ }
        segments.forEach(s => { try { fs.unlinkSync(s.file); } catch (e) { /* 忽略 */ } });
      }
    } catch (e) {
      this.emit('error', '合成录制片段失败：' + e.message);
    }

    this.state = 'idle';
    this.process = null;
    this.emit('stopped', { code: 0, file: output, duration: this.totalDuration });
  }

  screenshot(opts) {
    return new Promise((resolve) => {
      if (!this.ffmpegPath) return resolve({ ok: false, error: '未找到 ffmpeg' });
      const dir = path.dirname(opts.output);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const args = ['-y', '-hide_banner', '-loglevel', 'error'];
      if (opts.mode !== 'fullscreen' && opts.region) {
        const r = opts.region;
        args.push('-f', 'gdigrab', '-offset_x', String(r.x), '-offset_y', String(r.y));
        args.push('-video_size', `${Math.floor(r.width)}x${Math.floor(r.height)}`, '-i', 'desktop');
      } else {
        args.push('-f', 'gdigrab', '-i', 'desktop');
      }
      args.push('-frames:v', '1', opts.output);
      const child = execFile(this.ffmpegPath, args, { windowsHide: true, timeout: 15000 }, (err) => {
        if (err && !fs.existsSync(opts.output)) return resolve({ ok: false, error: err.message });
        resolve({ ok: true, file: opts.output });
      });
      child.on('error', (e) => resolve({ ok: false, error: e.message }));
    });
  }

  convertToGif(input, output, quality) {
    return new Promise((resolve) => {
      if (!this.ffmpegPath) return resolve({ ok: false, error: '未找到 ffmpeg' });
      const q = QUALITY_PRESETS[quality] || QUALITY_PRESETS.medium;
      const vf = `fps=${q.gifFps},scale=${q.gifWidth}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=256[p];[s1][p]paletteuse=dither=bayer`;
      const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', input, '-vf', vf, '-loop', '0', output];
      const child = execFile(this.ffmpegPath, args, { windowsHide: true, timeout: 300000, maxBuffer: 10 * 1024 * 1024 }, (err) => {
        if (err && !fs.existsSync(output)) return resolve({ ok: false, error: err.message });
        resolve({ ok: true, file: output });
      });
      child.on('error', (e) => resolve({ ok: false, error: e.message }));
    });
  }
}

module.exports = { Recorder, QUALITY_PRESETS };
