# 素材拖拽、引用标签着色与点击插入 · 可行性评估与实现方案

> 状态：**已实现（2026-12-21）**。四项功能均已落代码并升级到 `0.15.0`；桌面 WebView2
> 的拖放消息桥与内联高亮需要在真机窗口做最终手工验收（见 §8.3）。
> 结论先说：**四个功能都可行**。功能 1 只在桌面 WebView2 窗口成立，且必须绕开
> 当前 CSP 对 `eval` 的限制，用一个很窄的 WebView2 原生消息桥；功能 2 / 3 / 4
> 纯前端，不需要新接口、不需要新依赖。

---

## 0. 结论摘要

| # | 功能 | 可行性 | 关键依据 | 主要风险 | 首版范围 |
| --- | --- | --- | --- | --- | --- |
| 1 | 单图 / 首尾帧 / 全能参考的素材槽支持拖拽添加 | **可行（桌面窗口）** | WebView2 的 `postMessageWithAdditionalObjects` 能把 `File` 的本地绝对路径交给 Python；Python 已有 `MediaGuard.remember_many()` 与 `/api/media/probe` 可复用 | 浏览器模式拿不到路径；pywebview 6.2 的 DOM 拖放 API 依赖 `eval`，与 `script-src 'self'` 冲突；需要 0.5 天 spike 验证原生消息桥 | 只支持桌面 WebView2；浏览器模式给明确提示，不做文件复制上传 |
| 2 | 提示词输入通过 `@` 触发素材选择 | **可行（纯前端）** | 提示词已有稳定的 `<Picture N>` / `<Video N>` / `<Audio N>` 编号规则；`AssetSlots` 已有槽位编号和素材顺序 | 光标定位、中文 IME、分段 / 分窗编辑器的文本重组、素材重排后的编号漂移 | 工作台 / 极简生成 / 局部重绘的 `PromptEditor`；故事板逐镜提示词后置 |
| 3 | 提示词里的图像 / 视频 / 音频引用标签颜色区分 | **可行（纯前端，需 spike）** | `textarea` 不能直接给子串上色；用同字体的高亮层 + 透明文字 textarea 可做内联着色 | 折行 / 滚动 / 选区 / IME 对齐；高对比度模式；原生 textarea 的可访问性 | `PromptEditor` 三个编辑面全部着色；高亮层失败时降级为彩色引用 chip 条 |
| 4 | 点击素材槽中的素材，把引用插入到光标处 | **可行（纯前端）** | 已有 `MentionTextarea` 的“按光标插入”能力，可抽成共享的 prompt insertion target；素材标签已由 `assetRefs` 统一生成 | 哪个输入框算“当前光标”、失焦后的 selection、选中文本时是否替换、无 PromptEditor 的页面 | 工作台 / 极简生成 / 局部重绘 / 提示词助手（有 PromptEditor 的页面）；故事板全局参考不启用 |

**推荐决策**：功能 1 采用「WebView2 原生消息桥 + Python 侧路径收集 + `run_js` 回传」，
不新增 HTTP 端点、不放开 CSP、不把大文件复制进数据目录；功能 2 采用「textarea +
光标定位浮层 + 纯函数编号/插入逻辑」，不引入富文本编辑器。功能 3 采用「高亮层 +
透明 textarea」做内联着色，选区 / IME / 高对比度模式自动退回普通文本；功能 4 复用
同一个插入通道，点击素材行 / 卡片 / 帧 chip 均可插入，但只在存在 PromptEditor 的
页面显示插入 affordance。

---

## 1. 需求拆解

### 1.1 术语

- **单图**：`i2v`（首帧生视频）。极简生成只显示 `firstFrame`；工作台当前默认
  同时显示首帧 / 尾帧两个按钮（`AssetSlots` 的 `frames` 默认值），本方案不改这个
  既有行为，只给两个槽都加拖放目标。
- **首尾帧**：`fl2va-keyframes`，素材槽显示 `firstFrame` / `lastFrame`。
- **全能参考**：极简生成里的 `ref2va-multi`（工作台叫「多参考生视频」），素材槽显示
  有序 `refs`，图片 / 视频 / 音频分别编号为 `<Picture N>` / `<Video K>` / `<Audio N>`。
- **素材槽**：`web/src/components/workbench/AssetSlots.tsx`，被工作台、极简生成、
  故事板全局参考、RefMod、局部重绘、提示词助手共用。
- **提示词编辑器**：`web/src/components/workbench/PromptEditor.tsx`，有纯文本、
  六段式 / H3 三字段、分窗三种编辑面。

### 1.2 目标

1. 从资源管理器（或任何能提供真实本地文件路径的来源）把文件拖到素材槽，直接加入
   `refs` / `firstFrame` / `lastFrame`，不复制文件、不打断当前编辑。
2. 在提示词输入框里输入 `@`，弹出当前可用素材的编号列表；选择后插入
   `<Picture N>` / `<Video K>` / `<Audio N>`，插入后光标停在新标签之后。
3. 提示词里的 `<Picture N>` / `<Video N>` / `<Audio N>` 在编辑时用颜色区分：
   图像=暖色、视频=冷色、音频=绿色；编辑、滚动、分区 / 分窗都要一致。
4. 点击素材槽里的任意素材（行、卡片或帧 chip），把它的引用标签插入到提示词
   当前光标 / 选区位置；没有光标时给出明确提示，不猜位置。

### 1.3 非目标（首版明确不做）

- 拖拽排序已有素材（继续用上移 / 下移按钮）。
- 拖入文件夹并递归展开。
- 从浏览器标签页拖 URL、从压缩包拖“虚拟文件”、从邮件客户端拖未落盘的附件。
- 浏览器模式（`--browser`）的“先上传再引用”。这需要新的落盘/清理生命周期，
  与当前“路径引用、零复制”的模型不同，单独立项。
- 故事板每镜 `ShotCard` 的自定义参考区（它的编号是「全局参考 + 本镜参考」，
  与工作台不是同一套 UI，后续复用本文的纯函数与菜单组件即可）。
- 素材重排后自动改写提示词里的编号（危险且不可逆，首版只提示、不自动改）。
- 把提示词改成 contenteditable / 富文本编辑器；首版只在 textarea 上做视觉高亮，
  文字内容、撤销、粘贴、IME 全部保持原生 textarea 行为（仅着色，不改语义）。
- 引用标签的点击跳转 / 悬浮预览 / 拖拽排序；标签只是彩色文本。

---

## 2. 现状核对

### 2.1 素材槽已有的能力

`web/src/components/workbench/AssetSlots.tsx`：

| 能力 | 位置 | 复用方式 |
| --- | --- | --- |
| 原生文件选择 + 类型探测 + 追加 | `pick()`，199–245 行 | 抽出“给定路径列表 → 追加素材”的公共函数，拖拽与对话框共用 |
| 首帧 / 尾帧选择 | `pickFrame()`，293–320 行 | 复用探测与 `getLatestSpec()` 逻辑 |
| 槽位编号 | `slotLabelFor()`，367–375 行 | 抽到 `web/src/lib/assetRefs.ts`，与 @ 菜单共用；顺带把音频从 `A` 改成 `A1..AN` |
| 探测缓存 | `probes` state + `probeAssets()`，174–197 行 | 拖拽后同样先写缓存，避免“读取中…”闪烁 |
| 作品库选择 | `addFromLibrary()`，247–291 行 | 拖拽的去重 / 提示文案参考它 |
| 模式显隐 | `inputs` / `frames`，144–147 行 | 拖放目标必须遵守同一套显隐规则 |

`app/media.py` 的 `MediaGuard`（226–277 行）负责预览白名单，来源包括：

1. 模型根 / 输出根 / 数据根之下的路径；
2. 应用“记住”的、用户刚通过原生选择框选过的路径。

`/api/media/preview` 在 `app/server.py` 里另外还放行草稿引用与任务产物，但**新拖入的
任意路径不在其中**。因此拖拽加入的路径必须在预览前被记住，否则缩略图会 403。
`/api/media/probe` 只读元数据、不做白名单，正好可以先探测；`remember_many()` 由主进程
直接调用即可，不需要新端点。

### 2.2 提示词编辑器已有的能力

`web/src/components/workbench/PromptEditor.tsx`：

- 纯文本 `textarea`：231–240 行。
- 六段式 / H3 三字段逐段 `textarea`：313–337 行，写入通过 `setSection()` 重组整段提示词。
- 分窗逐段 `textarea`：242–304 行，写入通过 `writeBeats()` 用 ` || ` 重组。
- 已有 `<Picture N>` 计数与台词标签提示：340–373 行。
- 所有写入都从 `latestSpec()` 读最新 Spec，避免校验响应回写时互相覆盖。
- 三个编辑面都是原生 `textarea`：`value` 是纯文本，**不能直接给其中的标签上色**；
  这是功能 3 要解决的核心限制。功能 4 的“光标位置”也只能从 textarea 的
  `selectionStart/End` 读取，不能从 DOM 选区读。

### 2.3 编号规则（必须严格复用）

`app/validate.py` 的 `_rule_picture_refs()`（794–817 行）与
`app/prompt_h3.py` 的 `labels_for()`（241–283 行）共同定义了：

- 有图片 / 视频 / 音频参考时：
  - 图片按 `refs` 里图片出现顺序编号 `<Picture 1..N>`；
  - 视频单独编号 `<Video 1..K>`；
  - 音频单独编号 `<Audio 1..M>`。
- 没有图片 / 视频参考、只有关键帧时：
  - `firstFrame` → `<Picture 1>`；
  - `lastFrame` → 有首帧时 `<Picture 2>`，只有尾帧时 `<Picture 1>`。
- 首尾帧与图片 / 视频参考混用会被规则 6 阻断，因此 @ 菜单不能把两套编号混在一起展示。

`<!-- 说明：音频槽当前的徽标只是 "A"；插入标签需要 A1..AN，所以首版统一改成 A1..AN。 -->`

### 2.4 运行环境与安全约束

- `requirements.txt`：`pywebview>=6.2,<7`。
- `app/main.py` 的 `_run_window()`（402–452 行）以 `gui="edgechromium"` 启动
  WebView2；`ctx` 已经传进来，可以直接访问 `ctx.media`。
- `app/server.py` 的 `PAGE_CSP`（1216–1220 行）是
  `script-src 'self'`，**没有 `'unsafe-eval'`**。
- 本地 API 的会话 Cookie / Origin 白名单 / 路径白名单都不能因为拖拽而放宽。
- 不引入新的 HTTP 端点可以避免扩大 API 攻击面，这是本方案的一个硬目标。

---

## 3. 可行性评估

### 3.1 功能 1 的核心难点：Web 层拿不到绝对路径

浏览器的 `File` 对象出于安全原因**不暴露本地绝对路径**。WebView2 里同样如此：
`File.path` 是 Electron 的扩展，不是 Chromium / WebView2 的标准。因此纯前端
`drop` 事件只能拿到文件名和字节，拿不到 `D:\素材\角色.png`，而 Spec、校验、命令
预览、引擎参数全部需要真实路径。

pywebview 5.0+ 确实支持“拖放得到完整路径”，但官方路径是 **Python 侧的
`DOMEventHandler`**：`event['dataTransfer']['files'][0]['pywebviewFullPath']`
只在 Python 侧可用。详见：

- <https://pywebview.flowrl.com/examples/drag_drop.html>
- <https://pywebview.flowrl.com/blog/pywebview5.html>
- <https://pywebview.flowrl.com/guide/faq>

这条官方路径在当前应用里有一个硬阻塞：pywebview 6.2 的 `Element.on()` 内部用
`window.evaluate_js()` 注册 JS 监听器，而 `evaluate_js` 会把代码包进 `eval()`；
当前 CSP 没有 `unsafe-eval`。pywebview 文档也明确把 `run_js` 作为 CSP 受限页面的
替代（`evaluate_js` 需要 eval）。因此：

> **不能直接照搬 pywebview 的 DOMEventHandler 示例；放开 `unsafe-eval` 也不接受。**

### 3.2 可选方案对比

| 方案 | 机制 | 优点 | 缺点 | 结论 |
| --- | --- | --- | --- | --- |
| A. HTML5 `File` + 上传 | `drop` → `FormData` → 新端点落盘 → Spec 引用副本 | 浏览器 / 桌面统一 | 复制 GB 级视频；需要上传进度、临时目录、孤儿清理、磁盘配额；Spec 不再引用用户原文件；与“作品库/输出目录”模型冲突 | 不采用 |
| B. pywebview `DOMEventHandler` | Python 注册 document `drop`，读 `pywebviewFullPath` | 官方 API，代码最少 | 6.2 的 `Element.on()` 走 `evaluate_js`/`eval`，被 CSP 阻断；升级/改 CSP 都不可取 | 不采用（除非 spike 证明 WebView2 注入脚本不受 CSP 影响；不作为主方案） |
| C. WebView2 原生消息桥 | JS `drop` → `chrome.webview.postMessageWithAdditionalObjects('FilesDropped', files)`；Python 订阅 `CoreWebView2.WebMessageReceived`，从 `AdditionalObjects[].Path` 取路径，`ctx.media.remember_many()` 后 `run_js` 回传给前端 | 零复制；CSP 安全；不新增 HTTP 端点；路径由 WebView2 亲自提供，页面无法伪造任意路径 | 依赖 `window.native.webview.CoreWebView2` 与 pywebview 的 `FilesDropped` 消息约定；只在 WebView2 桌面窗口成立 | **采用** |
| D. WinForms `DragDrop` 事件 | 在 WebView2 控件上挂 `DragEnter` / `DragDrop`，`DataFormats.FileDrop` | 完全原生，不依赖 pywebview | WebView2 默认自己处理拖放，宿主事件是否触发受 `AllowExternalDrop` / 运行时版本影响；可能干扰页内 HTML5 拖放 | 备选（B/C 都失败时再评估） |
| E. 只做作品库选择 | 复用现有 `LibraryPickerDialog` | 零风险 | 不满足“从资源管理器拖入”的需求 | 不够 |

