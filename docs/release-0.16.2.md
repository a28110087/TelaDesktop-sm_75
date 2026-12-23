# Tela Desktop 0.16.2 — 关于页、客户端自更新与提示词输入修复

**日期**：2026-12-23
**安装包**：`TelaDesktop-Setup-0.16.2.exe`

## 变更

设置 → 关于 → 「应用更新」卡片新增两条信息：

- **应用仓库**：`github.com/mailzwj/TelaDesktop`。带 GitHub 图标，点击通过 `api.openExternal`
  在系统浏览器打开（地址与后端 `app/updater.py` 的 `APP_REPO` 一致）。
- **开发者**：遇见AI。

「上游与文档」卡片仍只列 tela 官方仓库与 CLI 文档，与应用自身仓库分开。

## 修复：工作台提示词输入

**六段式输入框无法输入首尾空格 / 末尾换行**：`splitH3Prompt` / `joinH3Prompt` 每次按键都会把
每个字段内容 `.trim()` 后再拼回去，用户刚输入的前后空格（以及段尾换行）立刻被删掉。
现在解析/序列化只去掉 `field: ` 这一个格式分隔空格和字段间的 `\n\n` 分隔符，字段内容原样保留；
六段式输入框可以正常输入首尾空格、空行和段尾换行。纯文本中无 `field:` 标题时的内容也不再被
「插入骨架」丢弃（作为 preamble 保留）。

**从六段式切到纯文本时内容被折成一行**：可见文字其实不是 `<textarea>`（它被设为透明），而是
`PromptHighlight` 的着色层。该层在 `useLayoutEffect` 里按 `<textarea>` 的样式同步
`white-space: pre-wrap`，但着色层渲染在 `<textarea>` 之前，首次布局时 textarea ref 还没挂上，
同步直接返回；于是着色层按默认 `white-space: normal` 把换行全部折叠成一行。任何输入后
`text` 变化让 effect 重跑，结构又恢复——正是「任意输入后恢复六段式结构」。
修复：

- `PromptHighlight` 在 refs 未就绪时用 `requestAnimationFrame` 重试（下一帧、绘制前）。
- `.prompt-color-content` 直接设置 `white-space: pre-wrap; overflow-wrap: break-word`，
  不依赖 JS 同步也能保留换行。

验证：浏览器实测六段式输入 `  hello  ` 保持为 `  hello  `；切到纯文本后着色层立即带
`white-space: pre-wrap`，六段标题与新行均正常显示。

## 修复：客户端自动更新点了没反应

**原因**：`app/updater.py` 的 `launch_apply()` 用
`DETACHED_PROCESS | CREATE_NO_WINDOW` 启动 `powershell.exe`。Windows PowerShell 5.1 在
没有控制台（`DETACHED_PROCESS`）时会在 ConsoleHost 初始化阶段直接以退出码 0 结束，
`-File` 从未执行：应用照常关闭，但更新助手、安装包都没有运行，重开还是旧版本。
`CREATE_NO_WINDOW` 在同时设置 `DETACHED_PROCESS` 时会被系统忽略。

**修复**（`app/updater.py` / `app/updateservice.py`）：

- 只使用 `CREATE_NO_WINDOW` 启动 PowerShell（保留隐藏窗口，子进程照常比父进程活得久）。
- 启动后等待助手在 `apply.log` 写出带本次 `runId` 的 `helper started` 握手行，确认脚本真的
  跑起来了才请求应用退出；超时返回 `UPDATE_LAUNCH_FAILED`，应用不会静默关闭。
- 助手侧：旧进程 120 秒内未退出就中止安装（不碰被占用的文件）；安装后校验
  `TelaDesktop.exe` 的 `FileVersion` 与 `HKCU\Software\TelaStudio\Version` 预期版本，
  退出码或版本不符都写进 `apply.log`，不再把损坏的静默安装当成功；日志不再吞掉错误。
- 新增测试：`tests/test_updater.py` 覆盖握手成功/失败、`CREATE_NO_WINDOW` 且不带
  `DETACHED_PROCESS`、版本校验与旧进程未退出中止。

> **已在 0.16.0 / 0.16.1 的用户**：这些版本的更新助手本身有缺陷，需要**手动安装一次**
> `TelaDesktop-Setup-0.16.2.exe`；装好之后，0.16.2 起的自动更新才能正常走通。

## 验证

- `python -m pytest -q`：**1389 passed**（含新增的更新助手握手 / 启动参数 / 版本校验测试；
  需要在沙箱外运行，pytest 的 `%TEMP%` 目录在 workspace-write 下无法枚举）。
- 自更新修复实测：`AppUpdater.launch_apply()` 用新的 `CREATE_NO_WINDOW` 参数真实启动
  PowerShell，`apply.log` 出现带 `runId` 的握手行；生成的 `apply-update.ps1` 通过
  Windows PowerShell 5.1 语法解析，并在安装包缺失时按预期写入日志、退出码 2。
- `pnpm exec tsc --noEmit`：0 error。
- `pnpm build`：1791 modules，`index-BC6KZlJO.js` 920.01 kB / `index-CDYl_SNh.css` 125.57 kB。
- `build.ps1` 完整流水线通过：版本校验、前端、PyInstaller、冒烟、NSIS 全部成功；冒烟
  `/api/health` 返回 `version 0.16.2`（RTX 5090 / 驱动 621.47、引擎 installable）。
- 打包产物只保留安装包：`build.ps1` 在 NSIS 完成后删除 `dist\TelaDesktop`（新增 `-KeepApp`
  可保留；`-NoInstaller` 仍只构建免安装目录）；`dist` 只剩 `TelaDesktop-Setup-*.exe`。
- exe 与安装包的 FileVersion / ProductVersion 均为 `0.16.2`。

## 产物

| 文件 | 大小 | SHA256 |
| --- | --- | --- |
| `dist\TelaDesktop-Setup-0.16.2.exe` | 23,049,846 B | `FE6C47924E70CC71D1F7EFF28C37082F23548102EAA88F9C410907709051C753` |

安装包同时同步到 `F:\TelaStudio-发布\TelaDesktop-Setup-0.16.2.exe`（SHA256 相同）。安装包未内置
tela 引擎，首次启动可在应用内下载。

`dist\TelaDesktop\` 只是 NSIS 的输入目录：`build.ps1` 在安装包生成并同步后删除它，`dist` 只保留
安装包。需要免安装目录做冒烟或调试时用 `build.ps1 -NoInstaller` 或 `-KeepApp`。
