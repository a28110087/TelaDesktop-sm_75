# Tela Desktop 0.12.2

> 2026-12-17 · 相对 `0.12.1` · 引擎仍为 **tela 0.5.22**
>
> 本版主题：**未剪枝 Comfy-Org H3 检查点直接加载**。tela 0.5.21 起会在加载时把 AdaLN
> 投影为 rank-8，未剪枝检查点不再需要先跑 `tela quantize`。应用此前把所有没有
> `adaln_t_table` 的文件判成「引擎无法加载」并在入队前拦掉；本版补齐格式判定、引擎版本门、
> 量化档位对齐与诊断。

## 下载

| 文件 | 大小 | SHA256 |
| --- | --- | --- |
| `TelaDesktop-Setup-0.12.2.exe` | 22,853,336 B | `65A4EA738D0635F688E71F7934CFEC45C93D953867652D4FE02CAC6CE7F53ABC` |

## 本版亮点

- **未剪枝检查点可直接选**：`minimax_h3_{fl2va,ref2va}_{bf16,int8_convrot}.safetensors`
  在 tela 0.5.21+ 上正常加载；工作台、故事板与资产页标注「未剪枝」。
- **引擎版本门**：回滚到 0.5.18/0.5.20 时，入队前报
  `V22_CHECKPOINT_UNPRUNED_UNSUPPORTED` 并提示升级或 `tela quantize`，不再等加载权重才失败。
- **量化档位自动对齐**：选中 checkpoint 时按文件名精度设置 `quant.dit`
  （INT4 → `w4a8`、INT8 → `int8`、BF16 → `bf16`、NVFP4 → `nvfp4`）；预设遗留的
  `w4a8` 与 INT8 文件不一致时给出警告与一键修正，显存估算随之准确。
- **入队前拦掉引擎仍拒绝的组合**：`--dwd-adapter`、作用于 AdaLN 的 LoRA 与未剪枝检查点
  互斥（`V22_UNPRUNED_DWD` / `V22_UNPRUNED_ADALN_LORA`）。
- **serve 控制台同步**：`#/serve` 的 checkpoint 列表按当前引擎版本过滤，旧引擎上不显示
  未剪枝项。
- **诊断更明确**：新增 `JOB_UNPRUNED_ENGINE` 与 `JOB_UNPRUNED_FEATURE`，把
  「缺 adaln_t_table」与「该功能需要剪枝检查点」分开说明。

## 兼容性

- 剪枝检查点行为不变，argv 与之前逐字节相同。
- 未剪枝格式需要 tela **0.5.21+**；受管/推荐引擎仍是 0.5.22，无需额外升级。
- 旧引擎、未知引擎版本（尚未安装）时校验 fail-open，由引擎错误 + 新诊断兜底。

## 已知限制

- `--controlnet`、`--dwd-adapter` 与 AdaLN LoRA 仍要求剪枝检查点，或用 `tela quantize`
  转换后再用。
- 应用只做头部判定与版本门；rank-8 投影、显存与步时增量由引擎负责，未在本版做完整渲染
  验收（真实 34 GB INT8 未剪枝文件的头部判定与 `/api/models`、`/api/validate` 已实测）。
- 下载清单未加入未剪枝大文件条目（体积大、未核实），需要时按文档手动下载。

## 验证

- `pytest` **1100 passed**（新增未剪枝/半成品判定、版本门、DWD / AdaLN LoRA、精度冲突、
  serve 过滤、诊断映射）。
- `tsc --noEmit` 通过。
- 真实 `minimax_h3_ref2va_int8_convrot.safetensors`：`ditLayout=unpruned`；
  `/api/models` 返回 `engineLoadable=true`；`/api/validate` 在 0.5.22 上无 block，
  0.5.18 上报 `V22_CHECKPOINT_UNPRUNED_UNSUPPORTED`。