### 3.3 选定方案的数据流

```text
资源管理器拖入
  │
  ├─(1) 页面 JS 捕获 dragenter/dragover/drop
  │      · dataTransfer.types 含 Files 时才 preventDefault
  │      · 记录当前命中的 [data-drop-zone] → activeZoneId
  │      · drop 时同步调用：
  │        chrome.webview.postMessageWithAdditionalObjects("FilesDropped", e.dataTransfer.files)
  │
  ├─(2) WebView2 触发 CoreWebView2.WebMessageReceived
  │      · pywebview 自己的 handler 看到 "FilesDropped"，但 _dnd_state.num_listeners == 0，直接返回
  │      · 我们的 handler 读到 AdditionalObjects[].Path（真实绝对路径）
  │
  ├─(3) Python
  │      · 过滤 CoreWebView2File、去重、上限 64
  │      · ctx.media.remember_many(paths)      ← 预览白名单
  │      · window.run_js(`window.__telaNativeDrop({paths:[...]})`)
  │        （run_js 走 ExecuteScriptAsync，不包 eval，CSP 安全）
  │
  ├─(4) 前端原生拖放桥
  │      · 读取 activeZoneId
  │      · 找到注册的 useDropZone 处理器
  │
  └─(5) AssetSlots
         · api.probeAssets(paths)
         · 过滤 kind、去重、按目标写入 refs / firstFrame / lastFrame
         · onChange(latestSpec) → 草稿自动保存
         · 缩略图走 /api/media/preview（路径已被 remember）
```

### 3.4 为什么这条桥是安全的

- 页面**不能**凭空构造 `CoreWebView2File` 的 `Path`；它只能把用户实际选中 / 拖入的
  `File` 交给宿主。恶意脚本最多把用户已经选过的文件再报一次，不能读取任意路径。
- Python 只把 `AdditionalObjects` 里确实是 `CoreWebView2File` 的 `Path` 加入
  `MediaGuard`；不接受字符串路径。
- 不新增 HTTP 端点，不改变 Cookie / Origin / CSP / 路径白名单。
- `run_js` 里只放 JSON（`ensure_ascii=True`），前端只接受字符串数组，长度上限 64。
- 不记录完整路径到 info 日志；只记数量，路径放 debug。

### 3.5 功能 2 的可行性

不需要后端：

- 素材编号在 `spec.refs` / `spec.firstFrame` / `spec.lastFrame` 里已经完整；
- 提示词是纯文本，插入标签不会破坏 Spec；
- 校验已经能识别 `<Picture N>`，越界会由 V19 阻断；
- `<Video N>` / `<Audio N>` 后端暂无范围校验，但 @ 菜单只会插入当时合法的编号；
  素材重排后的漂移用一个前端“悬空标签”提示兜底（见 5.6）。

技术难点只有两个，都是前端可控的：

1. **光标定位**：`textarea` 没有原生的“光标屏幕坐标”。用镜像 `div` 复制字体、
   行高、内边距、宽度和 `white-space: pre-wrap`，测量光标处 `span` 的
   `offsetTop/offsetLeft`，再加 textarea 的 `getBoundingClientRect()` 与
   `scrollTop`。测量失败时退化为“贴 textarea 左下角”。
2. **受控 textarea 的光标恢复**：插入后父组件会重渲染，`setSelectionRange` 必须在
   `useLayoutEffect` 里、等新 `value` 落地后执行；分区 / 分窗模式还要按段 / 按 beat
   找回位置。

### 3.6 风险矩阵

| 风险 | 概率 | 影响 | 缓解 |
| --- | --- | --- | --- |
| `CoreWebView2.WebMessageReceived` / `AdditionalObjects` 在当前运行时不可用 | 低 | 功能 1 不可用 | 启动时能力检测；失败时禁用拖拽并 toast「当前 WebView2 版本不支持拖拽，请用「添加素材」」；保留方案 D 作为备选 |
| pywebview 未来小版本改 `window.native` 或 `FilesDropped` 约定 | 低 | 桥失效 | 依赖锁在 `<7`；桥只认 `AdditionalObjects`，消息名可配置；加一条集成自检 |
| 页面 JS 拿不到 `drop`（被 WebView2 吞掉） | 低 | 功能 1 不可用 | spike 先验证；必要时改用方案 D |
| 浏览器模式用户以为可以拖 | 中 | 体验落差 | 拖入时明确 toast「桌面窗口才支持拖拽；浏览器模式请点「添加素材」」 |
| 大视频探测慢（ffprobe） | 中 | 界面像卡住 | 复用现有 `busy` 状态、显示「正在读取素材信息…」、上限 64；探测在后台线程池 |
| 光标浮层定位偏 / 抖动 | 中 | @ 菜单难用 | 镜像测量 + 贴边翻转 + 测量失败退化；菜单在 textarea 滚动 / 窗口 resize 时关闭 |
| 中文 IME 组合期间误触发 | 中 | 输入被打断 | `compositionstart/end` 守卫；组合结束后再检查 |
| 素材重排后提示词编号漂移 | 中 | 生成结果不对 | 菜单显示当前映射；`PromptEditor` 显示悬空 `<Video>`/`<Audio>` 警告；不自动改写 |
| 高亮层与 textarea 折行 / 滚动错位 | 中 | 文字与光标错位、不可编辑 | 同字体 / 同 padding / 同宽度；ResizeObserver + 滚动平移；spike 不过降级 chip 条 |
| 透明 textarea 导致选区 / IME 不可见 | 中 | 无法选中 / 无法输入中文 | `.is-selecting` / `.is-composing` 恢复普通文字；强制高对比度媒体查询 |
| 点击素材插入到错误的编辑器 | 中 | 内容写错段 | 只有 focus 过才激活；注册 ≠ 激活；无 active 时提示而非猜 |
| 点击素材误删选中文本 | 中 | 丢失用户输入 | 插到选区末尾，不删除选中文本 |
| 点击行内按钮误触发插入 | 中 | 勾选 / 改尺寸 / 删除被干扰 | `closest("button,input,label,a,select,textarea")` 排除；按钮 `stopPropagation` |
| 无 PromptEditor 页面出现插入按钮 | 低 | 点了没反应 | `usePromptTargetsAvailable()` 控制显示 |
| 分段 / 分窗写入导致光标跳位 | 中 | 编辑体验差 | `useLayoutEffect` + 按段 / beat 恢复；找不到时定位到标签文本 |

### 3.7 实施前必须做的 spike（0.5 天）

在真实 WebView2 窗口里做一个一次性验证页（`python -m app.main --dev`，临时
`window.run_js` 注入，不提交代码）：

1. 页面 `drop` 事件能触发，`dataTransfer.files` 非空。
2. `window.chrome.webview.postMessageWithAdditionalObjects("FilesDropped", files)`
   不抛错。
3. Python 的 `WebMessageReceived` 能收到 `AdditionalObjects`，且每项有
   `Path`（中文路径、空格路径、UNC 路径各一）。
4. pywebview 自己的 handler 不报错（`_dnd_state.num_listeners == 0` 时静默返回）。
5. `window.run_js("window.__telaNativeDrop && ...")` 能在当前 CSP 下执行。
6. 连续快速拖入两批文件，`WebMessageReceived` 顺序与路径不丢。

**任何一条不成立**：
- 3 不成立 → 改用方案 D（WinForms `DragDrop`），或降级为“仅按钮选择”；
- 5 不成立 → 检查 `run_js` 是否被 CSP 影响，必要时把桥改成 Python 侧队列 +
  前端轮询（仍不放开 CSP）；
- 1 / 2 不成立 → 功能 1 首版不做，先交付功能 2。

---

## 4. 交互设计

### 4.1 拖拽素材

#### 参考素材槽（`refs`）

- 整块素材列表 / 空态是拖放目标；拖动文件进入时：
  - 虚线边框变成 `--accent` 实线，背景 `--accent-dim`；
  - 中央显示「松开以添加 N 个素材」（N 取 `dataTransfer.items.length`，取不到就
    「松开以添加素材」）。
- 松开后：
  - 支持图片 / 视频 / 音频；按拖入顺序追加到 `refs` 末尾；
  - 已存在的同路径文件跳过，toast「已跳过 N 个已在素材槽中的文件」；
  - 不支持的类型 / 缺失文件 / 文件夹跳过，toast 汇总数量；
  - 全能参考的 `defaultSizeExpr`（极简生成是 `max`）同样应用到新加入的图片 / 视频；
  - 探测期间显示 `busy`，按钮禁用；完成后行内显示尺寸 / 时长 / 文件大小。
- 拖入多选时保持 `dataTransfer.files` 顺序；用户可以用上移 / 下移调整编号。

#### 首帧 / 尾帧槽（`frames`）

当前只有“首帧 / 尾帧”按钮，没有可见的空槽。改造为：

- 极简生成的 `i2v`：只显示一个「首帧」虚线卡片；工作台沿用现有的首帧 / 尾帧
  两个槽（`frames` 默认值），两个槽都可拖放；多出的尾帧槽只是“可选约束”，
  不会改变 `i2v` 的必填项。
- `fl2va-keyframes`：显示「首帧」「尾帧」两张虚线卡片；
- 空卡片本身是拖放目标，点击仍打开原生选择框；
- 已有帧时，帧 chip 也是拖放目标：拖到哪个 chip 就替换哪个；
- 拖到两张卡片之间的区域（未命中具体卡片）时：
  - 有空位：按「首帧 → 尾帧」顺序填充；
  - 两个都满：toast「请拖到具体首帧 / 尾帧上替换」，不改数据；
- 一次拖入多张图：只取需要的数量，多余图片 toast 说明被忽略；
- 拖入视频 / 音频到帧槽：toast「首尾帧只接受图片」；
- 拖入 1 张图到 `fl2va` 的空区域：填首帧；再拖 1 张填尾帧（符合“先首后尾”的直觉）。

#### 极简生成（`layout="cards"`）

- 卡片网格整体作为 `refs` 拖放目标，视觉同上；
- 帧卡也改成同风格的虚线卡片，不再只有按钮；
- 页面每次打开重置、切模式清空不兼容素材的现有逻辑不变；拖入后仍走 `applySpec()`。

#### 其他复用页面

`AssetSlots` 一处改造自动覆盖：

- 工作台（`Generate.tsx`）
- 极简生成（`Minimal.tsx`）
- 故事板全局参考（`Storyboard.tsx`，`variant="block"`）
- RefMod 参考素材（`RefMod.tsx`）
- 局部重绘 / FaceFix（`Inpaint.tsx`）
- 提示词助手输入页（`PromptAssistantPanel.tsx`）

### 4.2 拖拽的通用状态

- `disabled` 的素材槽不接受拖放，toast「当前状态下不能修改素材」。
- 上一批还在探测时，新拖入被拒绝并 toast「正在读取上一批素材，请稍候」。
- 拖到页面空白处：不阻止默认行为之外的任何操作，松手后 toast
  「请把文件拖到素材槽区域」。
- 拖到浏览器模式：toast「拖拽添加素材需要桌面窗口；当前是浏览器模式，请点击
  「添加素材」」。
- 拖入文件夹：toast「暂不支持文件夹，请拖入具体文件」。
- 拖入虚拟文件（无本地路径）：toast「该来源没有本地文件路径，请先保存到磁盘」。

### 4.3 `@` 触发

#### 触发条件

- 光标前最近的字符是 `@` 或全角 `＠`；
- `@` 位于行首，或前面是空白 / `(` `（` `[` `【` `、` `,` `，` `:` `：`；
- `@` 到光标之间没有空白，查询串最长 32 字符；
- 中文输入法组合期间（`compositionstart` 到 `compositionend`）不触发；
- 当前编辑器没有可引用素材时仍打开，但显示空态，教用户先加素材。

#### 菜单内容

按当前 Spec 生成，顺序即编号顺序：

```text
参考素材
  P1  <Picture 1>  hero.png     图片 · 仅提示词
  V1  <Video 1>    walk.mp4     视频 · 12.3s
  A1  <Audio 1>    voice.wav    音频
关键帧（仅在没有图片/视频参考时）
  P1  <Picture 1>  first.png    首帧
  P2  <Picture 2>  last.png     尾帧
```

- 每项左侧缩略图（图片用 `/api/media/preview`，视频 / 音频用图标），中间等宽标签，
  右侧文件名与类型徽标；标签颜色与正文里的 `<Picture>` / `<Video>` / `<Audio>`
  完全一致（见 §4.5）。
- 有 `promptOnly` 的项加「仅提示词」徽标。
- 首尾帧与图片 / 视频参考混用时，不展示关键帧分组，并在菜单底部提示
  「已有参考素材，首尾帧不参与 Picture 编号（混用会被校验阻断）」。
- 菜单底部固定提示：「↑↓ 选择 · Enter 插入 · Esc 关闭 · 素材顺序变化后编号会变」。

#### 过滤与排序

- 空查询：展示全部。
- 查询匹配：
  - 标签：`p1` / `picture 1` / `<picture 1>` / `图1` / `图片1`；
  - 类型：`图` / `图片` / `image` / `视频` / `video` / `音频` / `audio`；
  - 关键帧：`首` / `首帧` / `first` / `last` / `尾` / `尾帧`；
  - 文件名子串（大小写不敏感）。
