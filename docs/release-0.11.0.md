# Tela Desktop 0.11.0（引擎升级到 tela 0.5.22）

> `0.10.2` → `0.11.0`：把受管/推荐引擎从 tela 0.5.18 升到 **0.5.22**，并把 0.5.20–0.5.22
> 暴露的新能力一次适配到应用（故事板串接、`:prompt`、RenderSpec、guidance/slg/dial、
> `--extend`、`--dub`），连同复核修复一起作为 **0.11.0 主版本**发布。

## 为什么跨到 0.5.22

- `0.5.19` 是**不可用**的中间版本：它引入 `activeCodePage=UTF-8` 清单，让引擎按 UTF-8 解码
  `nvidia-smi` 在中文系统上输出的 GBK 字节，渲染启动即 `Win32 1113` 崩溃。
- `0.5.20` 修复该回归，并带来 ControlNet-Union v2、SelfLift、`--dial`、
  `--ref :match/:max/:prompt`、Turing 支持。
- `0.5.21` 补上 `--extend`、`--dub`、`--guidance`/`--slg`、`--metadata`/`--from`、
  Ideogram 4.6、`/v1/refmods`、HF/Civitai 直链下载。
- `0.5.22` 再加 quant v2、FP16 Video VAE 解码、TAEH3 实时预览、OpenAI Images/Videos API
  合规、Windows WDDM 显存地板与一批 CUDA race 修复。

## 本版改了什么

### 引擎适配与复核修复

| 位置 | 改动 |
| --- | --- |
| `app/engine.py` | 发布资产按驱动 CUDA 上限选择：`-cu134.zip` → `-cu128.zip` → legacy `windows-x86_64.zip`；`doctor()` 兼容 0.5.22 的对象型 `checkpoints` 与复数 `vaes`/`text_encoders`；修正视频/图像 VAE 文件名匹配与 `missing_components` |
| `app/util.py` / `app/hardware.py` | 新增 `cuda_key()`，修正两段式 CUDA 版本比较（readiness 的 12.8 下限此前实际失效） |
| `app/nvsmi.py` | `nvidia-smi` 兼容层收敛到 `< 0.5.20`，新引擎不再多挂一个 `PATH` 前缀 |
| `app/diagnose.py` | `JOB_SHOTS_PROMPT_CODEPAGE` 只在 `< 0.5.19` 生效 |
| `web` 精度面板 | 候选值按部件拆分，新增 `text=w4a16`，仅 0.5.22+ 显示 |

### 故事板与高级参考

- **镜间串接**：0.5.22 的 `--shots` 从第 2 镜起默认 `chain:true`，应用改为显式写
  `chain:false` 保持旧行为；镜头卡片可勾选「与上一镜衔接」，并支持本镜 `refs` / `refmods` /
  `cfg`。0.5.18 隐藏这些控件且只写旧五键。
- **`--ref ...:prompt`**：素材槽新增「仅提示词」，只进提示词编码器；音频 / pinned /
  Viggle Remake 被 `V32` 阻断。
- **RenderSpec 复现 / 回放**：`app/renderspec.py` 读取 PNG `tEXt`、MP4 `comment`、
  safetensors `metadata`、JSON；仓库作品库新增「载入内嵌参数」与 `mode=replay` 的
  「1:1 回放」；输出元数据可选 `embed` / `none`。
- **guidance / slg / dial**：专家模式新增三项；模型根扫描 `dials/` 与 `loras/dials/`；
  `V32` 覆盖语法、范围与能力门。
- **`--extend` 续写**：专家模式可加外部视频/音频源，支持帧数锁定、`at`、`no-audio`、`soft`
  与「跟随源片段尺寸」；与 `--dub` / `--shots` / `--window-frames` / `--spectral` 冲突阻断。
- **`--dub` 配音**：新 `#/tools/dub` 页；单个源视频 + 提示词，只重生成音频，mp4 保留画面
  （`-c:v copy`），支持 `wav` / `flac` / `mp3`；可选挂载多个 LoRA，默认采样 25 步。

## 真机回归（RTX 5090 / 引擎 0.5.22 cu134 / abi v5）

| 用例 | 结果 |
| --- | --- |
| t2v 320×320 / 73 帧 / euler 8 步 / `--preview on` | 通过，30.4 s |
| Ref2VA，中文素材目录 + 中文输出名 | 通过，30.8 s |
| 中文 `--shots`（13 字，UTF-8 / BOM / 转义 / ASCII） | 全部通过（0.5.18 上 3/3 失败） |
| 0.5.18 时代 RefMod 在 0.5.22 上渲染 | 通过（跨版本可读） |
| 0.5.22 新建 RefMod → 渲染 | 通过（`format=v4`） |
| `tela serve` 启停 / `/free` | 36.5 s ready，`POST /free` 回收 11,326 MB |
| 受管引擎 0.5.18→0.5.22→rollback→forward | 通过（active/backup 与 abi 5 正确） |
| 成品内嵌 RenderSpec 读回、`--dub` / `--extend` dry-run | 通过（argv 被引擎正确解析） |

## 升级注意

1. **LoRA 应用方式**：预量化 INT4 检查点只能用 `:branch`，`:fold` 会被 0.5.22 直接拒绝。
2. **输出文件带元数据**：0.5.22 的 `--metadata` 默认 `embed`；要干净输出显式 `--metadata none`。
3. **显存更保守**：Windows WDDM 预留会让可用显存略降，极端尺寸可能需要下调一档。
4. **预览日志更大**：TAEH3 让 `--preview on` 的 ANSI 输出变大（73 帧约 3.6 MB）。
5. **Turing 仍未放开**：0.5.22 支持 `sm_75`，但应用硬件门槛仍按 `sm_86` 起判定。
6. **`:prompt` / `--extend` / `--dub` / guidance/slg/dial 的真实出片**尚未逐项跑完；当前由
   单元测试、黄金 argv 与引擎 `--dry-run` 覆盖。

## 未包含（待办）

- **Task 6**：serve `/v1/videos` 在线试调（API Key 注入 / 代理 / 保存成品）。
- **Task 7**：Ideogram 4.6 模型线（family 分支 / 专用夹具 / 三种真机图）。

两项保持待办，不在 0.11.0 产物中。

## 验证与产物

- `pytest` **1020 passed**；`pnpm exec tsc --noEmit`、`pnpm build` 通过。
- `build.ps1` 完整流水线通过：Vite build → PyInstaller onedir → `--smoke-test` health 通过 →
  NSIS 安装包。
- 产物：
  - `dist\TelaDesktop\TelaDesktop.exe` —— 免安装目录版（FileVersion/ProductVersion `0.11.0`）。
  - `dist\TelaDesktop-Setup-0.11.0.exe` —— NSIS 安装包，22,802,915 字节，
    SHA256 `0E21F0F39DF3984BCE6C4B4DDACA10FD36B4D51F76290F4A857C4212AAE252B3`。
  - `F:\TelaStudio-发布\TelaDesktop-Setup-0.11.0.exe` —— 工作区外发布副本。

## 回滚

设置 → 引擎 → 「备份与回滚」可切回 `0.5.18`；回滚只交换 active/backup 指针，草稿、队列、
作品库与模型目录都不受影响。应用侧新能力的回滚方式见 `docs/usage.md`。
