'use strict';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

let cfg = null;
let env = null;
let recordState = 'idle';
let listeningAction = null;

/* ---------------- 工具函数 ---------------- */

function toast(msg, type = '') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `toast show ${type}`;
  clearTimeout(el._timer);
  el._timer = setTimeout(() => { el.className = 'toast'; }, 3000);
}

function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const p = (n) => String(n).padStart(2, '0');
  return `${p(Math.floor(sec / 3600))}:${p(Math.floor(sec / 60) % 60)}:${p(sec % 60)}`;
}

function fmtSize(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 3);
  return `${(bytes / Math.pow(1024, i)).toFixed(i ? 1 : 0)} ${units[i]}`;
}

function fmtDate(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function basename(p) {
  return (p || '').split(/[\\/]/).pop();
}

async function patchCfg(obj) {
  const res = await api.config.patch(obj);
  cfg = await api.config.get();
  return res;
}

function acceleratorFromEvent(e) {
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return null;
  const parts = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Super');
  const map = {
    ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
    Escape: 'Esc', Control: 'Ctrl', Meta: 'Super'
  };
  let key = map[e.key] || e.key.toUpperCase();
  parts.push(key);
  return parts.join('+');
}

/* ---------------- 初始化 ---------------- */

async function init() {
  cfg = await api.config.get();
  env = await api.env.get();
  for (const a of ['start', 'stop', 'pause', 'screenshot']) pendingShortcuts[a] = cfg.shortcuts[a] || '';
  fillUI();
  bindEvents();
  bindServerEvents();
  updateState();
  refreshHistory();
  await api.record.state().then(updateState);
}

function fillUI() {
  // 引擎状态
  const chip = $('#engine-chip');
  if (env.ffmpeg) {
    chip.className = 'status-chip ok';
    $('#engine-text').textContent = '编码器就绪';
    $('#ffmpeg-path').value = env.ffmpeg;
    $('#status-text').textContent = `ffmpeg 就绪 · ${basename(env.ffmpeg)}`;
  } else {
    chip.className = 'status-chip bad';
    $('#engine-text').textContent = '未检测到 ffmpeg';
    $('#status-text').textContent = '请在设置中指定 ffmpeg.exe';
    $('#ffmpeg-path').value = '';
  }

  // 显示器
  const ds = $('#display-select');
  ds.innerHTML = env.displays.map(d =>
    `<option value="${d.id}" data-x="${d.x}" data-y="${d.y}" data-w="${d.width}" data-h="${d.height}">${d.label}</option>`
  ).join('');
  const curDisplay = cfg.captureMode === 'display'
    ? env.displays.find(d => d.x === cfg.region.x && d.width === cfg.region.width)
    : env.displays.find(d => d.primary);
  if (curDisplay) ds.value = curDisplay.id;

  // 音频设备
  const mic = $('#audio-mic');
  const sys = $('#audio-system');
  mic.innerHTML = '<option value="">不录制麦克风</option>' +
    env.audio.map(a => `<option value="${escapeAttr(a)}">${escapeHtml(a)}</option>`).join('');
  sys.innerHTML = '<option value="">不录制系统声音</option>' +
    env.audio.map(a => `<option value="${escapeAttr(a)}">${escapeHtml(a)}</option>`).join('');
  mic.value = cfg.audio.microphone || '';
  sys.value = cfg.audio.system || '';

  // 输出设置
  $$('#format-seg .seg').forEach(b => b.classList.toggle('active', b.dataset.format === cfg.format));
  $$('#quality-seg .seg').forEach(b => b.classList.toggle('active', b.dataset.quality === cfg.quality));
  $('#fps').value = String(cfg.fps || 30);

  // 捕获模式
  setModeUI(cfg.captureMode);
  updateRegionInfo();

  // 保存位置
  $('#output-dir').textContent = cfg.outputDir || '—';
  $('#setting-out-dir').value = cfg.outputDir || '';

  // 快捷键
  for (const action of ['start', 'stop', 'pause', 'screenshot']) {
    $(`.shortcut-input[data-action="${action}"]`).value = cfg.shortcuts[action] || '';
  }
  updateHotkeyTips();
  if (env.failedShortcuts && env.failedShortcuts.length) {
    const w = $('#shortcut-warning');
    w.style.display = 'block';
    w.textContent = `以下快捷键被其他程序占用，可能无效：${env.failedShortcuts.join('、')}`;
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeAttr(s) { return escapeHtml(s).replace(/"/g, '&quot;'); }

function setModeUI(mode) {
  $$('.mode-card').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  $('#region-row').style.display = mode === 'region' ? 'flex' : 'none';
  $('#display-row').style.display = mode === 'display' ? 'flex' : 'none';
}

function updateRegionInfo() {
  const r = cfg.region || {};
  $('#region-info').textContent = r.width
    ? `区域：${r.x}, ${r.y} · ${r.width} × ${r.height}`
    : '尚未选择区域';
}

function updateHotkeyTips() {
  const s = cfg.shortcuts || {};
  $('#hotkey-tip').textContent = [
    s.start && `开始 ${s.start}`,
    s.pause && `暂停 ${s.pause}`,
    s.stop && `停止 ${s.stop}`
  ].filter(Boolean).join('   ·   ');
  $('#shot-hotkey-tip').textContent = s.screenshot ? `快捷键：${s.screenshot}` : '';
}

/* ---------------- 状态更新 ---------------- */

function updateState(s) {
  if (s && typeof s === 'object') recordState = s.state || recordState;
  if (typeof s === 'number') { $('#duration').textContent = fmtTime(s); return; }

  const idle = recordState === 'idle';
  const paused = recordState === 'paused';
  const stopping = recordState === 'stopping';
  $('#btn-record').disabled = !idle;
  $('#btn-pause').disabled = idle || stopping;
  $('#btn-stop').disabled = idle || stopping;
  $('#btn-pause').textContent = paused ? '▶ 继续' : '⏸ 暂停';

  const ring = $('#stage-ring');
  ring.className = 'stage-ring' + (recordState === 'recording' ? ' recording' : paused ? ' paused' : '');
  $('#stage-icon').textContent = paused ? '❚❚' : idle ? '●' : '●';
  $('#stage-state').textContent = idle ? '准备就绪' : paused ? '已暂停' : stopping ? '正在保存…' : '正在录制…';
  $('#status-text').textContent = idle
    ? (env && env.ffmpeg ? '就绪' : '未检测到 ffmpeg')
    : paused ? '录制已暂停' : stopping ? '正在保存，请稍候…' : '正在录制中…';
  if (idle) $('#duration').textContent = '00:00:00';
}

/* ---------------- 事件绑定 ---------------- */

function bindEvents() {
  // 导航
  $$('.nav-item').forEach(item => item.addEventListener('click', () => {
    $$('.nav-item').forEach(n => n.classList.remove('active'));
    $$('.page').forEach(p => p.classList.remove('active'));
    item.classList.add('active');
    $(`#page-${item.dataset.page}`).classList.add('active');
  }));

  // 窗口控制
  $('#win-min').onclick = () => api.window.minimize();
  $('#win-max').onclick = () => api.window.maximize();
  $('#win-close').onclick = () => api.window.close();

  // 捕获模式
  $$('.mode-card').forEach(btn => btn.onclick = async () => {
    const mode = btn.dataset.mode;
    if (mode === 'region' && !(cfg.region && cfg.region.width)) {
      await pickRegion();
    }
    if (mode === 'display') await syncDisplayRegion();
    await patchCfg({ captureMode: mode, region: cfg.region });
    setModeUI(mode);
  });

  $('#btn-region').onclick = async () => {
    const r = await pickRegion();
    if (r) { await patchCfg({ region: r }); updateRegionInfo(); toast('区域已更新', 'success'); }
  };
  $('#display-select').onchange = async (e) => {
    const d = env.displays.find(x => x.id === Number(e.target.value));
    if (!d) return;
    const region = { x: d.x, y: d.y, width: d.width, height: d.height };
    await patchCfg({ region });
  };

  // 音频
  $('#audio-mic').onchange = async (e) => {
    await patchCfg({ audio: { ...cfg.audio, microphone: e.target.value } });
  };
  $('#audio-system').onchange = async (e) => {
    await patchCfg({ audio: { ...cfg.audio, system: e.target.value } });
  };

  // 输出设置
  $$('#format-seg .seg').forEach(b => b.onclick = async () => {
    $$('#format-seg .seg').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    await patchCfg({ format: b.dataset.format });
  });
  $$('#quality-seg .seg').forEach(b => b.onclick = async () => {
    $$('#quality-seg .seg').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    await patchCfg({ quality: b.dataset.quality });
  });
  $('#fps').onchange = async (e) => {
    await patchCfg({ fps: Number(e.target.value) });
  };

  // 录制控制
  $('#btn-record').onclick = async () => {
    const res = await api.record.start();
    if (!res.ok) toast(res.error || '启动失败', 'error');
  };
  $('#btn-pause').onclick = async () => {
    const res = await api.record.pause();
    if (res.ok) updateState({ state: res.state });
    else toast(res.error || '操作失败', 'error');
  };
  $('#btn-stop').onclick = async () => {
    const res = await api.record.stop();
    if (!res.ok) toast(res.error || '停止失败', 'error');
  };

  // 截图
  $('#btn-shot').onclick = async () => {
    toast('正在截图…');
    const res = await api.screenshot.take();
    if (!res.ok) toast(res.error || '截图失败', 'error');
  };

  // 文件操作
  $('#btn-open-dir').onclick = () => api.file.openDir(cfg.outputDir);
  $('#btn-open-lib-dir').onclick = () => api.file.openDir(cfg.outputDir);
  $('#history-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const file = btn.closest('[data-file]').dataset.file;
    if (btn.dataset.act === 'open') api.file.open(file);
    if (btn.dataset.act === 'show') api.file.show(file);
    if (btn.dataset.act === 'delete') {
      if (!confirm('确定删除该文件？文件将移入回收站。')) return;
      const res = await api.file.remove(file);
      if (res.ok) {
        toast(res.alreadyGone ? '文件已不存在，记录已移除' : '已移入回收站', 'success');
        refreshHistory();
      } else toast(res.error || '删除失败', 'error');
    }
  });

  // 快捷键录制
  $$('.shortcut-input').forEach(input => {
    input.onclick = () => {
      if (listeningAction) return;
      listeningAction = input.dataset.action;
      input.classList.add('listening');
      input.value = '请按下组合键…';
    };
  });
  document.addEventListener('keydown', (e) => {
    if (!listeningAction) return;
    e.preventDefault();
    if (e.key === 'Escape') {
      const input = $(`.shortcut-input[data-action="${listeningAction}"]`);
      input.classList.remove('listening');
      input.value = cfg.shortcuts[listeningAction] || '';
      listeningAction = null;
      return;
    }
    const acc = acceleratorFromEvent(e);
    if (!acc) return;
    const input = $(`.shortcut-input[data-action="${listeningAction}"]`);
    input.value = acc;
    input.classList.remove('listening');
    pendingShortcuts[listeningAction] = acc;
    listeningAction = null;
  });
  $$('.sc-clear').forEach(btn => btn.onclick = () => {
    const action = btn.dataset.action;
    pendingShortcuts[action] = '';
    $(`.shortcut-input[data-action="${action}"]`).value = '';
  });
  $('#btn-save-shortcuts').onclick = async () => {
    const res = await api.config.patch({ shortcuts: { ...pendingShortcuts } });
    cfg = await api.config.get();
    updateHotkeyTips();
    const w = $('#shortcut-warning');
    if (res.failed && res.failed.length) {
      w.style.display = 'block';
      w.textContent = `以下快捷键被其他程序占用：${res.failed.join('、')}。请更换后重试。`;
      toast('部分快捷键被占用', 'error');
    } else {
      w.style.display = 'none';
      toast('快捷键已保存', 'success');
    }
  };

  // ffmpeg 与目录
  $('#btn-ffmpeg-path').onclick = async () => {
    const res = await api.ffmpeg.setPath();
    if (res.ok) {
      env = await api.env.get();
      $('#ffmpeg-path').value = res.path;
      $('#engine-chip').className = 'status-chip ok';
      $('#engine-text').textContent = '编码器就绪';
      toast('ffmpeg 路径已更新', 'success');
    } else if (!res.canceled) toast(res.error || '设置失败', 'error');
  };
  $('#btn-ffmpeg-detect').onclick = async () => {
    const res = await api.ffmpeg.autoDetect();
    if (res.ok) {
      env = await api.env.get();
      $('#ffmpeg-path').value = res.path;
      $('#engine-chip').className = 'status-chip ok';
      $('#engine-text').textContent = '编码器就绪';
      toast('已检测到 ffmpeg', 'success');
    } else toast('未检测到 ffmpeg，请手动选择', 'error');
  };
  $('#btn-change-dir').onclick = async () => {
    const dir = await api.file.selectDir();
    if (dir) {
      await patchCfg({ outputDir: dir });
      $('#output-dir').textContent = dir;
      $('#setting-out-dir').value = dir;
      toast('保存位置已更改', 'success');
    }
  };
  $('#btn-reset').onclick = async () => {
    cfg = await api.config.reset();
    env = await api.env.get();
    fillUI();
    for (const a of ['start', 'stop', 'pause', 'screenshot']) pendingShortcuts[a] = cfg.shortcuts[a];
    refreshHistory();
    toast('已恢复默认设置', 'success');
  };
}

let pendingShortcuts = {};

/* ---------------- 区域选择 ---------------- */

async function pickRegion() {
  toast('请在屏幕上拖拽框选区域');
  const r = await api.region.select();
  if (r) { await patchCfg({ region: r }); updateRegionInfo(); }
  return r;
}

async function syncDisplayRegion() {
  const sel = $('#display-select').value;
  const d = env.displays.find(x => x.id === Number(sel));
  if (d) await patchCfg({ region: { x: d.x, y: d.y, width: d.width, height: d.height } });
}

/* ---------------- 服务端事件 ---------------- */

function bindServerEvents() {
  api.on('record:started', (info) => {
    updateState({ state: 'recording' });
    $('#stage-file').textContent = basename(info.file);
    $('#duration').textContent = '00:00:00';
    toast(info.targetFormat === 'gif' ? '开始录制（结束后转换为 GIF）' : '开始录制', 'success');
  });
  api.on('record:duration', (d) => updateState(d));
  api.on('record:state', (s) => updateState(s));
  api.on('conversion:progress', (msg) => { $('#status-text').textContent = msg; });
  api.on('record:finished', (info) => {
    updateState({ state: 'idle' });
    $('#stage-file').textContent = '录制完成：' + basename(info.file);
    $('#status-text').textContent = '就绪';
    refreshHistory();
    toast(`已保存 ${basename(info.file)}`, 'success');
  });
  api.on('record:error', (msg) => {
    updateState({ state: 'idle' });
    toast(msg, 'error');
  });
  api.on('screenshot-done', (info) => {
    refreshHistory();
    toast(`截图已保存：${basename(info.file)}`, 'success');
  });
}

/* ---------------- 历史列表 ---------------- */

async function refreshHistory() {
  // 先清理已被手动删除的文件记录
  await api.file.syncHistory();
  cfg = await api.config.get();
  const list = cfg.history || [];
  $('#history-count').textContent = list.length;
  const el = $('#history-list');
  if (!list.length) {
    el.innerHTML = '<div class="history-empty"><span class="empty-ico">▤</span>暂无文件，开始录制或截图后会显示在这里</div>';
    return;
  }
  el.innerHTML = list.map(item => {
    const type = item.type === 'screenshot' ? 'png' : item.type === 'gif' ? 'gif' : 'mp4';
    const ico = type === 'png' ? '▣' : type === 'gif' ? '✦' : '▶';
    const meta = `${fmtDate(item.createdAt)} · ${fmtSize(item.size)}` +
      (item.duration ? ` · ${fmtTime(item.duration)}` : '');
    const file = escapeAttr(item.file);
    return `<div class="history-item" data-file="${file}">
      <div class="hist-ico ${type}">${ico}</div>
      <div class="hist-main">
        <div class="hist-name">${escapeHtml(basename(item.file))}</div>
        <div class="hist-meta">${meta}</div>
      </div>
      <div class="hist-actions">
        <button class="btn btn-ghost btn-sm" data-act="open">打开</button>
        <button class="btn btn-ghost btn-sm" data-act="show">定位</button>
        <button class="btn btn-ghost btn-sm hist-del" data-act="delete">删除</button>
      </div>
    </div>`;
  }).join('');
}

init().catch(e => toast('初始化失败：' + e.message, 'error'));