- 排序权重：标签完全匹配 > 标签前缀 > 文件名前缀 > 文件名子串；同权重保持槽位顺序。
- 无匹配：菜单内显示「没有匹配的素材」，不关闭。

#### 选择与插入

- 鼠标点击 / `Enter` / `Tab` 插入；`↑` `↓` 移动；`Esc` 关闭；点击外部关闭。
- 插入内容：选中项的完整标签，例如 `<Picture 1>`，后面补一个空格；
- 用标签替换从 `@` 到光标的整段查询；
- 插入后光标停在标签 + 空格之后，焦点留在原 textarea；
- 纯文本 / 六段式 / 分窗三种编辑器行为一致；分区模式只改当前段，分窗模式只改当前 beat；
- 菜单打开时 `Enter` 不换行；没有候选项时 `Enter` 关闭菜单并恢复换行。

#### 可访问性

- textarea：`aria-autocomplete="list"`、`aria-expanded`、`aria-controls`、
  `aria-activedescendant`。
- 菜单：`role="listbox"`；项：`role="option"`、`aria-selected`。
- 选中项自动 `scrollIntoView({block:"nearest"})`。
- 所有操作都能只用键盘完成；鼠标点击用 `onMouseDown + preventDefault`，避免
  textarea 先失焦导致选择丢失。
- 颜色只使用三套主题令牌，不写死。

### 4.4 文案

| 场景 | 文案 |
| --- | --- |
| 空素材槽 | 把图片 / 视频 / 音频拖到这里，或点击「添加素材」 |
| 空帧槽（单图） | 拖入一张首帧图片，或点击选择 |
| 空帧槽（首尾帧） | 拖入首帧 / 尾帧图片，或点击选择 |
| 拖拽悬停 | 松开以添加 N 个素材 |
| 已存在 | 已跳过 N 个已在素材槽中的文件 |
| 类型不支持 | 已跳过 N 个不支持的文件 |
| 文件夹 | 暂不支持文件夹，请拖入具体文件 |
| 浏览器模式 | 拖拽添加素材需要桌面窗口；请点击「添加素材」 |
| @ 无素材 | 还没有可引用的素材。先在素材槽添加图片、视频或音频。 |
| @ 无匹配 | 没有匹配的素材 |
| 悬空标签 | 提示词引用了 `<Video 2>`，但当前只有 1 个视频参考；请补充素材或删除引用。 |
| 点击插入成功 | 不弹 toast（连续插入不刷屏），行 / 按钮给一次 600 ms 的 `is-inserted` 高亮 |
| 点击插入无光标 | 先点击提示词输入框，把光标放到要插入的位置 |
| 点击插入无编辑器 | 当前页面没有可编辑的提示词输入框 |

### 4.5 引用标签着色

#### 颜色约定

| 标签 | 语义色 | 令牌 | 视觉 |
| --- | --- | --- | --- |
| `<Picture N>` | 暖色 / 琥珀 | `--ref-picture`（映射 `--accent`） | 琥珀文字 + 极淡琥珀底 + 点状下划线 |
| `<Video N>` | 冷色 / 蓝紫 | `--ref-video`（映射 `--info`） | 蓝紫文字 + 极淡蓝紫底 + 点状下划线 |
| `<Audio N>` | 绿色 | `--ref-audio`（映射 `--success`） | 绿色文字 + 极淡绿底 + 点状下划线 |

- 颜色只是**辅助**：标签本身仍写着 `Picture` / `Video` / `Audio`，不依赖颜色区分，
  满足色觉障碍用户。
- 三套主题都定义 `--ref-picture` / `--ref-video` / `--ref-audio` 及其 `-dim` /
  `-border`，不在组件里写死色值。
- 标签不做加粗、不加 padding / border：内联元素的盒模型变化会改变折行，必须让
  高亮层与 textarea 的文本宽度完全一致；只用 color / background / text-decoration。
- 高亮层和 textarea 都使用同一套 `font-family` / `font-size` / `line-height` /
  `letter-spacing` / `tab-size` / `padding` / `white-space: pre-wrap` / `word-break`。

#### 编辑中的表现

- 默认：textarea 文字透明、`caret-color` 正常；高亮层显示普通文字 + 三个彩色标签。
- 选区：`selectionStart !== selectionEnd` 时进入 `is-selecting`，高亮层隐藏、textarea
  文字恢复可见，保证选中文本可读；选区塌陷后恢复。
- 中文 IME：`compositionstart` 进入 `is-composing`，高亮层隐藏、textarea 文字可见；
  `compositionend` 恢复。避免组合中的候选字被透明文字隐藏。
- 滚动：textarea `scroll` 事件同步高亮层内容的 `translate(-scrollLeft, -scrollTop)`。
- 缩放 / 手动拖高：`ResizeObserver` 同步高亮层宽高；textarea 的滚动条宽度变化后
  重新测量 `clientWidth`。
- 高对比度模式：`@media (forced-colors: active)` 下隐藏高亮层、textarea 文字使用
  `CanvasText`，不依赖颜色。
- 打印 / 导出命令不受影响：着色只发生在 UI 层，`spec.prompt.text` 不变。

#### 降级

如果 spike 发现高亮层在某个 WebView2 版本上无法稳定对齐（折行、滚动、IME），
降级为「普通 textarea + 彩色引用 chip 条」：

- 在提示词编辑器下方显示一行 `P1` / `V1` / `A1` 彩色 chip；
- chip 仍按类型着色，并显示文件名；
- 不改变提示词正文；功能 4 的点击插入不受影响。

### 4.6 点击素材插入引用

#### 触发面

- 参考素材行（`rows` 布局）：整行可点；行内右侧出现 `AtSign` 按钮。
- 参考素材卡（`cards` 布局）：卡片可点；卡片操作区出现 `AtSign` 按钮。
- 已有首帧 / 尾帧 chip：chip 可点；旁边出现 `AtSign` 按钮。
- 空帧卡 / 空素材槽没有可引用素材，不触发。

#### 插入目标

- 插入到**最后获得焦点的提示词 textarea** 的光标处；纯文本、六段式、分窗都算。
- 如果该编辑器此刻有选中文本：**不删除选中文本**，插到选区末尾（避免误删；
  只有 @ 菜单的查询串会被替换）。
- 如果 @ 菜单正开着：点击素材等同选中菜单项，替换从 `@` 到光标的查询串，
  不把 `@p1` 留在正文里。
- 如果当前没有任何提示词 textarea 获得过焦点：不猜位置，toast
  「先点击提示词输入框，把光标放到要插入的位置」。
- 如果当前页面没有 `PromptEditor`（例如故事板全局参考）：不显示插入按钮，
  行 / 卡保持普通展示，不弹无意义提示。

#### 点击与文本选择

- 只响应主键（`event.button === 0`）。
- 忽略 `event.detail > 1`，避免双击第一下已插入、第二下又插一次。
- 点击落在 `button` / `input` / `label` / `a` / `select` / `textarea` 内时，不触发
  插入（勾选「仅提示词」、改尺寸、上移下移、删除都不能误插）。
- 如果用户正在拖选文件名 / 元数据（`window.getSelection()?.toString()` 非空），
  不触发插入。
- 行本身不做键盘焦点；键盘 / 读屏用户使用行内 `button`，`aria-label` 写明
  「插入 `<Picture 1>` 到提示词」。
- 插入成功后：`textarea.focus({preventScroll:true})` +
  `scrollIntoView({block:"nearest"})`，光标停在标签 + 空格之后；不弹 toast。
- 连续点击多个素材：按点击顺序插入，每次都基于最新的 textarea value 重新计算，
  不缓存旧的 selection 文本。

#### 与 @ 的关系

- 两者共用 `MentionTextarea` 的 `insertAtCaret(text)` 与 `replaceRange`；
- @ 是“替换查询串”，点击素材是“在光标 / 选区末尾插入”；
- 如果先输入 `@`、再用鼠标点素材，按 @ 的规则替换查询串；
- 如果先点素材、再输入 `@`，正常打开菜单。

---

## 5. 技术方案

### 5.1 新增与修改文件

| 动作 | 文件 | 责任 |
| --- | --- | --- |
| 新增 | `app/native_drop.py` | 订阅 `CoreWebView2.WebMessageReceived`，从 `AdditionalObjects` 取路径，记住白名单并 `run_js` 回传 |
| 修改 | `app/main.py` | 在 `_run_window()` 里创建并 attach 桥；只在有 `ctx` 的窗口模式启用 |
| 新增 | `web/src/lib/nativeDrop.ts` | 页面侧拖放桥：监听 drag 事件、维护 `activeZoneId`、注册 drop zone、定义 `window.__telaNativeDrop` |
| 新增 | `web/src/lib/assetRefs.ts` | 槽位标签、@ 菜单项、悬空标签检查、引用标签 tokenize 的纯函数 |
| 新增 | `web/src/lib/promptInsertion.ts` | 当前提示词插入目标注册表（注册 / 激活 / 插入 / 可用性订阅） |
| 新增 | `web/src/components/workbench/PromptHighlight.tsx` | 高亮层：把提示词切成普通文本 + 彩色 `<Picture/Video/Audio>` span，处理滚动 / 尺寸 / 选区 / IME |
| 新增 | `web/src/lib/promptMention.ts` | `findMentionQuery` / `filterMentionItems` / `insertMention` / 光标坐标测量 |
| 新增 | `web/src/components/workbench/MentionMenu.tsx` | 浮层菜单（listbox、键盘、缩略图、空态） |
| 新增 | `web/src/components/workbench/MentionTextarea.tsx` | textarea + 高亮层 + @ 菜单 + 插入目标注册 + 光标恢复的通用包装 |
| 修改 | `web/src/components/workbench/AssetSlots.tsx` | 拖放目标、`insertPaths()`、帧空槽、拖拽视觉、点击插入、音频编号 A1..AN |
| 修改 | `web/src/components/workbench/PromptEditor.tsx` | 三处 textarea 换成 `MentionTextarea`；悬空标签提示；meta 增加三类引用计数 |
| 修改 | `web/src/main.tsx` 或 `App.tsx` | 安装一次 `installNativeDrop()` |
| 修改 | `web/src/main.tsx` 或 `App.tsx` | 安装一次 `installNativeDrop()` |
| 修改 | `web/src/styles.css` | 拖放高亮、帧空槽、@ 菜单、引用标签颜色令牌、高亮层、插入按钮样式 |
| 修改 | `docs/usage.md` | 工作台素材槽 / 提示词两节补说明 |
| 新增测试 | `tests/test_native_drop.py` | 原生桥的纯 Python 单元测试（不依赖 GPU / WebView2） |

**不修改**：`docs/api.md`（无新端点）、`app/server.py`（无 CSP / 路由变化）、
`web/package.json`（无新依赖）。

### 5.2 Python 原生桥 `app/native_drop.py`

#### 接口形状

```python
class NativeDropBridge:
    MESSAGE = "FilesDropped"   # 与 pywebview 的 WebMessage 约定一致
    MAX_PATHS = 64

    def __init__(self, window, ctx): ...
    def attach(self) -> None: ...
    def _on_loaded(self) -> None: ...
    def _subscribe(self) -> bool: ...
    def _on_web_message(self, sender, args) -> None: ...
    def _deliver(self, paths: list[str]) -> None: ...
```

#### 关键行为

1. `attach()` 把 `_on_loaded` 挂到 `window.events.loaded`。pywebview 每次导航 / 刷新
   都会重新注入并触发 `loaded`，因此页面刷新后能重新订阅。
2. `_subscribe()`：
   - 从 `window.native.webview.CoreWebView2` 取宿主；
   - `CoreWebView2` 尚未就绪时，200 ms 后重试，最多 25 次；
   - 成功时 `CoreWebView2.WebMessageReceived += self._on_web_message`，并置
     `self._attached = True`，避免重复订阅；
   - 失败只记 warning，不阻塞启动。
3. `_on_web_message()`：
   - 只处理 `args.WebMessageAsJson == '"FilesDropped"'`；
   - 读取 `AdditionalObjects`，只保留有 `Path` 的 `CoreWebView2File`；
   - 路径去重（Windows 大小写不敏感）、截断到 64；
   - 起一个 daemon 线程做 `_deliver()`，绝不阻塞 UI 线程。
4. `_deliver()`：
   - `ctx.media.remember_many(paths)`；
   - `payload = {"paths": paths}`，`json.dumps(..., ensure_ascii=True)`；
   - `window.run_js("window.__telaNativeDrop && window.__telaNativeDrop(...);")`；
   - `run_js` 失败只记 warning；不抛到 WebView2 事件线程。
5. 兼容性：
   - 不 import pywebview；只通过 `window.native` 和 .NET 事件对象工作，单测容易伪造。
   - `AdditionalObjects` / `WebMessageAsJson` 同时兼容 pythonnet 的属性访问与
     `get_*()` 访问器。
6. 日志：
   - `info`：`native drop: N file(s)`；
   - `debug`：具体路径；
   - `warning`：订阅失败、`run_js` 失败、消息无法解析。

#### 与 pywebview 自身 handler 的关系

pywebview 的 `on_script_notify` 也监听 `WebMessageReceived`；它看到 `"FilesDropped"`
后，如果 `_dnd_state['num_listeners'] == 0` 会直接返回。我们不注册 pywebview 的 DOM
拖放监听，因此它保持静默，不会重复处理、不会写日志错误。我们只订阅自己的
.NET 事件，不修改 `_dnd_state`。

### 5.3 前端拖放桥 `web/src/lib/nativeDrop.ts`

#### 数据结构

