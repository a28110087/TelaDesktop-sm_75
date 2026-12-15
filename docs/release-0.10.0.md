# Tela Desktop 0.10.0 · 提示词库 C07 与 RefMod F05

发布日期：2026-12-15
上一版本：`0.9.0`（`tela serve` 控制台）

## 新增

### 提示词库（C07）

- 工作台提示词卡片新增「提示词库」按钮：保存当前整段、新建短片段、编辑用户条目；按标题、
  正文或标签搜索，按标签筛选，追加到末尾或替换整段后插入当前提示词。
- 用户条目存 `config/prompts/<id>.json`（标题 / 正文 / 标签 / 可选模式），原子写、正文上限 64 KiB。
- 导入 / 导出 `.json`：导出只包含用户条目；导入逐条新建，坏条目跳过并计数。
- 6 条只读内置模板：H3 三字段、Ref2VA 六段式、角色参考、单镜片段、台词片段、负面提示词。

### RefMod 批量与迁移（F05）

- RefMod 页头「批量创建」：一次多选图片（最多 50），一图一个 `tela refmod` 任务；
  共享 concept / dtype / frames，逐个修改输出名；重名或目标已存在在入队前拦截。
- 「导入 RefMod」：把外部 `.safetensors` 复制进主模型根 `refmods/`，只接受带 `refmod_meta`
  头的文件；同名默认拒绝，可勾选覆盖；一次最多 50 个。

### 界面

- 生成页「生成模式」卡片移除 P0 徽标（后端 `p0` 元数据保留，不再显示）。

## 接口

- `GET /api/prompts`、`POST /api/prompts`、`DELETE /api/prompts/{id}`、
  `POST /api/prompts/import`、`POST /api/prompts/export`。
- `POST /api/refmods/batch`、`POST /api/refmods/import`。
- 详见 `docs/api.md` §4.2 / §4.3。

## 验证

- `pytest` **931 passed**（新增 2 条 C07 / F05 测试）。
- `tsc --noEmit` 通过；Vite build 通过。
- `build.ps1 -SkipWeb` 通过：PyInstaller 应用 + 冒烟 health + NSIS 安装包。
- 真实引擎 `0.5.18` 下的 RefMod 批量任务与外部导入尚未逐项点验；导入 / 批量逻辑由
  fake 引擎测试覆盖。

## 产物

- `dist\TelaDesktop\TelaDesktop.exe`（免安装目录版，`0.10.0`）
- `dist\TelaDesktop-Setup-0.10.0.exe`（22,718,998 字节，SHA256 `9A60D3DA…6D3716`）
- `F:\TelaStudio-发布\TelaDesktop-Setup-0.10.0.exe`

## 已知边界

- 提示词库没有版本历史、云端同步或按模式自动推荐。
- RefMod 导入不做跨盘移动 / 批量删除；批量创建每个任务仍走串行队列。
- 其余未完成项（局部重绘 · FaceFix、模型离线 zip、量化向导、serve 在线试调）不变。
