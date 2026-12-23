# Tela Desktop 0.17.1 — MV 非常规路径与 ComfyUI 模型修复

**发布日期**：2026-12-23

**安装包**：`TelaDesktop-Setup-0.17.1.exe`

## 亮点

- **MV 素材路径支持非常规字符**：歌曲、歌手形象参考图、输出路径里出现 `%`、`&`、`'`、
  `#`、括号等字符时，不再直接交给引擎的 ffprobe / ffmpeg；应用会把它们映射到任务私有的
  ASCII 别名工作区，成功后成品再移回用户原路径。
- **修复 ComfyUI 模型「开始生成」直接报错**：MV 分镜页选择 ComfyUI 只读目录里的
  `minimax_h3_ref2va_int8_convrot.safetensors` 等模型后，项目会保存引擎可直接打开的绝对路径；
  旧项目若仍保存裸文件名，提交任务时也会按当前模型目录自动改写，不再被入队校验拦下。
- **MV「渲染设置」展示模型依赖**：分镜页与项目页的渲染设置新增依赖状态条与「必读」弹窗，
  复用极简生成的固定参数、六项依赖模型与目录结构；依赖缺失时阻断「开始生成 / 继续生成」，
  切换基础模型后会重新探测。同一版本重新构建安装包。

## MV 素材路径

`app/pathalias.py` 原来只在路径含非 ASCII 字符时才创建别名工作区。现在判断条件改为
「安全路径」：只有 ASCII 字母、数字、空格以及路径结构必需的 `._-\/:` 才走原来的快速路径，
其余字符（中文、emoji、`%`、`&`、`'`、`#`、括号等）都进入别名工作区。

这一改动的直接原因之一是 ffmpeg 的 image2 解复用器会把图片路径中的 `%03d` 当成序列模板：
真实存在的 `100%03d.png` 会让 ffprobe / ffmpeg 报
`Could find no file with path ... and index in the range 0-4`。此外，复制命令时容易出问题的
ASCII 标点也一并纳入兜底。别名层覆盖参考素材、首尾帧、`--audio`、画布 / 遮罩与 `-o`，
输出别名成功后会迁回 `spec.output.dir` 与用户指定的文件名。

## MV 基础模型

- `/api/mv/options` 的每个模型新增引擎可直接使用的 `value` 与 `external` 标记；
  `defaultCheckpoint` 也改为 `value`。主模型根顶层文件仍传裸文件名，ComfyUI 外部根或
  子目录文件传绝对路径。
- 分镜页与项目页的模型下拉框使用 `value`，外部目录模型会标「外部目录」；旧项目里
  无法匹配的裸文件名仍会显示为旧值并提示重新选择。
- `build_shot_spec()` 在提交任务前再次按当前模型目录解析 `checkpoint`，因此升级前
  保存、仍带裸文件名的项目也能直接继续生成。
- 抽出 `engine_model_value()` 供工作台、极简生成与 MV 共用，避免三处对「引擎能打开的值」
  给出不同答案。

## 验证

- 后端 `pytest`：**1423 passed**。
- 前端 `tsc --noEmit`：0 error。
- `build.ps1 -Version 0.17.1` 完整流水线通过：前端、PyInstaller、冒烟、NSIS 均成功。
- 冒烟 `/api/health` 返回 `version 0.17.1`（RTX 5090 / 驱动 621.47、引擎 installable）。
- 前端生产构建产物：`index-Xk0Yt2um.js` 942.78 kB / `index-lD8ny4pL.css` 126.98 kB。
- 真机复现：ffmpeg / ffprobe 对 `100%03d.png` 报 image2 序列找不到；同一文件经别名工作区
  变成 `in-1.png` 后可正常探测。
- 自动化覆盖：非常规 ASCII 路径的检测与别名、ComfyUI 模型转绝对路径、旧项目裸文件名
  解析、`/api/mv/options` 的 `value` / `external` 与 `defaultCheckpoint`。
- **尚未执行**：用真实 Ref2VA 模型跑一条含 `%` 素材路径的完整 MV 逐镜渲染；当前验证以
  ffmpeg 复现、单元测试与接口测试为主。

## 产物

| 产物 | 大小 | SHA256 |
| --- | --- | --- |
| `dist\TelaDesktop-Setup-0.17.1.exe` | 23,098,912 B | `5639A86DB404D7E249343C980903806F35464D95BB96286B03A5C9FDBD03522C` |

安装包同时同步到 `F:\TelaStudio-发布\TelaDesktop-Setup-0.17.1.exe`（SHA256 相同）。
安装包未内置 tela 引擎、audio.cpp 依赖与任何模型。