```ts
export interface NativeDropPayload {
  /** Python 侧透传的真实绝对路径；前端只做字符串校验。 */
  paths: string[];
}

type DropHandler = (paths: string[]) => void | Promise<void>;
```

#### 模块职责

- `installNativeDrop()`：幂等安装一次：
  - `document.addEventListener("dragenter", onDrag, true)`
  - `document.addEventListener("dragover", onDrag, true)`
  - `document.addEventListener("dragleave", onDragLeave, true)`
  - `document.addEventListener("drop", onDrop, true)`
  - `document.addEventListener("dragend", clear, true)`
  - 定义 `window.__telaNativeDrop = handleNativeDrop`
- `registerDropZone(id, handler): () => void`：注册 / 注销 zone；返回清理函数。
  内部用 ref 保存最新 handler，注册的 wrapper 保持稳定，避免每次渲染都重注册。
- `useDropZone(id, handler)`：React hook，内部 `useSyncExternalStore` 订阅
  `activeZoneId`，返回 `{ active, count }`；卸载时注销，异步回调先检查 `cancelled`。
- `isNativeDropAvailable()`：
  `Boolean(window.chrome?.webview?.postMessageWithAdditionalObjects)`。
- `onDrag`：
  - 只处理 `dataTransfer.types` 含 `"Files"` 的事件；
  - `event.preventDefault()`；
  - `activeZoneId = closest("[data-drop-zone]")?.dataset.dropZone ?? ""`；
  - 记录 `fileCount = dataTransfer.items?.length ?? 0`；
  - 通知订阅者（React 重渲染高亮）。
- `onDrop`：
  - 只处理 Files；
  - `event.preventDefault()`；
  - 保持 `activeZoneId` 不清空（等 Python 回传）；
  - 如果 `isNativeDropAvailable()`：
    `window.chrome.webview.postMessageWithAdditionalObjects("FilesDropped", event.dataTransfer.files)`；
  - 否则 toast 浏览器模式提示；
  - 1.5 秒后清空 `activeZoneId`，防止下一次误投。
- `handleNativeDrop(payload)`：
  - 校验 `Array.isArray(paths)`，过滤非字符串，截断 64；
  - `zone = activeZoneId`；
  - 无 zone → toast「请把文件拖到素材槽区域」；
  - 有 zone 但未注册 handler → toast「该区域不支持拖拽」；
  - 调 handler，`finally` 清空 zone；
  - 返回 boolean，便于 Python 侧日志（`run_js` 不取返回值，但保留语义）。
- 所有 toast 只出现一次，避免一次拖放弹多条。

#### 与 React 的关系

- 页面级监听在模块安装时完成，不依赖任何组件挂载顺序。
- `useDropZone` 只在挂载期间注册；卸载时注销。
- 异步探测完成后先检查 `cancelled`，避免页面切走后写错 Spec。

### 5.4 `AssetSlots` 改造

#### 抽出公共追加函数

把现有 `pick()` / `pickFrame()` 里的“探测 → 过滤 → 写 probes → 读 latest → 追加 / 设帧”
抽成内部函数：

```ts
type DropTarget =
  | { kind: "refs" }
  | { kind: "frame"; which: "firstFrame" | "lastFrame" }
  | { kind: "frames" };

async function insertPaths(paths: string[], target: DropTarget): Promise<void>
```

行为：

- `busy` 时拒绝；
- 去重、截断 64；
- `api.probeAssets(paths)`；
- 把结果写进 `probes`（包括错误项）；
- `getLatest() ?? spec` 读最新 Spec；
- `refs`：按 `asset.kind` 追加，跳过不支持 / 已在槽内 / 路径缺失；
- `frame`：只接受第一张 `kind === "image"`；多张时 toast 忽略数量；
- `frames`：按空位顺序填 `firstFrame` → `lastFrame`；两个都满时提示拖到具体 chip；
- 重新编号 `refs` 的 `id` 为 `r1..rN`；
- 应用 `defaultSizeExpr`（仅 refs 的图片 / 视频）；
- `onChange` 只调用一次；
- 失败 `toast.error("无法添加素材", detail)`。

`pick()` 改为：拿到路径后调用 `insertPaths(paths, {kind:"refs"})`；
`pickFrame()` 改为：`insertPaths([path], {kind:"frame", which})`。
这样对话框与拖拽走同一条代码路径，避免两套逻辑漂移。

**兼容性说明**：统一后，原生对话框添加也会跳过“已在素材槽中的同路径文件”（原先
`pick()` 允许重复，作品库选择已经会去重）。这是有意的行为统一；如果产品要求保留
“对话框允许重复、拖拽去重”，在 `insertPaths` 上加一个 `dedupe` 参数即可，默认
建议两边都去重，避免用户误拖两次导致编号错位。

#### 拖放目标标记

| 区域 | `data-drop-zone` | 接受 |
| --- | --- | --- |
| 参考素材列表 / 空态 / 卡片网格 | `${uid}:refs` | 图片 / 视频 / 音频 |
| 首帧空卡 / 首帧 chip | `${uid}:frame:first` | 图片 |
| 尾帧空卡 / 尾帧 chip | `${uid}:frame:last` | 图片 |
| 帧行容器（未命中具体卡） | `${uid}:frames` | 图片（按空位填充） |

- `uid` 用 `useId()` 或模块递增，保证同一页面多个 `AssetSlots` 不冲突。
- 嵌套时 `closest("[data-drop-zone]")` 取最内层，所以拖到帧 chip 不会误投 refs。
- `disabled` 时不注册 handler。

#### 帧空槽渲染

```tsx
{showFrames && (
  <div className={clsx("frame-row", cards && "is-cards")}>
    {showFirst && (spec.firstFrame ? <FrameChip ... /> : <FrameDropCard which="firstFrame" />)}
    {showLast && (spec.lastFrame ? <FrameChip ... /> : <FrameDropCard which="lastFrame" />)}
  </div>
)}
```

- `FrameDropCard` 点击打开原生选择框；`data-drop-zone` 按上表。
- 已有 `frame-chip` 也加 `data-drop-zone`，用于替换。
- `layout="cards"` 时卡片比例 3:2，与素材卡一致；`rows` 时高度约 64px。

#### 视觉状态

- 卡片根加 `is-drop-active`：
  - `border-color: var(--accent)`；
  - `background: var(--accent-dim)`；
  - 内部显示 `.asset-drop-hint`（绝对定位、`pointer-events:none`）。
- 帧空卡默认虚线；悬停 / 拖入时实线 + 图标变色。
- 不用 emoji；图标用 `lucide-react` 的 `ImagePlus` / `UploadCloud` / `Film` 等。

#### 音频编号

`slotLabelFor()` 现在是 `A`，改为：

```ts
return `A${refs.slice(0, index + 1).filter((item) => item.kind === "audio").length}`;
```

与文档里的 `<Audio 1..N>` 对齐；@ 菜单复用同一个纯函数。

### 5.5 标签编号与 @ 菜单数据

#### `web/src/lib/assetRefs.ts`

```ts
export interface AssetRefItem {
  id: string;                 // `ref:0` / `frame:firstFrame`
  label: string;              // `<Picture 1>`
  kind: "image" | "video" | "audio";
  path: string;
  name: string;
  group: "refs" | "frames";
  frame?: "firstFrame" | "lastFrame";
  promptOnly?: boolean;
  disabled?: boolean;
  reason?: string;
}
```

导出：

- `refLabel(refs, index): string`：槽位短标签 `P1..PN` / `V1..VK` / `A1..AM`，
  以及 `fullLabel(refs, index)` 返回 `<Picture 1>` / `<Video 1>` / `<Audio 1>`；
- `fullFrameLabel(spec, which): string`：`<Picture 1>` / `<Picture 2>`（只有尾帧时
  为 `<Picture 1>`），供帧 chip 的点击插入使用；
- `tokenizePromptRefs(text): PromptToken[]`：功能 3 的内联着色 tokenizer；
- `refKindClass(kind): "prompt-ref-picture" | "prompt-ref-video" | "prompt-ref-audio"`：
  素材槽徽标、@ 菜单、prompt-meta、正文高亮共用；接受 `image` / `picture` 两种写法，
  统一映射到 `prompt-ref-picture`；
- `buildAssetRefItems(spec): { items: AssetRefItem[]; framesConflict: boolean }`：
  - 遍历 `refs`，按 kind 计数生成标签；
  - 若没有图片 / 视频 refs，再追加 `firstFrame` / `lastFrame`
    （首帧 P1；有首帧时尾帧 P2，否则尾帧 P1）；
  - 若同时存在视觉 refs 与帧，不追加帧，返回 `framesConflict: true` 供菜单提示；
- `findDanglingRefTags(text, spec)`：
  - 解析 `<Picture|Video|Audio N>`；
  - 返回超出当前数量的标签与最大值；
  - `<Picture>` 的规则与 `app/validate.py` 的 V19 保持一致（有视觉 refs 时按
    图片 / 视频槽数；没有时按关键帧数）。

`buildAssetRefItems` 是菜单与 `AssetSlots` 共用的唯一编号来源；`AssetSlots` 不再自己
写第二套计数逻辑。

### 5.6 `@` 的纯函数与组件

#### `findMentionQuery(text, caret)`

```ts
export interface MentionQuery {
  start: number;   // '@' 的位置
  end: number;     // 光标位置
  query: string;   // '@' 与光标之间的文本
}

const TRIGGER = /(?:^|[\s(（\[【、,，:：])([@＠])([^\s@＠]{0,32})$/;
```

- 只看 `text.slice(0, caret)`；
- 命中后 `start = caret - query.length - 1`；
- 行内 `@` 前面是字母 / 数字时不触发（避免邮箱）；
- `compositionstart` 期间返回 `null`；
- `query` 去掉首尾空白。

#### `filterMentionItems(items, query)`

- 空查询返回全部；
- 生成每项的搜索键：`label`、去尖括号的 label、`name`、类型别名、`首帧/尾帧`；
- 完全匹配 / 前缀 / 子串三级排序；
- 保留原槽位顺序作为稳定排序；
- 返回 `{items, total}`。

#### `insertMention(text, query, label)`

```ts
return {
  text: text.slice(0, query.start) + label + " " + text.slice(query.end),
  caret: query.start + label.length + 1,
};
```

#### `measureCaret(textarea, position)`

- 懒创建隐藏 mirror `div`，复制 `getComputedStyle(textarea)` 的字体、字距、行高、
  内边距、边框、宽度、`box-sizing`、`white-space: pre-wrap`、`word-break`；
- `mirror.textContent = text.slice(0, position)`，追加 `span("\u200b")`；
- 返回 `{top, left, height}`（viewport 坐标）；
- 菜单默认在光标下方 6px；下方空间不足时翻到光标上方；水平方向钳制在
  `8..innerWidth - width - 8`；
- 测量失败 / `position` 越界时退化为 textarea 左下角。

#### `MentionTextarea`

职责：

- 受控 `textarea`；
- `onChange(value, caret)` 由父组件决定如何写回（纯文本 / 分区 / 分窗）；
- 内部状态：`menu: {query, start, end} | null`、`activeIndex`、`pendingCaret`；
- 事件：
  - `onChange`：更新值 → 重新计算 query（组合期间跳过）；
  - `onKeyDown`：菜单打开时处理 ↑↓ / Enter / Tab / Esc；
  - `onCompositionStart/End`；
  - `onClick` / `onSelect`：光标离开 query 范围时关闭；
  - `onScroll`：关闭菜单（避免浮层和光标脱节）；
  - `onBlur`：延迟 100ms 关闭；
- `useLayoutEffect`：`pendingCaret !== null && value === pendingValue` 时
  `setSelectionRange(caret, caret)` 并清空；
- 渲染 `MentionMenu` 到 `document.body`（`createPortal`），`position: fixed`。

`PromptEditor` 接入：

- 纯文本：`onChange={(next, caret) => { setText(next); pending... }}`；
- 分区：把当前 section 的新值交给 `setSection(section, next)`；光标按 section 文本
  恢复（section 编辑器是独立 textarea，值就是该段）；
- 分窗：把当前 beat 交给 `writeBeats()`；光标按 beat 恢复；
- 负向提示词不接入；
- `showMeta=false` 时仍显示悬空标签警告（它关系到能否出片），但隐藏字符数等统计。

### 5.7 样式

新增类（全部使用现有令牌）：

```css
.asset-drop-active { border-color: var(--accent); background: var(--accent-dim); }
.asset-drop-hint { ... pointer-events: none; }
.frame-drop-card { ... border: 1px dashed var(--border); }
.frame-drop-card.is-active { ... border-color: var(--accent); }
.mention-menu { position: fixed; z-index: 65; ... }
.mention-item[aria-selected="true"] { background: var(--accent-dim); }
.mention-item-label { font-family: var(--font-mono); color: var(--accent-strong); }
```

- `z-index` 55：在工具栏 / 卡片之上、`dialog`（60/61）之下；打开弹窗时菜单应已
  因 textarea 失焦而关闭。三套主题下检查对比度；霓虹主题只给标签和选中项发光，
  不给正文加发光。
- 菜单最大高度 320px，内部滚动；窄窗口下宽度 `min(360px, calc(100vw - 16px))`。

### 5.8 安全边界与不变量

- **不放开 CSP**：不加 `'unsafe-eval'`，不改 `PAGE_CSP`。
- **不新增 HTTP 端点**：路径白名单由 Python 直接调用 `ctx.media.remember_many()`。
- **页面不能伪造任意路径**：只接受 `CoreWebView2File.Path`；字符串路径一律拒绝。
- **路径数量 / 长度上限**：64 条；超长路径由 `MediaGuard` 自己处理。
- **不复制文件**：Spec 继续引用用户原文件；作品库 / 草稿 / 复现行为不变。
- **`window.run_js` 只传 JSON**：`ensure_ascii=True`，不做字符串拼接注入。
- **诊断日志**：info 只记数量；路径进 debug；不写进诊断包以外的敏感位置。
- **浏览器模式**：不尝试上传，不把 `File` 转 base64 塞进 Spec。

