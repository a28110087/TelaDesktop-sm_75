# Tela Desktop 0.14.0

> 2026-12-21 · 相对 `0.13.2` · 引擎仍为 **tela 0.5.22**
>
> 本版主题：**极简生成**。新增一个固定参数的出片页面，把模型、采样器、步数与
> SelfLift 全部锁死，只保留模式、素材、提示词、画面尺寸、时长与音频模式；同时修复
> SelfLift 两段式在任务详情里 `5/5` 与 `5/8` 交替的问题。

## 下载

| 文件 | 大小 | SHA256 |
| --- | --- | --- |
| `TelaDesktop-Setup-0.14.0.exe` | 22,936,470 B | `2B7834BBB1C1C10311535EA0BB08BA555760CCB67A2225269CDE619AC781D32E` |

免安装目录版：`dist\TelaDesktop\TelaDesktop.exe`（13,421,110 B，SHA256
`934F37E6ABB5B95ED5E9E327FAF4E07EA18A9D43A3235F44DF63FDBA8BD42A6B`）。

## 本版亮点

- **新增「极简生成」页面**：`#/generate/minimal`，固定 checkpoint、euler、8 步、
  SelfLift `5+3 / 2×`、`dit=int8`、`16:9` / 0.5 MP / 5 秒（124 帧）；页面每次打开重置，
  不写草稿。
- **生成导航重构**：侧边栏「生成」改为不可点击的一级分组，下含「极简生成」与
  「工作台」。旧 `#/generate` 仍兼容到工作台，`Ctrl+2` 跳到工作台。
- **按模式自动切换 LoRA**：全能参考使用
  `pika_h3_flex_turbo_8step_hd_ref2va.safetensors`；文生视频 / 首帧 / 首尾帧使用
  `pika_h3_flex_turbo_8step_hd_fl2va.safetensors`。两者均固定 `branch` / 1.0。
- **「必读」入口**：展示固定参数、七项依赖（主模型、Ref2VA LoRA、FL2VA LoRA、
  SelfLift、文本编码器、视频 VAE、音频 VAE）与模型目录结构；当前模式不用的 LoRA
  标为「未使用」，不阻断出片。
- **素材槽 3:2 卡片**：图片铺满卡片，序号、类型、文件名与操作浮在图片上；不再显示
  「仅提示词」与尺寸修饰输入，新增图片 / 视频默认写入 `:max`。
- **基础信息精简**：宽高比、分辨率（0.2–1.0 MP，步长 0.1，两位小数）、时长与音频
  四项单行等宽；音频支持「生成 / 沿用 / 无」，默认生成。音频选「无」时不再要求
  音频 VAE。
- **模式切换自动清空不兼容素材**：保留提示词与基础信息，避免隐藏素材继续提交。

## 修复

- **SelfLift 进度不再回跳**：`--latent-upscaler` 的首段与第二段分别用
  `n/5`、`n/8` 上报。任务详情把首段 `n/5` 与第二段本地计数映射到全局 `n/8`，
  不再出现 `5/5` 与 `5/8` 交替。新增 `normalize_selflift_progress()` 与
  `jobprobe` 单元测试。
- **必读弹窗间距**：依赖模型区块底部说明增加上边距，目录结构模型根一行增加下边距。
- **「必读」按钮**改为 primary 按钮并加高亮描边，入口更醒目。

## 实现说明

- 后端新增 `app/minimal.py` 与 `GET /api/minimal/profile?mode=`：
  - 从 `default_spec(mode)` 叠加固定项，再走 `prepare_spec` 归一化；
  - checkpoint 取 `diffusion_models/` 中名称包含 `Singularity` 的第一个；
  - 返回依赖状态、模型根、固定参数与完整 Spec；
  - 非法 mode 返回 400。
- 前端新增 `web/src/pages/Minimal.tsx`、`components/minimal/*`、`lib/types.ts` /
  `lib/api.ts` 对应类型与请求；`AssetSlots` 新增 `layout="cards"`、`defaultSizeExpr`，
  `PromptEditor` 新增 `showNegative` / `showMeta`。
- 提交前会重新读取 profile，确保「运行时取第一个 Singularity」和当前模式的 LoRA
  不会因页面打开后模型变化而过期。

## 兼容性

- 不改变引擎协议、任务队列或现有工作台行为；受管/推荐引擎仍是 tela 0.5.22。
- 极简生成依赖 tela 0.5.20+ 的 `--latent-upscaler`；0.5.22 上验证通过。
- 旧链接 `#/generate` 仍打开工作台；新规范链接为 `#/generate/workbench`。

## 已知限制

- **未真机验证 `--ref ...:max`**：若当前 tela 不接受该尺寸修饰符，需要把
  `app/minimal.py` 的 `REF_SIZE_EXPR` 改为 `"match"`。
- **未真机验证 latent token 前缀**：当前优先写主根顶层的裸文件名，必读展示完整
  `latent_upscale_models/` 路径；若引擎要求带目录前缀，需要按真实命令调整。
- **未真机验证 8 步 + SelfLift 2× 的出片质量与显存峰值**；显存估算会提示
  「省时间不省显存」。
- 音频「沿用」在四个模式里都没有 guide 源视频，语义上可能不适用；保留该选项是
  按本版需求实现，实际建议使用「生成」或「无」。

## 验证

- `pytest` **1247 passed**。
- `tsc --noEmit` 通过。
- Vite 生产构建通过（`index-CUcA3iHo.js` 849,445 B / `index-i8gRw_lH.css` 117,833 B）。
- `build.ps1 -SkipWeb` 完整流水线通过，冒烟健康检查通过。
- 版本资源：exe 与安装包 `FileVersion` / `ProductVersion` 均为 `0.14.0`。
- 未运行真实 GPU 出片；模型文件缺失 / 存在两种状态通过 mock 目录与 API 测试覆盖。
