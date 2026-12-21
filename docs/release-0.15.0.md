# Tela Desktop 0.15.0

**发布日期**：2026-12-21
**产物**：`TelaDesktop-Setup-0.15.0.exe`（NSIS 安装包）、`TelaDesktop`（免安装目录版）

## 亮点

- **素材槽拖拽**：从资源管理器把图片 / 视频 / 音频拖入工作台、极简生成、故事板全局参考、
  RefMod、局部重绘等共用素材槽；支持参考素材、首帧 / 尾帧空卡与帧 chip，含去重、类型过滤、
  64 上限、拖入高亮与浏览器模式提示。拖拽只在桌面 WebView2 窗口可用，不复制原文件。
- **提示词 `@` 引用**：纯文本、六段式、分窗编辑器输入 `@` / 全角 `＠` 即可选择当前素材，
  插入 `<Picture N>` / `<Video N>` / `<Audio N>`；支持名称 / 编号 / 类型过滤与键盘操作。
- **引用标签着色**：提示词中的图像 / 视频 / 音频引用分别用暖色 / 冷色 / 绿色高亮；
  选区、中文 IME 与 Windows 强制高对比度模式会退回普通可见文字。
- **点击素材插入**：点击素材行、卡片或首尾帧 chip，把引用插入到当前提示词光标处；
  有选区时插入到选区末尾、不删除选中内容，`@` 查询会直接替换；没有可编辑提示词时明确提示。

## 启动修复

- 首次构建的拖放桥在后台线程读取 `CoreWebView2`，WebView2 明确禁止跨线程访问
  （`CoreWebView2 can only be accessed from the UI thread`），启动时连续重试并抛异常，
  拖放桥无法挂载。现已改为通过 WinForms `BeginInvoke` 在 UI 线程订阅
  `WebMessageReceived`；本机 GUI 冒烟已确认日志出现 `native drop: bridge attached`，
  界面正常响应。

## 素材尺寸修复

- `:match` / `:max` 等尺寸后缀只对**图片**参考有效，视频 / 音频参考不再自动写入或保留
  `sizeExpr`；`format_ref()` 在 argv 边界也会丢弃非图片 ref 的尺寸后缀，避免旧草稿或
  故事板 per-shot ref 产生 `tela: --ref '...mp4:max': ... apply to image refs only`。

## @ 弹层定位修复

- `@` 素材弹层原来用固定 `340px` 估算高度；内容较少或靠近窗口底部时，翻转到光标上方会
  偏离光标很远。现在通过 `useLayoutEffect` 测量弹层实际高度，再决定显示在下方、上方或
  夹取到窗口内；上下都放不下时保持在视口内，不再跳到屏幕外。

## 验证

- `pytest`：**1316 passed**（新增 WebView2 拖放桥与尺寸后缀测试）。
- `tsc --noEmit`：0 error。
- `pnpm build`：通过，1789 modules。
- `build.ps1 -Clean`：完整流水线通过；冒烟 `/api/health` 返回 `version 0.15.0`，
  RTX 5090 / 驱动 621.47 / 引擎 installable。

## 产物校验

| 产物 | 大小 | SHA256 |
| --- | --- | --- |
| `TelaDesktop\TelaDesktop.exe` | 13,438,624 B | `6909E3CE36AC08D80E396864DEA46A9AA5A1B15EE896C264CDCFB782E0FA1D3B` |
| `TelaDesktop-Setup-0.15.0.exe` | 22,964,498 B | `A0B8C1A70ADC4CBAE24E1CF69C03147043D2D132C2661387933C58E71CEC4961` |

免安装目录版：804 个文件 / 47,865,535 字节；exe 与安装包 `FileVersion` /
`ProductVersion` 均为 `0.15.0`。安装包同时同步到 `F:\TelaStudio-发布\`。

## 已知限制

- 浏览器模式不支持拖拽添加素材（会提示改用「添加素材」）。
- 点击素材插入与 `@` 插入走受控 `onChange`，原生 Ctrl+Z 的逐步撤销限制保留。
- 故事板逐镜提示词的 `@` / 点击插入仍未接入。
- 真实 WebView2 窗口中的拖放桥、高亮层逐行对齐、选区 / IME 行为仍需手工验收。