### 5.9 浏览器回退

- `--browser` / WebView2 启动失败降级时，页面没有 `window.chrome.webview`。
- `onDrop` 仍然 `preventDefault()`，防止浏览器直接打开文件；随后 toast：
  「拖拽添加素材需要桌面窗口；当前是浏览器模式，请点击「添加素材」」。
- 不在首版做上传：如果后续要做，单独设计 `POST /api/media/upload`（流式、
  临时目录、清理策略、Spec 引用副本、作品库索引），不要混进本次改动。

### 5.10 引用标签着色

#### 5.10.1 为什么不能直接给 textarea 上色

`textarea` 的 `value` 是纯文本，不能包含 `<span>`，CSS 也不能只给其中一段上色。
可选方案只有：

| 方案 | 结论 |
| --- | --- |
| contenteditable 富文本 | 不做：会破坏受控编辑、撤销、粘贴、IME、六段式 / 分窗重组 |
| CSS Custom Highlight API | 不适用：它只能高亮 DOM 文本节点，不能高亮 `textarea` 内部文本 |
| 高亮层 + 透明 textarea | **采用**：文字仍是原生 textarea，着色只发生在背后的镜像层 |
| 只做彩色 chip 条 | 降级方案：不满足“提示词中”的要求，但可作为高亮层失败时的兜底 |

#### 5.10.2 结构

```tsx
<div className={clsx("prompt-color-wrap", selecting && "is-selecting", composing && "is-composing")}>
  <div className="prompt-color-layer" aria-hidden="true">
    <div
      className="prompt-color-content"
      style={{ transform: `translate(${-scrollLeft}px, ${-scrollTop}px)` }}
    >
      {tokens}
    </div>
  </div>
  <textarea
    ref={textareaRef}
    className="input textarea prompt-textarea mono prompt-color-input"
    // ...
  />
</div>
```

- 高亮层：`position: absolute; pointer-events: none; overflow: hidden;`，
  宽高由 `ResizeObserver` 同步为 textarea 的 `clientWidth` / `clientHeight`。
- textarea：`position: relative; z-index: 1; background: transparent; color: transparent;`
  `caret-color: var(--text);`，边框 / 焦点环 / resize 沿用现有 `.input` / `.textarea`。
- 外层 `.prompt-color-wrap` 提供 `--input-bg` 背景与圆角，保证透明 textarea 下面
  不是页面底色。

#### 5.10.3 Tokenize

`assetRefs.ts` 新增纯函数：

```ts
export interface PromptToken {
  text: string;
  kind?: "picture" | "video" | "audio";
}

export function tokenizePromptRefs(text: string): PromptToken[]
```

- 正则：`/<(Picture|Video|Audio)\s+(\d+)>/gi`；
- 命中段输出 `kind`，其余按普通文本输出；
- 保留原始大小写与空格，**不改写文本**；
- 末尾追加一个 `\u200b`，保证 textarea 的末尾换行与高亮层行数一致；
- `key` 用起始偏移，避免每次渲染重排 DOM；
- 在 `PromptHighlight` 里 `useMemo(() => tokenizePromptRefs(text), [text])`；
  10k 字符级别的提示词按 token 渲染没有性能问题，不要逐字符建 span。

#### 5.10.4 对齐要求

高亮层必须与 textarea 的**文本排版**完全一致，否则光标和文字会错位。硬性要求：

- 同一 `font-family` / `font-size` / `font-weight` / `font-style` / `line-height` /
  `letter-spacing` / `word-spacing` / `tab-size` / `font-variant-ligatures: none`；
- 同一 `padding` / `box-sizing` / `white-space: pre-wrap` / `overflow-wrap` /
  `word-break`；
- 高亮层宽度取 `textarea.clientWidth`（排除滚动条），高度取 `clientHeight`；
  左上角取 `clientLeft` / `clientTop`（排除边框），保证内容盒重合；
- 标签 span 不加粗、不加 padding / margin / border，避免改变折行；
- `resize: vertical` 后由 `ResizeObserver` 重新同步；
- 滚动时只平移内容层，不用高亮层自己的滚动条。

`MentionTextarea` 用一个 `useLayoutEffect` + `ResizeObserver` 维护
`{width, height}`，并在 textarea `scroll` 时更新 `{scrollTop, scrollLeft}`。
滚动 / 缩放直接改高亮层内层 DOM 的 `style.transform` 与宽高，**不要**每帧
`setState`，否则长提示词滚动会触发整棵 PromptEditor 重渲染。

#### 5.10.5 选区、IME、高对比度

| 状态 | 处理 |
| --- | --- |
| `selectionStart !== selectionEnd` | `.is-selecting`：高亮层 `visibility: hidden`，textarea `color: var(--text)`，选区正常可见 |
| 选区塌陷 | 移除 `.is-selecting`，恢复透明文字 + 高亮层 |
| `compositionstart` | `.is-composing`：高亮层隐藏，textarea 文字可见，避免候选字不可见 |
| `compositionend` | 恢复高亮层；@ 菜单的 composition 守卫仍然生效 |
| `@media (forced-colors: active)` | 高亮层 `display:none`，textarea `color: CanvasText` |
| 浏览器不支持 `ResizeObserver` | 用 `window.resize` + `textarea` 的 `input` 重新测量（WebView2 支持，纯兜底） |

#### 5.10.6 颜色令牌

在三套主题的 token 区块新增：

```css
--ref-picture: var(--accent);
--ref-picture-dim: var(--accent-dim);
--ref-picture-border: var(--accent-border);
--ref-video: var(--info);
--ref-video-dim: var(--info-dim);
--ref-video-border: var(--info-border);
--ref-audio: var(--success);
--ref-audio-dim: var(--success-dim);
--ref-audio-border: var(--success-border);
```

样式：

```css
.prompt-ref { border-radius: 2px; text-decoration: underline dotted; text-underline-offset: 2px; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
.prompt-ref-picture { color: var(--ref-picture); background: var(--ref-picture-dim); text-decoration-color: var(--ref-picture-border); }
.prompt-ref-video { color: var(--ref-video); background: var(--ref-video-dim); text-decoration-color: var(--ref-video-border); }
.prompt-ref-audio { color: var(--ref-audio); background: var(--ref-audio-dim); text-decoration-color: var(--ref-audio-border); }
```

- 三套主题都检查对比度；霓虹主题只给标签文字 / 下划线发光，不给背景做大面积 glow。
- 素材槽徽标（P/V/A）、@ 菜单标签、`prompt-meta` 计数 chip 复用同一组 class，
  形成“列表里什么颜色，正文里就是什么颜色”的一致映射。

#### 5.10.7 降级 chip 条

- 如果 spike 发现某个 WebView2 版本存在不可接受的错位，`MentionTextarea` 退化为
  普通 textarea，并在下方显示 `.prompt-ref-strip`：按出现顺序列出彩色 chip
  `P1` / `V1` / `A1`，chip 上带文件名。
- chip 条不影响功能 4：点击素材插入仍然可用。
- 降级开关集中在 `PromptHighlight` / `MentionTextarea`，不要在 `PromptEditor` 里
  散落判断。

### 5.11 点击素材插入引用

#### 5.11.1 共享插入目标 `web/src/lib/promptInsertion.ts`

```ts
export interface PromptInsertionTarget {
  id: string;
  /** 提示给按钮 tooltip / aria-label，例如「纯文本提示词」「detailed_description」「窗口 2」。 */
  label: string;
  /** 插入文本；返回 false 表示当前没有可插入的光标。 */
  insert: (text: string) => boolean;
}

export function registerPromptTarget(target: PromptInsertionTarget): () => void;
export function setActivePromptTarget(id: string | null): void;
export function insertIntoActivePrompt(text: string): boolean;
export function usePromptTargetsAvailable(): boolean;
export function useActivePromptLabel(): string;
```

- 内部维护 `Map<id, target>` 与 `activeId`；
- **注册不等于激活**：只有 textarea `focus` 时才 `setActivePromptTarget(id)`；
  这样“点击素材但从未点过提示词框”不会猜错插入位置；
- active target 卸载时，`activeId` 置空（不自动挑下一个，避免猜错）；
- `usePromptTargetsAvailable()` 用 `useSyncExternalStore`，让 `AssetSlots`
  知道当前页面是否有提示词编辑器；
- 不持久化，不跨页面。

#### 5.11.2 `MentionTextarea` 的插入实现

- 新增 ref：`lastSelection = {start, end}`，在 `onSelect` / `onKeyUp` / `onClick` /
  `onFocus` / `onInput` 时更新；
- 新增 stable `insertAtCaret(text)`：
  1. 若 @ 菜单打开，或失焦前最后一条 mention 区间仍然有效，用
     `insertMention(value, mentionQuery, text)` 替换查询串；有效性校验：
     区间文本仍等于 `@`/`＠` + 查询串，且 `end` 仍等于当前保存的光标 / 选区末端；
     校验失败则退回按 selection 插入；
  2. 否则取当前 `selectionStart/End`（失焦时用 `lastSelection`），clamp 到
     `0..value.length`；
  3. 若插入点落在已有引用标签 `<Picture|Video|Audio N>` 内部，移动到该标签末尾，
     避免把 `<Picture 1>` 拆成两半；
  4. 若 `start !== end`，插入点取 `end`，**不删除选中文本**；
  5. `onChange(next, caretAfterInsert)`；
  6. `requestAnimationFrame` / `useLayoutEffect` 恢复焦点与 selection，
     `scrollIntoView({block:"nearest"})`；
  7. 返回 `true`；
- 注册：
  ```ts
  useEffect(() => registerPromptTarget({ id, label, insert: insertRef.current }), [id, label]);
  ```
  `insertRef.current` 始终指向最新的 `insertAtCaret`，避免每次渲染重注册；
- `disabled` / `readOnly` 时不注册；
- `onFocus` 调 `setActivePromptTarget(id)`；
- `MentionTextarea` 必须把 `id` / `rows` / `placeholder` / `spellCheck` /
  `className` / `aria-*` / `disabled` 原样转给内部 textarea，保证 `PromptEditor` 的
  `label htmlFor`、分窗 / 分区布局与可访问性不变；
- `label` 由 `PromptEditor` 传入：
  - 纯文本：`纯文本提示词`
  - 分区：字段名（`summary` / `detailed_description` / …）
  - 分窗：`窗口 N`

#### 5.11.3 `AssetSlots` 的接入

- `const canInsert = usePromptTargetsAvailable();`
- `const activeLabel = useActivePromptLabel();`：有 active 目标时，按钮 title 显示
  「插入 `<Picture 1>` 到「detailed_description」」；没有 active 时显示通用提示；
- `const label = fullLabel(...)`：使用 `assetRefs` 的唯一编号来源；
- 行 / 卡片 / 帧 chip：
  - `onClick` 调 `tryInsert(event, label)`；
  - `tryInsert` 先排除：
    - `event.button !== 0`；
    - `event.target.closest("button, input, label, a, select, textarea")`；
    - `window.getSelection()?.toString()` 非空；
  - 调 `insertIntoActivePrompt(label)`；返回 `false` 时 toast
    「先点击提示词输入框，把光标放到要插入的位置」；
- 行内新增真实 `<button className="asset-insert-btn" aria-label={...}>`：
  - 图标 `AtSign`；
  - 始终在 DOM，默认 `opacity: 0`，在 `:hover` / `:focus-within` 时显示；
  - 不依赖 hover，键盘 Tab 可聚焦；
  - 点击 `stopPropagation()`，避免和行 click 重复插入；
- `canInsert === false` 时：
  - 不显示按钮；
  - 行 / 卡不加 `is-insertable`，不改变 cursor，不弹提示；
- `canInsert === true` 时：
  - 行 / 卡 hover 显示 `AtSign` 按钮与轻微边框；
  - `title` 显示「点击插入 `<Picture 1>` 到提示词」；
  - 插入成功后行加 600 ms `is-inserted` 类（成功色边框），不弹 toast；
- 帧 chip：`fullFrameLabel(spec, which)` 生成 `<Picture 1>` / `<Picture 2>`；
  如果当前已经有图片 / 视频 `refs`（V06 会阻断混用），帧 chip 不显示插入按钮，
  避免插出一个必然被校验拦下的标签；
- 插入操作不修改素材顺序、不改变 `refs` 的 `id`，只写 `prompt.text`；
- 行内尺寸输入 / 勾选框的 `onBlur` 可能先于行 click 触发：插入前必须通过
  `latestSpec()` 读最新 Spec；如果实测出现“尺寸修改被插入覆盖”，在行 click 里
  `flushSync` 或在 `onMouseDownCapture` 先提交输入值，不要靠事件顺序猜。

#### 5.11.4 `PromptEditor` 的接入

- 三个编辑面都通过 `MentionTextarea`，因此自动获得插入目标注册；
- 纯文本 / 分区 / 分窗的 `label` 按上表传入；
- `PromptEditor` 的 `prompt-meta` 增加三类引用计数：
  - `Picture` / `Video` / `Audio` 各自的数量都用彩色 chip 显示；
  - 与 `findDanglingRefTags` 共用 tokenize 结果，不重复解析；
- 悬空标签警告与插入目标互不影响；
- 如果 `showMeta=false`（极简生成 / 局部重绘），meta 隐藏但插入目标仍然注册；
  点击素材仍可插入。

