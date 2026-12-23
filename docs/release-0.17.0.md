# Tela Desktop 0.17.0 — audio.cpp 音频工作台（语音识别 / 音色克隆）

**发布日期**：2026-12-23

**安装包**：`TelaDesktop-Setup-0.17.0.exe`

## 亮点

- **新增音频一级菜单**：左侧「生成」更名为「视频生成」，其后新增「音频」分组，包含
  **语音识别**（`#/audio/asr`）与 **音色克隆**（`#/audio/clone`）两个二级页面。
- **audio.cpp 依赖接入**：首次启动引导与「设置 → 依赖」均支持检测、一键安装、重新安装、
  卸载 audio.cpp；也可直接指定本地 `audiocpp_cli.exe` 或解压目录。
- **语音识别**：支持音频与视频输入（视频自动提取音轨），输出纯文本或带时间轴的 SRT 字幕。
- **音色克隆**：上传参考音色并输入最多 1000 字目标文本，使用 IndexTTS2.5 合成 WAV。
- **音频任务进入队列**：任务与 tela 渲染共用串行 GPU 占用、取消、日志、重试与导出能力，
  产物隔离在 `{TELA_OUTPUT_DIR}/audio/` 下。
- 0.17.0 同时包含 0.16.2 的全部修复（关于页信息、客户端自更新、工作台提示词输入修复）。

## 音频工作台

### 语音识别

- 入口：`#/audio/asr`。
- 输入支持 `wav / mp3 / flac / m4a / aac / ogg / opus` 以及 `mp4 / mov / mkv / webm` 等常见视频格式。
- 识别前用 FFmpeg 统一抽取为 16 kHz 单声道 WAV；视频会同时完成音频提取。
- 识别模型：`{TELA_MODELS}/audio_models/Qwen3-ASR-1.7B-GGUF/`。
- 输出格式：
  - **纯文本**：`transcript.txt`。
  - **SRT 字幕**：需要 `Qwen3-ForcedAligner-0.6B-GGUF` 提供词级时间戳，由应用按标点、停顿和
    长度分组生成字幕；不接受自动语言检测，必须明确选择对齐器支持的语言。
- 没有对齐器或语言不符合要求时，SRT 模式会明确拒绝，不会生成没有时间信息的假 SRT。
- 当前 SRT 时间戳模式统一使用 15 秒固定分窗（未启用 VAD 分窗），仍可生成时间轴；时间边界
  精度取决于模型对齐质量。
- 输出目录：`{TELA_OUTPUT_DIR}/audio/asr/<jobId>/`，包含 `source.wav`、`transcript.txt`、
  `transcript.srt`（SRT 模式）与 `meta.json`。

### 音色克隆

- 入口：`#/audio/clone`。
- 参考音色支持常见音频格式，上传后统一转为 16 kHz 单声道 WAV；建议参考音频 5–15 秒、
  单人、无背景音乐。
- 目标文本上限 **1000 字**（前后端同时校验）。
- 模型：`{TELA_MODELS}/audio_models/IndexTTS2.5-GGUF/`。
- 语言可选自动判断 / 中文 / English / 日本語 / Español / العربية；可选随机种子便于复现。
- 长文本通过 `--text-chunk-size 150` 交给 audio.cpp 分段合成并合并，输出 PCM16 WAV。
- 输出目录：`{TELA_OUTPUT_DIR}/audio/clone/<jobId>/`，包含 `reference.wav`、`output.wav`
  与 `meta.json`。

### 模型与运行环境

- 音频模型固定扫描 `{TELA_MODELS}/audio_models/`：
  - `Qwen3-ASR-1.7B-GGUF/`
  - `Qwen3-ForcedAligner-0.6B-GGUF/`（SRT 可选）
  - `IndexTTS2.5-GGUF/`
- 一个目录内存在多个 GGUF 时，优先选择文件名中的 `q8_0`，其次 `f16`、`orig`；只有一个时
  直接把目录交给 CLI。
- 「运行环境」卡片显示 audio.cpp 版本、后端、路径、模型根目录与每个模型的安装状态；
  说明文字占满卡片宽度。
- 模型不随安装包分发，也不在首版下载中心内；缺失时页面会显示期望目录与可操作提示。

## audio.cpp 依赖

- 新增可选依赖 `audio`；与 llama.cpp、FFmpeg 一样在首次启动引导和「设置 → 依赖」中展示。
- 检测优先级：手动指定 > 全局 `PATH` > 应用安装（`<数据目录>/tools/audio/<version>/`）> 常见位置。
- `tools.audioPath` 既可填 `audiocpp_cli.exe`，也可填解压后的 audio.cpp 包目录。
- 一键安装从 `0xShug0/audio.cpp` 的 GitHub Release 下载 Windows 包：
  - 有 NVIDIA 显卡时按驱动选择 CUDA 版本，并下载对应的 cudart 包；
  - 同一 CUDA 主版本按次版本兼容规则选择；没有匹配的 cudart 时回退 CPU 包；
  - 安装前做 `--version` 与 `--list-devices` 冒烟，安装后原子落位到 `tools/audio/<version>/`。
- 升级或卸载只处理应用托管的版本；手动指定和全局安装在依赖页中只读管理。
- 保存设置路径后会立即清空依赖缓存，无需重启即可重新检测。

