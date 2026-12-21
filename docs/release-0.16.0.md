# Tela Desktop 0.16.0 — MV 制作

本版本新增「生成 → MV 制作」（`#/generate/mv`）：从一首歌的音频与歌手参考图生成结构化分镜，
逐镜复用该时间段原音频渲染，最后用 ffmpeg 拼接并替换为完整歌曲。

## 入口与流程

1. **歌曲与歌手**：歌曲音频（必填，ffprobe 读时长）、歌名（默认取文件名，可改）、
   歌手参考图（必填）、歌手名（默认「网络歌手」）、风格、歌词（SRT 时间轴可选）。
2. **分镜预览**：调用视觉模型生成 `shot_1..shot_N`；服务端校验时间轴连续、末镜覆盖全曲、
   六段式提示词与 `<Audio 1>`；可重新生成覆盖，确认后才持久化。
3. **逐镜生成**：每镜按 `start_time/end_time` 毫秒切片原音频，生成帧数按
   `duration < 14 → floor(duration)+1`、`>= 14 → 15` 计算并吸附 `5+17k`；
   完成后只保留 `ceil(duration*24)` 帧并加该段音频。完成一镜即落盘、可预览；
   可随时终止，已完成镜头保留，再次「继续生成」只跑未完成镜头。
4. **合成**：全部完成后自动拼接，并用完整歌曲替换音轨（`-shortest`，较短者为准）。

## 关键设计

- 内嵌 `resources/skills/h3-mv-spec-v2/SKILL.md`，以图像输入 + JSON 契约生成分镜。
- 不新增 tela 模式：每镜复用 `ref2va-multi`；仅当提示词出现 `<Picture 1>`/`<Subject 1>` 时
  传歌手图，音频切片始终作为 `<Audio 1>`，`audio.mode=forced`，不生成新音频。
- 基础模型只列支持 Ref2VA 的条目；精度按模型自动映射 `int8 / w4a8 / nvfp4`。
  视频比例与分辨率（0.3 / 0.5 / 0.8 MP）可在首镜成功前切换；首镜成功后锁定，
  需「重置渲染」才能改参数重跑。
- 项目保存在 `<data_root>/mv/<id>/`（`project.json` + `audio/` + `shots/<NNN>/` + `final/`）；
  最近项目列表可重新打开、删除。
- 无时间轴歌词时按纯音乐/表演镜头处理：歌手仍可出镜，但不做口型同步、不写 `<d>` 标签。

## 验证

- 后端 `pytest`：1365 passed（新增 MV prompt / store / ffmpeg / service / API 测试）。
- 前端 `tsc --noEmit` 通过；`pnpm build` 通过（1790 modules，`index-DzOQj8b4.js` 907.28 kB）。
- UI 修订：菜单「MV 制作」位于「工作台」之后；取消生成改用 `X` 图标；按钮 loading 时用 spinner 替换前导图标并统一图标/文字对齐；分镜与成片 `<video>` 禁用下载菜单与画中画。
- 应用冒烟：`python -m app.main --smoke-test` 返回 `ok: true`，`/api/health` 为 `version 0.16.0`。
- 安装包：`build.ps1` 完整流水线通过，产出 `dist\TelaDesktop-Setup-0.16.0.exe`（23,043,310 字节，
  SHA256 `805250266F165D83322DDCFF0F4A86D02FCD7A8F0ED484AD002DDE26C631120F`），并同步到
  `F:\TelaStudio-发布\TelaDesktop-Setup-0.16.0.exe`；`dist\TelaDesktop\TelaDesktop.exe` 的
  FileVersion/ProductVersion 均为 `0.16.0`。
- 引擎冒烟：tela 0.5.22 使用 `--ref image + --ref audio + --audio forced` 渲染 73 帧成功，
  输出音轨与输入片段 PCM 相关性 0.9990；ffmpeg 截帧 / concat / 换音轨流程实测通过。
- 尚未执行：真实引擎的多镜头 MV 端到端（分镜 JSON → 逐镜 → 合成）；建议首次真机用
  2–3 个短镜头验证切片、截帧和成片时长。