#### 5.11.5 撤销与受控输入

- 插入仍然通过父组件的 `onChange` 写回 `Spec`，与 @ 插入一致；
- 这意味着 React 受控 textarea 的原生撤销栈可能不会逐步回退程序化插入；
- 首版接受这个限制（与 @ 一致），并在设计里明确；如果后续要保留原生撤销，
  单独 spike `setRangeText` + `input` 事件方案，不在本次混入；
- 不直接改 DOM 的 `value`，避免 React 状态与 DOM 不一致。

#### 5.11.6 页面覆盖

| 页面 | `AssetSlots` | `PromptEditor` | 点击插入 |
| --- | --- | --- | --- |
| 工作台 `Generate` | 有 | 有 | 启用 |
| 极简生成 `Minimal` | 有（cards） | 有 | 启用 |
| 局部重绘 `Inpaint` | 有 | 有 | 启用 |
| 提示词助手 `PromptAssistantPanel` | 有 | 无 | 不显示插入按钮 |
| 故事板全局参考 | 有 | 无（逐镜是 ShotCard） | 不显示插入按钮 |
| RefMod | 有 | 无 | 不显示插入按钮 |

故事板逐镜提示词的点击插入后续单独做：它需要把每镜的 textarea 注册成 target，
并且标签编号要叠加全局 refs + 本镜 refs。

---

## 6. 接口与数据结构

### 6.1 无 HTTP API 变更

| 现有接口 | 用途 | 变更 |
| --- | --- | --- |
| `POST /api/media/probe` | 拖入后探测尺寸 / 时长 / 类型 | 不改 |
| `GET /api/media/preview` | 缩略图 / 预览 | 不改；依赖 Python 已 `remember_many` |
| `GET /api/fs/pick` | 原生选择框 | 不改 |
| `PUT /api/specs/{id}` | 草稿保存 | 不改；拖入后走现有自动保存 |

`docs/api.md` 不需要改；如果实现时新增了任何端点，再按仓库约定同步。

### 6.2 前端内部类型

```ts
type DropTarget =
  | { kind: "refs" }
  | { kind: "frame"; which: "firstFrame" | "lastFrame" }
  | { kind: "frames" };

interface NativeDropPayload { paths: string[] }

interface MentionQuery { start: number; end: number; query: string }

interface AssetRefItem {
  id: string;
  label: string;
  kind: "image" | "video" | "audio";
  path: string;
  name: string;
  group: "refs" | "frames";
  frame?: "firstFrame" | "lastFrame";
  promptOnly?: boolean;
  disabled?: boolean;
  reason?: string;
}

interface PromptToken {
  text: string;
  kind?: "picture" | "video" | "audio";
}

interface PromptInsertionTarget {
  id: string;
  label: string;
  insert: (text: string) => boolean;
}

interface PromptSelection {
  start: number;
  end: number;
}
```

### 6.3 全局声明

`web/src/lib/nativeDrop.ts` 内：

```ts
declare global {
  interface Window {
    chrome?: {
      webview?: {
        postMessageWithAdditionalObjects?: (message: string, objects: unknown) => void;
      };
    };
    __telaNativeDrop?: (payload: NativeDropPayload) => boolean;
  }
}
```

不要引入 `@types/chrome`；WebView2 只需要这一个宿主方法。

---

## 7. 边界与错误处理

| 场景 | 行为 |
| --- | --- |
| 拖入 0 个文件（拖文本） | 不拦截，不提示 |
| 拖入文件夹 | 跳过并 toast；不递归 |
| 拖入不支持的扩展名 | 跳过并 toast 汇总 |
| 拖入重复路径 | 跳过并 toast；大小写不敏感 |
| 拖入超过 64 个 | 截断并 toast「一次最多添加 64 个」 |
| 文件在拖入后被删除 | `probeAssets` 返回 `exists:false`，跳过并 toast |
| 拖入时 `busy` | 拒绝并 toast |
| `disabled` | 拒绝并 toast |
| 拖到空白处 | toast「请把文件拖到素材槽区域」 |
| 浏览器模式 | toast 桌面窗口提示 |
| WebView2 不支持 additional objects | toast「当前 WebView2 运行时太旧，请更新 Edge WebView2 Runtime」 |
| Python 桥订阅失败 | 功能静默降级为按钮选择；诊断包日志里有 warning |
| `run_js` 失败 | 记 warning；用户可重试 |
| 拖入首帧槽的视频 | toast「首尾帧只接受图片」 |
| 一次拖入 3 张图到首尾帧 | 用前两张，toast 忽略 1 张 |
| @ 时没有素材 | 菜单空态；不插入 |
| @ 查询无匹配 | 菜单显示「没有匹配的素材」 |
| @ 位于邮箱中间 | 不触发 |
| 中文 IME 组合中 | 不触发；组合结束后再判断 |
| 素材重排后 `<Video 2>` 越界 | PromptEditor 显示悬空标签警告；不阻断（后端暂未校验 Video/Audio） |
| 素材重排后 `<Picture N>` 越界 | 现有 V19 阻断；AssetSlots 与 PromptEditor 都会提示 |
| 分区 / 分窗插入后父组件重排 | `useLayoutEffect` 恢复光标；找不到时定位到标签文本 |
| 点击素材但从未点过提示词框 | 不猜位置，toast「先点击提示词输入框…」 |
| 点击素材时有选中文本 | 插到选区末尾，不删除选中文本 |
| 光标落在已有引用标签内部 | 插到该标签末尾，避免拆坏 `<Picture 1>` |
| @ 菜单打开时点击素材 | 失焦只关菜单，插入前校验 mention 区间；仍有效则替换 `@查询` |
| @ 菜单关闭后点击素材 | 按当前 selection 插入，不复用已失效的 mention 区间 |
| 点击素材落在勾选框 / 尺寸输入 / 上移下移 / 删除按钮上 | 不插入，按原按钮行为 |
| 点击素材时正在拖选文件名 | `window.getSelection()` 非空，不插入 |
| 页面没有 PromptEditor（故事板全局参考 / RefMod） | 不显示插入按钮，行保持普通展示 |
| 连续点击多个素材 | 按点击顺序插入；每次重新读最新 value 与 selection |
| 双击素材 | 忽略 `event.detail > 1`，只插入一次 |
| 透明度高亮层与 textarea 错位 | spike 验证；失败降级为彩色 chip 条 |
| 选区 / IME / 强制高对比度 | 隐藏高亮层、恢复 textarea 可见文字 / `CanvasText` |
| 高亮层末尾换行少一行 | 末尾追加 `\u200b`，保证行数与 textarea 一致 |
| 手动拖高 textarea | `ResizeObserver` 同步高亮层宽高 |
| 素材槽插入按钮被点击后焦点跳走 | 插入完成后 `focus({preventScroll:true})` + 光标恢复 |
| 程序化插入无法原生撤销 | 首版接受（与 @ 插入一致）；后续评估 `setRangeText` 方案 |

---

## 8. 测试与验收

### 8.1 Python 单元测试 `tests/test_native_drop.py`

不依赖 GPU / WebView2 / 真实 pywebview：

- `FakeCore` 支持 `WebMessageReceived += handler`；
- `FakeArgs` 提供 `WebMessageAsJson` / `AdditionalObjects`；
- `FakeFile` 提供 `Path`；
- `FakeWindow` 记录 `run_js` 调用；
- `FakeCtx.media` 记录 `remember_many`。

用例：

1. `"FilesDropped"` + 两个有效文件 → `remember_many` 收到两条路径，
   `run_js` 的脚本里包含两个 JSON 字符串。
2. 非 `"FilesDropped"` 消息 → 不处理。
3. `AdditionalObjects` 为 `None` / 空 → 不处理，不抛异常。
4. 对象没有 `Path` → 跳过。
5. 重复路径 → 去重；64 上限生效。
6. 中文、空格、引号、反斜杠路径 → JSON 合法，脚本可被 JS 解析。
7. `attach()` 幂等：重复调用不重复订阅。
8. 没有 `window.native` / `CoreWebView2` → 只 warning，不抛。
9. `run_js` 抛异常 → 被吞掉并记 warning。

运行：

```powershell
$env:PYTHONPATH=".tmp"; python -m pytest -q -p aclfix --basetemp .tmp\pt tests/test_native_drop.py
```

> 沙箱里 pytest 临时目录 ACL 的绕过方式见 `AGENTS.md` §8；`.tmp/aclfix.py` 是生成物。

### 8.2 前端类型与构建

```powershell
cd web
pnpm exec tsc --noEmit
pnpm build
```

- `tsc` 必须 0 error；`strict` / `noUnusedLocals` / `noUnusedParameters` 全开。
- 仓库没有 Vitest / ESLint 配置，**不要声称**前端单测通过；纯函数靠
  `tsc` + 手工清单验证。若后续要补测试框架，单独立项。

### 8.3 手工验收清单

#### 功能 1

- [ ] 工作台 `ref2va-multi`：从资源管理器拖 1 张 PNG → 出现在素材槽，缩略图正常。
- [ ] 一次拖 3 个文件（图 / 视频 / 音频）→ 顺序正确，标签 P1 / V1 / A1 正确。
- [ ] 重复拖同一文件 → 被跳过，toast 有数量。
- [ ] 中文路径、空格路径、UNC 路径 → 缩略图与命令预览正常。
- [ ] 拖入不支持的 `.txt` / 文件夹 → 不加入，toast 说明。
- [ ] `i2v`：极简生成拖 1 张图到首帧空卡 → 填首帧；工作台两个帧槽都存在时，
      拖 1 张填首帧、再拖 1 张填尾帧。
- [ ] `fl2va-keyframes`：拖 2 张图 → 首帧、尾帧；拖到已填尾帧 chip → 替换尾帧。
- [ ] `fl2va-keyframes`：拖 3 张图 → 用 2 张，toast 忽略 1 张。
- [ ] 帧槽拖视频 → 拒绝并提示。
- [ ] 极简生成（cards 布局）拖入 → 卡片网格更新，固定参数不变。
- [ ] 故事板全局参考 / RefMod / 局部重绘 / 提示词助手各拖 1 次 → 行为一致。
- [ ] 拖到页面空白 → 提示，不改数据。
- [ ] 浏览器模式（`--browser`）拖入 → 明确提示，不加入。
- [ ] 拖入时正在探测上一批 → 拒绝并提示。
- [ ] 拖拽悬停高亮 / 松开后高亮消失。
- [ ] 草稿自动保存后刷新页面 → 素材仍在，缩略图仍可预览。

#### 功能 2

- [ ] 纯文本输入 `@` → 菜单出现，列出当前素材。
- [ ] 输入 `@p1` / `@图1` / `@hero` → 过滤正确。
- [ ] `↑` `↓` `Enter` `Tab` `Esc` 全部可用。
- [ ] 插入后文本为 `<Picture 1> `，光标在空格后。
- [ ] 在行首、行中、行尾输入 `@` 都能正确替换。
- [ ] 全角 `＠` 也能触发。
- [ ] 邮箱 `a@b.com` 不触发。
- [ ] 中文输入法组合期间不弹菜单；组合结束后正常。
- [ ] 六段式：在 `detailed_description` 里插入 → 只改该段，其他段不变。
- [ ] 分窗：在第 2 窗插入 → 只改第 2 段，` || ` 结构不变。
- [ ] 极简生成 / 局部重绘（`showToolbar=false`）也能用。
- [ ] 没有素材时 `@` → 空态提示；按 Esc 关闭。
- [ ] 首尾帧模式 `@` → 首帧 / 尾帧按 `<Picture 1/2>` 出现。
- [ ] 已有图片参考 + 首尾帧同时存在 → 菜单不提供帧，底部提示冲突。
- [ ] 删除 / 上移下移素材后，`@` 菜单编号与槽位徽标一致。
- [ ] 提示词里出现越界 `<Video 2>` → 悬空标签警告。
- [ ] 插入后 `AssetSlots` 的“提示词引用”计数同步更新。

#### 功能 3：引用标签着色

- [ ] 纯文本里同时写 `<Picture 1>` / `<Video 1>` / `<Audio 1>` → 三种颜色可区分。
- [ ] 六段式每个分段 textarea 都着色。
- [ ] 分窗每个 beat textarea 都着色。
- [ ] 极简生成 / 局部重绘（`showToolbar=false`）也着色。
- [ ] 文字与高亮层逐行对齐；长提示词折行、滚动后仍对齐。
- [ ] 手动拖高 textarea → 高亮层同步变高。
- [ ] 鼠标拖选文本 → 选区可见（自动退回普通文字），松开后恢复彩色。
- [ ] 中文 IME 组合期间文字可见；组合结束后恢复彩色。
- [ ] 三套主题（夜幕 / 晨曦 / 霓虹）下颜色对比度足够，且三种颜色互不混淆。
- [ ] Windows 强制高对比度模式 → 文字可见，不依赖颜色。
- [ ] 标签本身仍显示 `Picture` / `Video` / `Audio` 字样，不只靠颜色。
- [ ] `prompt-meta` 显示 `<Picture>` / `<Video>` / `<Audio>` 三类计数，颜色与正文一致。
- [ ] 素材槽徽标、@ 菜单标签、prompt-meta 计数与正文颜色映射一致。
- [ ] 复制 / 粘贴 / 撤销 / 命令预览内容不变（着色不影响文本）。

#### 功能 4：点击素材插入

