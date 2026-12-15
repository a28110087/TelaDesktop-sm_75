# Tela Desktop 0.9.0

> 2026-12-15 · 应用 `0.8.0` → `0.9.0`。本轮交付 **`tela serve` 控制台**：把本地服务从
> `#/soon` 占位页变成可启动 / 停止 / 观察 / 释放显存的真实页面，并把 serve 接进
> 校验（V26）、引擎守卫与工作台互斥。

## 亮点

### 1. 服务控制台（`#/serve`）

- 启动 `tela serve`：checkpoint / preset 二选一、端口、CRF、像素格式、量化、LoRA、
  `--preload-codecs` 与高级参数（每行一个 token）。
- 状态卡：PID、端口、运行时长、显存 free/total/used、`jobs_queued` / `jobs_in_progress`、
  模型、ABI、GPU、`/health` 原始字段、子进程日志尾部（2 秒刷新）。
- **释放显存（不停止进程）**：调 `POST /free`，显示释放前后与差值。
- 端点表（`/health`、`/v1/models`、`/v1/images/generations`、`/v1/images/edits`、
  `/v1/videos`、`/v1/videos/{id}`、`/free`）与 curl 复制；ComfyUI / 脚本接入说明。
- 局域网访问默认关闭；开启要确认风险，且**每次启动**都要重新确认。页面会列出本机所有网卡地址。

### 2. 可靠性

- 就绪判定按引擎真实行为校准：**加载权重期间 `/health` 也回 200**，只有 `ready: true` 才算就绪；
  最长等 120 秒。
- `degraded` 状态：进程还在但 `/health` 连续失败；`failed` 状态带引擎日志尾部。
- 停止：先 `/free`，再 Job Object 终止进程树（3 秒后强杀）；应用退出复用同一路径。
- 引擎安装 / 切换 / 回滚 / 删除与客户端更新在 serve 运行时被拒绝（`SERVE_BUSY`），
  避免引擎文件被占用；启动 serve 时有渲染任务运行/排队返回 `SERVE_RENDER_BUSY`。
- SSE 新增 `serve.state`。

### 3. 与工作台互斥

- serve 运行时点「开始生成」→「停止 serve 并继续」确认框；批量生成直接提示先停服务。
- `V26_SERVE_RUNNING` 不再恒假，修复跳转指向 `#/serve`。

## 升级说明

- 设置新增 `serve: { port, allowLan }`；老 `settings.json` 会用默认值深合并，不需要手动迁移。
- `#/soon/serve` 仍然可用，会重定向到 `#/serve`。
- 版本号四处在 `0.9.0`：`app/__init__.py`、`web/package.json`、`build.ps1`、NSIS。

## 验证

- `pytest` 929 passed；`tsc --noEmit` 与 Vite build 通过。
- 真实引擎 `0.5.18`（RTX 5090 + `F:\Workspace\tela-models`）实测：
  启动 → 约 13 s ready → `/free` 回收约 11.3 GB → 停止。
- **未验证**：局域网 `--listen 0.0.0.0` 的跨设备访问、打包后 WebView 界面的完整点击流程。

## 仍未做

- serve 的在线试调表单（端点卡只给 curl 复制）。
- 局部重绘 / FaceFix、RefMod 批量创建与外部导入、模型离线 zip 导入、提示词库、
  `tela quantize` 向导。

## 产物

- `dist\TelaDesktop\TelaDesktop.exe` —— 免安装目录版（`0.9.0`）。
- `dist\TelaDesktop-Setup-0.9.0.exe` —— NSIS 安装包。
- `F:\TelaStudio-发布\TelaDesktop-Setup-0.9.0.exe` —— 发布副本。
