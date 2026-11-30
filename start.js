'use strict';

// 启动器：清除可能干扰 Electron 的环境变量后拉起图形界面。
// 在部分 IDE / 沙箱终端中会预设 ELECTRON_RUN_AS_NODE=1，
// 这会让 electron.exe 退化为普通 Node 进程，导致主进程 API 不可用。
const { spawn } = require('child_process');
const path = require('path');

const electronPath = require('electron'); // Node 环境下返回 electron.exe 路径

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;

const child = spawn(electronPath, [__dirname], {
  env,
  stdio: 'inherit',
  windowsHide: false
});

child.on('error', (err) => {
  console.error('启动失败:', err.message);
  process.exit(1);
});
child.on('exit', (code) => process.exit(code || 0));