- [ ] 先聚焦纯文本 → 光标放中间 → 点击素材行 → 标签插入光标处，光标停在标签后。
- [ ] 先聚焦 `detailed_description` → 点击素材 → 只改该段。
- [ ] 先聚焦第 2 窗 → 点击素材 → 只改第 2 段，` || ` 不变。
- [ ] 选中一段文本 → 点击素材 → 不删除选中文本，插到选区末尾。
- [ ] 没点过提示词框 → 点击素材 → toast 提示先聚焦，不插入。
- [ ] 点击「仅提示词」勾选框 / 尺寸输入 / 上移下移 / 删除 → 不插入。
- [ ] 拖选文件名时松手 → 不插入。
- [ ] @ 菜单打开时点击素材 → 替换 `@查询`，不残留 `@p1`。
- [ ] 连续点击 3 个素材 → 按顺序插入，编号正确。
- [ ] 极简生成 cards 布局点击卡片 → 插入。
- [ ] 首帧 / 尾帧 chip 点击 → 插入 `<Picture 1/2>`。
- [ ] 故事板全局参考 / RefMod / 提示词助手页 → 不显示插入按钮，无异常。
- [ ] 点击插入后提示词自动保存；刷新后仍在。
- [ ] 插入成功后素材行有 600 ms 高亮，不弹 toast。
- [ ] 键盘 Tab 能聚焦行内插入按钮，Enter 能插入。

#### 回归

- [ ] `i2v` / `fl2va` / `ref2va` / `t2v` 的命令预览与改动前一致（除新增素材）。
- [ ] 校验 V06（首尾帧与 refs 混用）、V19（Picture 越界）行为不变。
- [ ] 作品库“从作品库选”仍正常。
- [ ] 故事板全局参考的 `--ref` 顺序不变。
- [ ] 切换模式后隐藏素材的警告仍在。
- [ ] 三套主题下拖放高亮、@ 菜单、引用标签对比度正常。
- [ ] 提示词文本内容、草稿、命令预览与改动前完全一致（着色 / 插入目标不改变文本）。
- [ ] 没有 PromptEditor 的页面不出现插入按钮 / 插入 toast。

### 8.4 全量验证

```powershell
$env:PYTHONPATH=".tmp"; python -m pytest -q -p aclfix --basetemp .tmp\pt
cd web; pnpm exec tsc --noEmit; pnpm build
.\build.ps1
```

- `build.ps1` 完整流水线会重新打包；沙箱里 `pnpm build` 可能因 `spawn EPERM`
  失败，需要在完整权限环境执行。
- 构建后启动 `dist\TelaDesktop\TelaDesktop.exe`，在真实 WebView2 里跑一遍手工清单。

---

## 9. 任务拆分

> 每个 Task 独立可验收；Task 0 不通过就不要进入 Task 2。
> 引用标签着色 / 点击素材插入的增量任务见 §12.5 的 Task S0–S6。

### Task 0：技术 spike（0.5 天）

**Files:** 无提交；临时脚本放 `.tmp/`（不入库）。

- [ ] 启动 `python -m app.main --dev --port 8765` + `cd web; pnpm dev`。
- [ ] 注入一个临时 `drop` 监听，调用
      `window.chrome.webview.postMessageWithAdditionalObjects("FilesDropped", e.dataTransfer.files)`。
- [ ] Python 临时订阅 `CoreWebView2.WebMessageReceived`，打印 `AdditionalObjects[].Path`。
- [ ] 验证中文 / 空格 / UNC 路径；验证 `run_js` 能调用页面函数。
- [ ] 记录结论：通过 / 失败点 / 选择的备选方案。

**验收**：6 条 spike 清单全部有明确结论；失败时给出备选（方案 D 或只做功能 2）。

### Task 1：标签编号纯函数 `assetRefs.ts`

**Files:**
- Create: `web/src/lib/assetRefs.ts`
- Modify: `web/src/components/workbench/AssetSlots.tsx`
- Test: `tsc` + 手工对照

- [ ] 实现 `refLabel` / `buildAssetRefItems` / `findDanglingRefTags`。
- [ ] `AssetSlots.slotLabelFor` 改为调用 `refLabel`；音频徽标变 `A1..AN`。
- [ ] 首尾帧编号规则与 `_rule_picture_refs` / `labels_for` 对齐。
- [ ] `tsc --noEmit` 通过；手工确认 P/V/A 编号。

**验收**：同一份 Spec 下，素材槽徽标、@ 菜单（后续）、校验提示的编号一致。

### Task 2：Python 原生桥

**Files:**
- Create: `app/native_drop.py`
- Modify: `app/main.py`
- Create: `tests/test_native_drop.py`

- [ ] 实现 `NativeDropBridge`（订阅、过滤、去重、上限、remember、run_js）。
- [ ] `_run_window()` 在 `ctx` 存在时 attach；无窗口 / 浏览器模式不启用。
- [ ] 写 9 个单测并跑通。
- [ ] 失败路径只 warning，不影响启动。
- [ ] 手工确认 `window.native.webview.CoreWebView2` 在 `loaded` 后可用。

**验收**：真实拖入 1 个文件，Python 日志出现 `native drop: 1 file(s)`，前端能收到
`window.__telaNativeDrop` 调用。

### Task 3：前端拖放桥 `nativeDrop.ts`

**Files:**
- Create: `web/src/lib/nativeDrop.ts`
- Modify: `web/src/main.tsx` 或 `App.tsx`

- [ ] 实现事件监听、`activeZoneId`、`registerDropZone`、`useDropZone`、
      `handleNativeDrop`、浏览器模式检测。
- [ ] 幂等安装；StrictMode 下不重复注册。
- [ ] 拖文本不拦截；拖文件 `preventDefault`。
- [ ] 1.5s 清理 activeZone，防止误投。

**验收**：手工注入 `window.__telaNativeDrop({paths:["..."]})` 能命中注册的 zone。

### Task 4：`AssetSlots` 参考素材拖放

**Files:**
- Modify: `web/src/components/workbench/AssetSlots.tsx`
- Modify: `web/src/styles.css`

- [ ] 抽出 `insertPaths()`，`pick()` 改走它。
- [ ] refs 空态 / 列表 / 卡片网格注册 drop zone。
- [ ] 拖入高亮 + “松开以添加 N 个素材”。
- [ ] 去重、类型过滤、busy / disabled、64 上限、错误 toast。
- [ ] 写 probes 缓存；`getLatestSpec()` 读最新；只 `onChange` 一次。

**验收**：手工清单「功能 1」中 refs 相关项全部通过。

### Task 5：首尾帧拖放

**Files:**
- Modify: `web/src/components/workbench/AssetSlots.tsx`
- Modify: `web/src/styles.css`

- [ ] 新增 `FrameDropCard`，空帧显示虚线卡；已有 chip 可替换。
- [ ] `frame:first` / `frame:last` / `frames` 三种目标。
- [ ] 单图 / 首尾帧 / cards 布局的视觉与溢出。
- [ ] 多图、错误类型、两帧已满的提示。

**验收**：手工清单「功能 1」中 i2v / fl2va / minimal 帧相关项全部通过。

### Task 6：@ 纯函数与菜单组件

**Files:**
- Create: `web/src/lib/promptMention.ts`
- Create: `web/src/components/workbench/MentionMenu.tsx`
- Modify: `web/src/styles.css`

- [ ] `findMentionQuery`（含全角 @、邮箱排除、32 字上限）。
- [ ] `filterMentionItems`（标签 / 类型 / 文件名、三级排序）。
- [ ] `insertMention`。
- [ ] `measureCaret`（镜像 + 翻转 + 钳制）。
- [ ] `MentionMenu`：listbox、缩略图、空态、键盘、aria。
- [ ] 菜单 Portal 到 body，`position: fixed`。

**验收**：在开发模式下先挂一个临时入口验证菜单定位与过滤，再随 Task 7 接入工作台；
`tsc` 通过。

### Task 7：接入纯文本提示词

**Files:**
- Create: `web/src/components/workbench/MentionTextarea.tsx`
- Modify: `web/src/components/workbench/PromptEditor.tsx`

- [ ] `MentionTextarea` 封装 textarea + 菜单 + 光标恢复。
- [ ] 纯文本模式接入；`onChange` 继续走 `setText`。
- [ ] 组合输入、Esc、失焦、滚动、无候选等边界。
- [ ] 插入后 `countPictureRefs` 计数更新。

**验收**：手工清单「功能 2」纯文本相关项全部通过。

### Task 8：接入分区 / 分窗

**Files:**
- Modify: `web/src/components/workbench/PromptEditor.tsx`

- [ ] 六段式逐段 textarea 接入；按 section 恢复光标。
- [ ] 分窗 beat textarea 接入；按 beat 恢复光标。
- [ ] 分区 / 分窗重组后不丢其他段；` || ` 结构不变。
- [ ] 极简生成 / 局部重绘（`showToolbar=false`）验证。

**验收**：手工清单「功能 2」分区 / 分窗相关项全部通过。

### Task 9：悬空标签提示与文档

**Files:**
- Modify: `web/src/components/workbench/PromptEditor.tsx`
- Modify: `docs/usage.md`
- Add: `docs/release-0.15.0.md`（实施时）

- [ ] `findDanglingRefTags` 接入 PromptEditor；Video / Audio 越界显示警告。
- [ ] 不重复 V19 的 Picture 阻断，只做补充提示。
- [ ] `docs/usage.md`：
  - 素材槽支持拖入；
  - 拖拽仅在桌面窗口；
  - 提示词 `@` 选择素材；
  - 编号随素材顺序变化。
- [ ] 发布说明与 `docs/history.md`（实施完成后）。

**验收**：文档描述与 UI 一致；手工清单全部通过。

### Task 10：全量验证与打包

- [ ] `pytest` 全量（预期在现有 1304 条基础上新增 9 条左右）。
- [ ] `tsc --noEmit` 0 error。
- [ ] `pnpm build` 通过。
- [ ] `build.ps1` 完整流水线通过。
- [ ] 真机 WebView2 手工清单。
- [ ] 版本号四处同步（`app/__init__.py` / `web/package.json` /
      `build.ps1` / `installer.nsi`）。

---

## 10. 风险、备选与后续

### 10.1 备选方案（按优先级）

1. **方案 C（本文采用）**：WebView2 原生消息桥。
2. **方案 D**：WinForms `DragDrop` 事件。若 C 的 `AdditionalObjects` 不可用，
   在 `window.native.webview` 上设置 `AllowDrop` 并处理 `DragEnter/DragDrop`；
   需要先验证不会吞掉页内 HTML5 拖放。
3. **方案 A**：浏览器 / 桌面统一上传。只有在必须支持 `--browser` 拖拽时才做；
   需要单独设计临时目录、配额、清理与作品库关系。
4. **只做按钮选择**：功能 1 降级；功能 2 不受影响。

### 10.2 后续可选增强

- 故事板每镜提示词的 @ 引用（复用 `assetRefs` + `MentionMenu`；编号需叠加本镜 refs）。
- 拖拽排序素材（与上移 / 下移共用重排函数）。
- 图片 / 视频粘贴（`Ctrl+V`）进入素材槽。
- 素材重排后“一键重编号并改写提示词”向导（必须可预览、可撤销）。
- 后端 V19 扩展到 `<Video N>` / `<Audio N>` 的越界校验。
- 浏览器模式的上传式拖拽（独立端点与生命周期）。

### 10.3 需要确认的产品决策

| # | 决策 | 推荐 |
| --- | --- | --- |
| 1 | 浏览器模式是否必须支持拖拽 | 首版不支持，明确提示；上传另立项 |
| 2 | 拖到页面空白是否自动投到最近的素材槽 | 不自动，避免误投；明确 toast |
| 3 | 多图拖到首尾帧区域 | 空位按首帧→尾帧填充；满了提示拖到具体 chip |
| 4 | 拖入重复路径 | 跳过并提示（比静默重复更安全） |
| 5 | 素材重排后是否自动改写提示词编号 | 不改写，只提示 |
| 6 | 音频徽标是否从 `A` 改为 `A1..AN` | 改，和标签一致 |
| 7 | @ 菜单是否包含首尾帧 | 仅在无图片/视频参考时包含 |
| 8 | 是否新增“素材引用”工具栏按钮 | 首版不做；@ 已可键盘完成，避免工具栏拥挤 |
| 9 | 引用标签配色 | 图像=暖色（accent）、视频=冷色（info）、音频=绿色（success） |
| 10 | 点击素材时有选中文本 | 插到选区末尾，不删除选中文本 |
| 11 | 没有聚焦过提示词框时 | 不猜位置，提示先聚焦 |
| 12 | 是否为了标签着色改成富文本 | 不改；textarea + 高亮层，失败降级彩色 chip 条 |
| 13 | 点击插入是否保留原生撤销 | 首版与 @ 一致，接受受控插入的撤销限制 |

---

## 11. 参考

- pywebview 拖放示例（`pywebviewFullPath` 只在 Python 侧）：
  <https://pywebview.flowrl.com/examples/drag_drop.html>
- pywebview 5.0 发布说明（完整路径支持）：
  <https://pywebview.flowrl.com/blog/pywebview5.html>
- pywebview FAQ（dropped files 完整路径）：
  <https://pywebview.flowrl.com/guide/faq>
- pywebview JS–Python 桥（`run_js` 用于 CSP 受限页面）：
  <https://pywebview.flowrl.com/guide/interdomain>
- pywebview 6.2 源码（`Element.on()` 走 `evaluate_js`；`evaluate_js` 用 `eval` 包裹）：
  <https://github.com/r0x0r/pywebview/blob/6.2/webview/dom/element.py>
  <https://github.com/r0x0r/pywebview/blob/6.2/webview/window.py>