## 任务与导出

- 音频任务拥有独立执行器，但与 tela 渲染共享同一个 `JobStore`、SSE 事件流、Windows Job Object
  取消机制和 GPU 串行锁；音频任务与本地 llama-server、`tela serve` 互斥。
- 任务 `mode` 为 `audio-asr` / `audio-clone`；队列支持取消、重试、查看日志与导出/导入。
- 音频任务不产生采样预览；产物写入 `{TELA_OUTPUT_DIR}/audio/{asr,clone}/<jobId>/`。
- 新增接口：`GET /api/audio/status`、`POST /api/audio/asr`、`POST /api/audio/clone`、
  `GET /api/audio/jobs/{job_id}/files/{name}`、`POST /api/audio/jobs/{job_id}/save`。
- 「导出 WAV」「导出 transcript.srt」「导出纯文本」通过系统原生保存对话框 + 后端复制文件完成，
  不依赖浏览器下载；修复了 WebView2 下点击下载无响应的问题。

## 修复

- **ASR 后端参数大小写**：依赖快照的显示值（`CUDA`）曾直接传给 `audiocpp_cli --backend`，
  触发 `unsupported backend: CUDA`。现在 ASR / 音色克隆命令构造与任务 Spec 均统一使用小写
  `cuda` / `cpu`；旧的导入任务与重试任务也会在构造命令时归一化。
- **导出按钮无响应**：WebView2 不触发 `<a download>`，改为原生保存对话框 + 后端保存接口。
- **依赖快照未及时刷新**：保存设置后清空依赖缓存，新的 audio.cpp 路径立即生效。
- 音频页面状态卡布局调整；「运行环境」徽标与说明文字分行显示。
- 音频页面列宽调整：右侧运行环境面板加宽 10%，左侧内容列相应收窄约 10%，页面最大宽度
  由 1480px 调整为 1402px。
- 导出按钮文案统一为「导出WAV」「导出transcript.srt」「导出纯文本」。

## 文档与安装必读

- README 新增「安装必读」：Release 仅包含 GUI 应用，不包含 llama.cpp、audio.cpp、FFmpeg 等
  依赖，也不包含模型；提供作者整理的上手资源整合包网盘链接，并声明源资产仍需遵守各自的开源协议，
  本应用不能作为授权凭据；附依赖项目原始链接。
- `docs/api.md` 增加音频接口、audio.cpp 依赖和音频模型说明；`docs/usage.md` 增加音频功能与
  依赖说明。
- README 界面预览更新为包含新的「音频」菜单与「视频生成」菜单的截图。

## 验证

- 后端 `pytest`：**1418 passed**。
- 前端 `tsc --noEmit`：0 error。
- 前端生产构建通过；当前 bundle：`index-BxQSe-kC.js` 939.02 kB / `index-lD8ny4pL.css` 126.98 kB。
- `build.ps1` 完整流水线通过：前端、PyInstaller、冒烟、NSIS 均成功。
- 冒烟 `/api/health` 返回 `version 0.17.0`（RTX 5090 / 驱动 621.47、引擎 installable）。
- 本机 audio.cpp 实测：`audiocpp_cli 0.9.9`，`backends: cpu,cuda`；`--list-devices` 识别到
  RTX 5090 与 CPU；`--backend cuda` 实际调用已不再报 `unsupported backend`。
- 自动化覆盖：依赖检测/安装版本选择、目录覆盖、模型解析、ASR/SRT 命令构造、词级时间戳解析、
  SRT 分组、1000 字上限、音频任务执行与产物落盘、取消/重试/保存接口等。
- **尚未执行**：用真实音频模型跑完整的 ASR 与音色克隆端到端（本机 audio.cpp 目录未包含
  `.gguf` 权重）；首次使用时建议先用短音频验证识别 / SRT，再用长文本验证 IndexTTS2.5 分块合成。

## 产物

| 产物 | 大小 | SHA256 |
| --- | --- | --- |
| `dist\TelaDesktop-Setup-0.17.0.exe` | 23,100,103 B | `AB3EB1C6B8E8D5DF3C9CB7416AEB29EEAB70E05F774E117F78E23AC07A74A603` |

安装包同时同步到 `F:\TelaStudio-发布\TelaDesktop-Setup-0.17.0.exe`（SHA256 相同）。安装包未内置
tela 引擎、audio.cpp 依赖与任何模型；首次启动后按应用引导安装依赖并准备模型文件。

## 已知限制

- 首版不提供音频模型下载中心，Qwen3-ASR / Qwen3-ForcedAligner / IndexTTS2.5 需要用户自行放入
  `{TELA_MODELS}/audio_models/`。
- SRT 模式依赖对齐器，且只能使用对齐器支持的语言；缺少对齐器时只能输出纯文本。
- SRT 时间戳模式当前固定使用 15 秒分窗，未启用 VAD 分窗；尚未在真实模型上验证时间轴精度。
- 真实模型的识别质量、长文本音色克隆衔接与 RTF 尚未在本机验证；当前验证以二进制探测、命令构造、
  自动化测试与假 CLI 为主。
- IndexTTS2.5 权重使用 bilibili Model Use License，应用不随包分发，商用或再分发前请自行确认许可。
