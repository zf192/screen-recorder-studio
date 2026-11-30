# 录屏工作室（Screen Recorder Studio）

一款基于 **Electron + ffmpeg** 的桌面录屏软件，支持屏幕与声音录制、MP4 / GIF 输出、截图以及可自定义的全局快捷键。

## 功能特性

- **捕获模式**：全屏录制、鼠标拖拽框选区域、指定单块显示器
- **声音录制**：麦克风 + 系统声音双路混音（ffmpeg dshow + amix）
- **输出格式**：
  - MP4 视频（H.264 + AAC，实时低延迟编码）
  - GIF 动图（调色板两遍法，画质更优）
  - PNG 截图
- **全局快捷键**：开始 / 停止 / 暂停 / 截图，后台同样生效
- **暂停续录**：采用分段录制 + 无损合并，暂停时长不会写入视频
- **文件库**：历史记录、打开、定位、删除（移入回收站），自动清理失效记录
- **画质设置**：流畅 / 标准 / 高清三档，15–60 FPS 可选
- **深色界面**：无边框现代化窗口，配置本地持久化

## 环境要求

- Windows 10 / 11
- [Node.js](https://nodejs.org/) 18+
- [ffmpeg](https://www.gyan.dev/ffmpeg/builds/)（完整版，需包含 `gdigrab` 与 `dshow`）

软件启动时会尝试自动检测 PATH 中的 ffmpeg；若未检测到，可在「设置 → 编码器」中手动指定 `ffmpeg.exe` 路径。

## 安装与运行

```bash
# 安装依赖
npm install

# 启动应用
npm start
```

> 内置的启动器 `start.js` 会清除 `ELECTRON_RUN_AS_NODE` 等干扰环境变量，确保Electron 以图形界面模式启动。

## 使用说明

1. 在「录制台」选择捕获模式（全屏 / 自定义区域 / 指定显示器）
2. 按需选择麦克风与系统声音输入
3. 选择输出格式（MP4 / GIF）、画质与帧率
4. 点击「开始录制」或按快捷键开始
5. 录制中可「暂停 / 继续」或「停止」
6. 停止后文件自动保存到输出目录，并出现在「文件库」

**系统声音说明**：Windows 下录制系统声音需要启用「立体声混音」（Stereo Mix）或安装虚拟声卡，否则只能录制麦克风。

## 默认快捷键

| 操作 | 快捷键 |
| --- | --- |
| 开始录制 | `Ctrl + Alt + S` |
| 停止录制 | `Ctrl + Alt + E` |
| 暂停 / 继续 | `Ctrl + Alt + P` |
| 截图 | `Ctrl + Alt + G` |

快捷键可在「设置 → 全局快捷键」中点击输入框后按下新组合键修改。

## 文件保存位置

默认保存在 `%APPDATA%\screen-recorder-studio\Recordings`，可在「设置 → 通用」中更改。

## 项目结构

```
ScreenRecorder/
├── main.js              # Electron 主进程：窗口、IPC、快捷键、文件管理
├── preload.js           # 安全桥接层
├── start.js             # 启动器（清理环境变量）
├── src/
│   ├── config.js        # 配置持久化
│   ├── devices.js       # ffmpeg 检测与音频设备枚举
│   └── recorder.js      # 录制核心：分段录制、合并、截图、GIF 转换
└── renderer/
    ├── index.html       # 主界面
    ├── styles.css       # 深色主题样式
    ├── app.js           # 界面交互逻辑
    └── region.html      # 区域框选窗口
```

## 技术实现要点

- **分段录制**：暂停时结束当前 ffmpeg 片段，继续时开启新片段，停止时用 `concat` 无损合并，从而可靠实现真正的暂停
- **ffmpeg 管道控制**：通过 stdin 发送 `q` 结束片段，保证 MP4 容器正确封装（避免直接 `kill` 导致文件损坏）
- **安全删除**：删除操作限制在输出目录内，通过 `shell.trashItem` 移入回收站

## 许可证

MIT