- WebView2 `postMessageWithAdditionalObjects` / `WebMessageReceived` 运行时行为，
  以本机 WebView2 Runtime 的 spike 结果为准；pywebview 6.2 的
  `webview/platforms/edgechromium.py` 与 `webview/js/api.js` 是当前实现的参考。
- 仓库内相关文件：
  - `web/src/components/workbench/AssetSlots.tsx`
  - `web/src/components/workbench/PromptEditor.tsx`
  - `app/media.py`（`MediaGuard`）
  - `app/validate.py`（`_rule_picture_refs`）
  - `app/prompt_h3.py`（`labels_for`）
  - `app/main.py`（`_run_window`）
  - `app/server.py`（`PAGE_CSP`）

---

## 12. 补充方案：引用标签着色 + 点击素材插入

> 本节是两个增量能力；与 §1–§11 的基础方案独立，可以在基础方案交付后追加，也可以
> 在 `MentionTextarea` 落地时一并实现。**不新增后端接口，不新增 npm 依赖。**
> 即使功能 1 的拖拽 spike 失败，功能 3 / 4 仍可独立交付。

### 12.1 结论与范围

| 功能 | 结论 | 依赖 |
| --- | --- | --- |
| 引用标签颜色区分 | 可行；用高亮层 + 透明 textarea 做内联着色，spike 验证对齐 / 选区 / IME | `MentionTextarea`（Task 7） |
| 点击素材插入光标 | 可行；用共享 prompt insertion target，复用 @ 的插入通道 | `MentionTextarea`、`assetRefs`、`AssetSlots` |

首版覆盖：工作台、极简生成、局部重绘的 `PromptEditor`。提示词助手 / 故事板全局参考 /
RefMod 只有 `AssetSlots`、没有 `PromptEditor`，不显示插入 affordance。故事板逐镜
提示词后续单独接入。

### 12.2 交互补充

见 §4.5 / §4.6。关键决策：

1. 标签颜色：图像=暖色、视频=冷色、音频=绿色；颜色只是辅助，标签文字本身仍可区分。
2. 选区存在时不删除选中文本，插到选区末尾。
3. 没有聚焦过提示词框时不猜位置，明确提示。
4. @ 菜单打开时点击素材，等价于选择菜单项，替换 `@查询`。
5. 只在有 `PromptEditor` 的页面显示插入按钮。
6. 插入成功不弹 toast，行内 600 ms 高亮反馈。

### 12.3 技术补充

见 §5.10 / §5.11。关键约束：

- 高亮层必须与 textarea 的字体、行高、内边距、宽度、`white-space` 完全一致；
  标签 span 不加粗、不加 padding / border，避免改变折行。
- textarea 透明文字只在默认态启用；选区 / IME / 强制高对比度时自动退回普通文字。
- 插入目标只在 textarea `focus` 时激活；注册 ≠ 激活。
- 插入走父组件 `onChange`，与 @ 插入一致；首版接受受控 textarea 的原生撤销限制。
- 所有标签文本由 `assetRefs` 的 `fullLabel` / `fullFrameLabel` 生成，AssetSlots 不
  自己拼字符串。

### 12.4 文件改动（增量）

| 动作 | 文件 | 责任 |
| --- | --- | --- |
| 新增 | `web/src/lib/promptInsertion.ts` | 插入目标注册 / 激活 / 插入 / 可用性订阅 |
| 新增 | `web/src/components/workbench/PromptHighlight.tsx` | 高亮层渲染、滚动 / 尺寸同步、选区 / IME 状态 |
| 修改 | `web/src/lib/assetRefs.ts` | 增加 `tokenizePromptRefs`、`fullFrameLabel`、`refKindClass` |
| 修改 | `web/src/components/workbench/MentionTextarea.tsx` | 接入高亮层；注册插入目标；实现 `insertAtCaret` |
| 修改 | `web/src/components/workbench/AssetSlots.tsx` | 行 / 卡 / 帧 chip 点击插入、插入按钮、成功高亮 |
| 修改 | `web/src/components/workbench/PromptEditor.tsx` | 传入 target label；prompt-meta 三类计数彩色 chip |
| 修改 | `web/src/components/workbench/MentionMenu.tsx` | 菜单标签按类型着色 |
| 修改 | `web/src/styles.css` | `--ref-*` 令牌、高亮层、插入按钮、成功态、chip 条 |
| 修改 | `docs/usage.md` | 补“点击素材插入”“标签颜色”说明 |

**不修改**：`app/*`、`docs/api.md`、`web/package.json`。

### 12.5 任务拆分（增量）

#### Task S0：高亮层 spike（1–2 小时）

**Files:** 无提交；临时组件放 `web/src/` 后删除，或直接在 `MentionTextarea` 上试。

- [ ] 用 `textarea` + 绝对定位高亮层渲染 200 行包含三种标签的提示词。
- [ ] 验证长行折行、滚动、末尾换行、手动拖高后逐行对齐。
- [ ] 验证选区拖选时文字可见、IME 组合时文字可见。
- [ ] 验证 `forced-colors` 模拟下文字可见。
- [ ] 记录结论：采用内联高亮 / 降级 chip 条。

**验收**：在高亮层上能准确看到光标位置，且不改动任何文本。

#### Task S1：颜色令牌 + 高亮组件

**Files:**
- Create: `web/src/components/workbench/PromptHighlight.tsx`
- Modify: `web/src/lib/assetRefs.ts`
- Modify: `web/src/styles.css`

- [ ] 三套主题新增 `--ref-picture` / `--ref-video` / `--ref-audio` 及 `-dim` / `-border`。
- [ ] `tokenizePromptRefs` 输出普通文本 + 三类 token；末尾补 `\u200b`。
- [ ] `PromptHighlight` 渲染 span，处理 `scroll` / `ResizeObserver` / 末尾换行。
- [ ] 选区 / IME / 强制高对比度状态。
- [ ] 标签样式只用 color / background / text-decoration，不加粗、不加盒模型。

**验收**：纯文本编辑器里三种标签颜色正确；滚动 / 拖高 / 选区 / IME 不错位。

#### Task S2：`MentionTextarea` 接入高亮层

**Files:**
- Modify: `web/src/components/workbench/MentionTextarea.tsx`
- Modify: `web/src/components/workbench/PromptEditor.tsx`

- [ ] textarea 透明文字、caret 可见；外层提供输入框背景。
- [ ] 高亮层宽高 / 滚动同步。
- [ ] 组合输入 / 选区状态切换。
- [ ] 三个编辑面全部生效；`showToolbar=false` 的页面也生效。
- [ ] 降级开关（chip 条）可一键切换。

**验收**：手工清单「功能 3」全部通过。

#### Task S3：插入目标注册表

**Files:**
- Create: `web/src/lib/promptInsertion.ts`
- Modify: `web/src/components/workbench/MentionTextarea.tsx`

- [ ] 实现 `registerPromptTarget` / `setActivePromptTarget` /
      `insertIntoActivePrompt` / `usePromptTargetsAvailable` / `useActivePromptLabel`。
- [ ] `MentionTextarea` 在 `focus` 时激活；卸载时注销并清空 active。
- [ ] `insertAtCaret` 复用 @ 的 `replaceRange`；@ 菜单打开时优先替换查询串。
- [ ] 选区非空时插到选区末尾，不删除选中文本。
- [ ] 插入后 focus + selection 恢复 + `scrollIntoView`。
- [ ] `disabled` / `readOnly` 不注册。

**验收**：在控制台/临时按钮调用 `insertIntoActivePrompt("<Picture 1>")`，能插入到
当前聚焦的编辑器光标处。

#### Task S4：`AssetSlots` 点击插入

**Files:**
- Modify: `web/src/components/workbench/AssetSlots.tsx`
- Modify: `web/src/styles.css`

- [ ] 行 / 卡片 / 帧 chip 接入 `tryInsert`。
- [ ] 行内 `AtSign` 按钮，键盘可聚焦，`aria-label` 带标签。
- [ ] 排除勾选框 / 尺寸输入 / 操作按钮 / 文本选择。
- [ ] `canInsert=false` 时不显示按钮、不改变 cursor。
- [ ] 成功态 600 ms 高亮；无 toast。
- [ ] 无光标时 toast 提示。

**验收**：手工清单「功能 4」全部通过。

#### Task S5：着色联动 + 文档

**Files:**
- Modify: `web/src/components/workbench/MentionMenu.tsx`
- Modify: `web/src/components/workbench/PromptEditor.tsx`
- Modify: `web/src/components/workbench/AssetSlots.tsx`
- Modify: `docs/usage.md`

- [ ] @ 菜单标签、素材槽徽标、prompt-meta 计数使用同一组 `prompt-ref-*` class。
- [ ] `prompt-meta` 增加 `<Picture>` / `<Video>` / `<Audio>` 三类计数。
- [ ] 文档补：标签颜色、点击插入、无光标提示、选中文本行为。
- [ ] 三套主题截图对照。

**验收**：列表、菜单、正文的颜色映射完全一致；文档与 UI 一致。

#### Task S6：全量验证

- [ ] `pytest` 全量（增量功能不改后端，预期不新增失败）。
- [ ] `tsc --noEmit` 0 error。
- [ ] `pnpm build` 通过。
- [ ] `build.ps1` 完整流水线通过。
- [ ] 真机 WebView2 手工清单（功能 1–4 + 回归）。
- [ ] 若版本已发布，按仓库约定 bump 版本。

### 12.6 风险与降级

| 风险 | 处理 |
| --- | --- |
| 高亮层错位 | spike 不过则降级为彩色 chip 条；功能 4 不受影响 |
| 选区文字不可见 | `.is-selecting` 隐藏高亮层、恢复 textarea 文字 |
| IME 候选不可见 | `.is-composing` 同上 |
| 强制高对比度模式 | `forced-colors` 媒体查询 |
| 插入目标猜错 | 注册 ≠ 激活；没有 focus 过就不插入 |
| 选中文本被误删 | 插到选区末尾，不删除 |
| 点击按钮误插 | `closest("button,input,label,a,select,textarea")` 排除 |
| 无 PromptEditor 页面出现按钮 | `usePromptTargetsAvailable()` 控制 |
| 原生撤销丢失 | 首版接受；后续评估 `setRangeText` + `input` 事件 |
| 标签颜色只靠色觉 | 标签文本本身含 Picture/Video/Audio，颜色只是辅助 |

---

## 13. 实施结果

> 已实施（2026-12-21）。本节记录与设计基线的差异与验证状态。

### 13.1 已落地

- **拖拽素材**：`app/native_drop.py` + `app/main.py` 原生消息桥；`CoreWebView2` 的读取
  通过 WinForms `BeginInvoke` 落到 UI 线程（WebView2 禁止后台线程访问），页面侧
  `web/src/lib/nativeDrop.ts` 负责监听 / zone / `__telaNativeDrop`；`AssetSlots` 支持
  refs、首帧、尾帧、帧行四种落点，含去重、类型过滤、64 上限、拖入高亮、浏览器模式提示。
- **@ 引用**：`web/src/lib/assetRefs.ts`、`promptMention.ts`、`promptInsertion.ts`；
  `MentionMenu`、`MentionTextarea`；`PromptEditor` 的纯文本 / 分区 / 分窗三个编辑面
  全部接入；`PromptEditor` meta 增加三类引用计数与悬空标签警告。`MentionMenu` 用实际
  渲染高度做上下翻转与视口夹取，避免靠近底部时偏离光标。
- **标签着色**：`PromptHighlight` 高亮层 + 透明 textarea；三套主题新增 `--ref-*`
  令牌；图像暖色、视频冷色、音频绿色；选区 / IME / 强制高对比度退回普通文字。
- **点击素材插入**：`promptInsertion` 注册表；行 / 卡片 / 帧 chip 可点击并带
  `AtSign` 按钮；无光标提示、选中文本不删除、@ 查询替换、标签内部吸附到末尾。
- **测试**：`tests/test_native_drop.py` 10 条；`docs/usage.md` 已补说明。

### 13.2 验证状态

- `python -m pytest -q -p aclfix --basetemp .tmp\pt`：**1316 passed**。
- `pnpm exec tsc --noEmit`：0 error。
- `pnpm build`（完整权限环境）：通过，1789 modules；CSS 约 124.6 kB / JS 约 884 kB。
- `build.ps1 -Clean`：完整流水线通过（前端 → PyInstaller → 冒烟 → NSIS）；打包冒烟
  `/api/health` 返回 `version 0.15.0`。
- 纯函数辅助检查：`assetRefs` / `promptMention` 的标签编号、@ 查询、过滤、插入、
  悬空标签、tag 内部判定均通过。
- **产物**：`TelaDesktop-Setup-0.15.0.exe` 22,964,498 字节，SHA256
  `A0B8C1A7…CEC4961`；免安装版 exe 13,438,624 字节，SHA256
  `6909E3CE…0FA1D3B`；目录 47,865,535 字节 / 804 个文件；exe 与安装包
  `FileVersion` / `ProductVersion` 均为 `0.15.0`。
- **未完成**：真实 WebView2 窗口里的 `postMessageWithAdditionalObjects` →
  `WebMessageReceived` 桥、内联高亮层的逐行对齐 / 选区 / IME、以及点击插入的实际
  焦点行为尚未在本机窗口手工验收（打包冒烟不覆盖交互）。

### 13.3 与设计基线的差异

- 版本已升级到 `0.15.0`（`app/__init__.py` / `web/package.json` / `build.ps1` /
  `installer.nsi` 四处同步）。
- 浏览器模式仍不支持拖拽（只提示），与设计一致。
- 程序化插入首版仍走受控 `onChange`，原生撤销限制保留。
- 故事板逐镜提示词的 @ / 点击插入仍后置。

