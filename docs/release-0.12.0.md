# Tela Desktop 0.12.0

> **SelfLift 潜空间放大**：接入 tela 0.5.20+ 的 `--latent-upscaler` 两段式生成。
> 首段在输出尺寸采样，3D latent 提升后在目标尺寸收尾；默认关闭，旧 Spec / 旧 argv 不受影响。

## 下载

| 文件 | 大小 | SHA256 |
| --- | --- | --- |
| `TelaDesktop-Setup-0.12.0.exe` | 22,830,138 B | `B06B7B07FD56B0EF99C2CB2228926992EF1561886A2AD51A16A22D0E3E437B69` |

免安装目录版：`dist\TelaDesktop\TelaDesktop.exe`（目录约 45.4 MB）。

## 新功能

- **工作台「SelfLift 潜空间放大」卡片**：模型、首段步数 `S1`、目标倍率（2× / 3× / 4×）
  或目标宽高；第二段 = 总步数 − `S1`。命令预览生成
  `--latent-upscaler <model>:S1+S2[:size=WxH|:xN][:split=σ]`。
- **模型角色**：模型根新增 `latent_upscale_models/`，资产页显示「潜空间放大器」。
  推荐 `minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors`（691 MB，Apache-2.0）。
- **规则 33 `V33_LATENT_*`**：旧引擎、不兼容模式、`S1` / knots、模型缺失、目标尺寸，
  以及 window / denoise / dwd / remake / dub / canvas / mask / facefix / 像素 upscaler /
  spectral 互斥，全部在入队前说明。
- **估算与回放**：估算按两段分辨率加权，峰值按目标分辨率 + upscaler 权重；
  成品 RenderSpec 可回填 `latentUpscale`。
- **UI**：回滚引擎或在不兼容模式打开旧草稿时，卡片变为警告，
  可点「关闭 SelfLift」清除残留设置。

## 兼容性

- 需要 tela **0.5.20+**；含音频的 H3 建议 **0.5.22+**（修复 split 跨段音频连续性）。
- `--latent-upscaler` 有意不在 `tela render --help` 里，应用按引擎版本判断能力。
- 暂不支持：故事板 / 长视频 / 配音 / 静图；下载中心暂未加入该权重（手动放到模型根）。
- **省时间不省显存**：峰值在目标分辨率阶段。

## 验证

- `pytest` **1067 passed**；`tsc --noEmit` / `pnpm build` 通过。
- `build.ps1` 完整流水线通过：应用 + 冒烟 health + NSIS 安装包，版本资源均为 `0.12.0`。
- 真机 tela 0.5.22（RTX 5090）`256x256 5 帧 1+1` 冒烟 `exit=0`，
  `latent_upscaler src=256x256 dst=512x512`，成品 RenderSpec 含 `steps=2` 与
  `latent-upscaler=...:1+1:x2`，应用回填一致。
- 未完成：73 帧 8 步 A/B（桌面占用显存，仅 1.1 GiB 空闲）；`:size=WxH` 真机渲染。
