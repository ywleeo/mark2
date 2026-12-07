# Mark2 架构白皮书

## 文档目的

本文档描述 Mark2 当前正式架构，重点说明 5 件事：

1. 系统由哪些核心层组成
2. 目录结构如何组织
3. 每一层分别承接什么职责
4. 新功能如何扩展接入
5. 当前工程标准是什么

开发流程见 [DEVELOPMENT.md](DEVELOPMENT.md)。
日志规范见 [DEBUG_CONVENTIONS.md](DEBUG_CONVENTIONS.md)。

---

## 一、架构总览

Mark2 当前采用“核心 Manager + 装配层 + 业务模块 + UI 组件”的分层结构。

核心业务由以下 8 个 Manager 承接：

| Manager             | 职责                                                            |
| ------------------- | --------------------------------------------------------------- |
| `DocumentManager`   | 文档身份、激活态、rename、dirty、保存目标路径                   |
| `WorkspaceManager`  | open files、shared tab、sidebar 状态、workspace snapshot 持久化 |
| `PaneManager`       | 单栏/左右双栏、主副栏文档分配、焦点栏、分栏比例               |
| `ViewManager`       | 视图模式解析、renderer 分发、视图激活协议                       |
| `CommandManager`    | 系统命令注册与执行                                              |
| `KeybindingManager` | 快捷键与命令绑定                                                |
| `FeatureManager`    | AI、Scratchpad、Card Export 等功能模块挂载                      |
| `ExportManager`     | 图片、PDF 等导出能力                                            |

`AppState` 负责共享 UI 状态与兼容镜像状态。
`navigationController`、`fileOperations`、`fileMenuActions` 等模块负责运行时事务协调。
`components/` 下的编辑器、查看器、面板组件负责展示与交互。

高层关系如下：

```mermaid
flowchart TB
    subgraph Input ["入口层"]
        UI["Menu / Keybinding / Toolbar / FileTree / Tabs"]
    end

    subgraph Core ["调度层"]
        CMD["CommandManager"]
        WS["WorkspaceManager"]
        PANE["PaneManager"]
        NAV["navigationController"]
    end

    subgraph Domain ["业务层"]
        DOC["DocumentManager"]
        FEAT["FeatureManager"]
        EXP["ExportManager"]
    end

    subgraph Output ["渲染层"]
        VIEW["ViewManager"]
        RENDER["Renderer / Editor / Viewer"]
    end

    UI --> CMD
    CMD --> WS
    CMD --> FEAT
    CMD --> EXP
    WS --> NAV
    PANE --> NAV
    NAV --> DOC
    DOC --> VIEW
    EXP --> VIEW
    VIEW --> RENDER
```

---

## 二、目录结构

当前核心目录结构如下：

```text
src/
  api/                  Tauri invoke 封装（filesystem、clipboard、aiProxy 等）
  app/                  应用装配、setup、controller
  components/           UI 组件、编辑器、查看器、面板
  config/               配置（代码主题、feature flags、CodeMirror 语法等）
  core/
    commands/           CommandManager、KeybindingManager
    diagnostics/        Logger、TraceRecorder、文件日志
    documents/          DocumentManager（tab 真源）、DocumentModel（内容真源）、DocumentRegistry（替代 fileSession）
    export/             ExportManager
    features/           FeatureManager
    views/              ViewManager
    layout/             PaneManager（固定左右文档栏状态）
    workspace/          WorkspaceManager
    DocumentIO.js       文档读写 IO
    EventBus.js         事件总线
  extensions/           TipTap 扩展（Mermaid、Math、CSV、Search 等）
  features/             编辑器增强功能（剪贴板增强、代码复制、搜索框）
  fileRenderers/        文件类型 renderer 与 handler
  i18n/                 多语言支持（中文/英文）
  modules/              业务模块与运行时控制器
  renderer/             渲染层辅助（FileTreeManager）
  services/             基础服务与适配层
  state/                AppState、EditorRegistry、TabHistoryManager
  utils/                工具函数（平台检测、导出、Mermaid 渲染等）

src-tauri/
  src/                  Rust 命令与桌面端能力（fs_commands、ai_proxy、menu、media_stream、spreadsheet、security_scope、macos_security）
  icons/                应用图标资源
  gen/                  生成文件与 schema
```

目录分工如下：

| 目录                 | 说明                             |
| -------------------- | -------------------------------- |
| `src/api/`           | Tauri invoke 前端封装层          |
| `src/core/`          | 内核层，承接系统正式协议与真源   |
| `src/app/`           | 装配层，负责初始化顺序与模块连接 |
| `src/config/`        | 配置与 feature flags             |
| `src/components/`    | 展示层与交互层                   |
| `src/extensions/`    | TipTap 编辑器扩展                |
| `src/features/`      | 编辑器增强功能                   |
| `src/fileRenderers/` | 文件类型渲染扩展层               |
| `src/i18n/`          | 多语言（中文/英文）              |
| `src/modules/`       | 业务模块与事务协调层             |
| `src/renderer/`      | 渲染层辅助                       |
| `src/services/`      | 文件、权限等服务封装             |
| `src/state/`         | 共享状态与实例注册               |
| `src/utils/`         | 可复用工具与导出辅助逻辑         |
| `src-tauri/`         | Tauri/Rust 桌面能力层            |

---

## 三、核心部分职责

### 1. DocumentManager

`DocumentManager` 承接文档生命周期真源，同时是 **tab 列表的唯一真源**。

它维护：

- 当前激活文档路径
- 文档实体（path、tabId、kind、viewMode、dirty、pinned）
- `openOrder` — 打开文档的顺序列表，file tab 列表由此派生
- `pinned` — 区分 file tab（`true`）与 shared 预览 tab（`false`，不进 openOrder）
- `open / activate / rename / close / markDirty / reorder`
- 事件订阅（`open / close / activate / rename / dirty / update / reorder`）

`TabManager` 和 `OpenFileManager` 都订阅 DocumentManager 事件，作为纯派生渲染层。

标签页右键菜单由 `modules/tab-context-menu/` 独立承接，复用文件树菜单的呈现与清理协议，
通过 `document.closeTabs` 命令调用既有关闭事务。批量关闭使用操作开始时的标签身份快照，
后台标签先关闭、当前标签最后关闭；取消或未能关闭时中止后续操作。关闭已保存仅处理磁盘文稿，
并在逐项关闭前复核 dirty 与保存中状态。路径定位和副栏打开继续复用现有命令。

典型主链：

```text
handleFileSelect
  -> DocumentManager.openDocument / activateDocument
  -> fileOperations.loadFile
  -> saveCurrentFile 读取 active path
```

### 1b. DocumentModel / DocumentRegistry

`DocumentModel` 是单一文档的内存内容真源。

它持有：

- 权威内容（`_content`）与磁盘基线（`_originalContent`）
- `dirty` 由两者比较派生，不允许外部直接写
- 引用计数（`acquire / release`），为多视图共享做准备
- 事件通知（`change / save / reload / rename`）

`DocumentRegistry` 替代已删除的 `fileSession`，负责：

- 对 markdown/code 类文件按需创建 `DocumentModel`
- 对二进制文件维持轻量 cache
- 保持原 fileSession 的 API 形状，调用方无需改动

编辑器（`MarkdownEditor` / `CodeEditor`）通过 `attachDocument(doc)` 统一接入 DocumentModel，dirty 基线从 doc 读取，不再依赖外部拼装的 `fileData`。同一文档绑定多个编辑器时，每个实例使用独立的 change source：本地编辑先提交模型，其他实例消费 `content` 事件更新视图，且同步事务不进入接收方撤销栈、不重复触发自动保存。

### 1c. Markdown 源码保留序列化

Markdown 所见即所得编辑不再在保存前将整棵 ProseMirror 文档重新生成为 Markdown。`SourcePreservingMarkdownSerializer` 在文件加载时记录顶层块与原始源码区间，保存时按以下优先级输出：

1. 未编辑块直接复用原始字节，保留 Setext 标题、强调符号风格、空行、HTML 注释和引用定义。
2. 仅文字变化时，在原块源码上替换对应文本，不改写外层 Markdown 标记。
3. 列表层级、表格结构、mark 等结构变化时，只重新序列化所属顶层块，不扩散到其他块。
4. 源码模式重新解析、文件重载或标签恢复时，同步重建对应的源码布局快照。

`DocumentModel` 仍然保存完整内容真源，Rust 层仍以原子方式写入完整文件；“局部”指 Markdown 生成范围，不是在磁盘文件中做就地字节覆盖。

### 1d. 崩溃恢复与版本历史

磁盘文档的恢复链建立在共享 `DocumentRegistry` 之上，不直接订阅某个编辑器实例，因此主栏、副栏和源码模式共用同一套可靠性机制：

- `RecoveryService` 监听 `DocumentModel` 事件；文档变 dirty 后防抖写入唯一的 `pending` 恢复点，窗口销毁前强制刷新。
- 第一次编辑时先保存当前磁盘基线；每次成功保存后追加一个 `history` 版本，并原子清除对应 `pending`。
- `RecoveryController` 在启动后筛掉已与磁盘一致的过期恢复点，再让用户选择恢复、稍后处理或忽略。
- 恢复正文只写回 `DocumentModel` 并标记为 dirty，不直接覆盖磁盘；若磁盘修改时间已经变化，同时标记外部冲突。
- `untitled://` 文档继续由 `WorkspaceManager` 的热退出快照负责，避免同一内容被两套机制重复持久化。

恢复仓库位于 Tauri app data 的 `recovery/` 目录。Rust `recovery_store` 使用独立索引和正文文件、同目录原子替换及每文档 20 份历史上限。索引必须先原子提交，再删除失效正文，保证中途崩溃最多留下无引用文件，不会留下指向已删除正文的索引。

### 2. WorkspaceManager

`WorkspaceManager` 承接工作区级快照的持久化与恢复。

它维护：

- workspace 快照字段（`openFiles`、`sharedTabPath`、`currentFile`、sidebar 状态、`layout`）
- 应用启动时从快照向 `DocumentManager` 还原文档列表
- workspace persist（将 DocumentManager 的当前 openOrder 写回快照）

注意：运行时 tab 列表的真源是 `DocumentManager`，WorkspaceManager 只在启动和持久化时介入。

### 2b. PaneManager / Pane Runtime

`PaneManager` 是文档栏布局的唯一状态真源，只支持 `single` 和固定左右 `dual` 两种模式，不提供上下、嵌套或任意方向抽象。

- 主栏沿用 `DocumentManager`、标签栏、文件树和原有 `EditorRegistry`
- 副栏只分配一个对比文档，不复制标签栏和文件树
- `focusedPaneId` 决定保存、撤销、重做、查找和工具栏的命令目标
- `splitRatio` 限制为 25%–75%，并写入工作区快照
- 同一文档允许同时占据主副栏，两边共享唯一 `DocumentModel`，但保留独立光标、选区、滚动位置和撤销栈
- `untitled://` 临时文档不进入副栏，必须先在主栏保存为真实文件

副栏由 `SecondaryPaneRuntime` 延迟创建独立的 `EditorRegistry`、编辑器/查看器实例与 `DocumentSessionManager`。两个 Runtime 可编辑不同文档，也可编辑同一文档；文本内容通过共享 `DocumentRegistry` 和 lease 引用协议管理，避免副栏释放时误清主栏缓存。同路径保存、保存期格式化和外部文件刷新都在原 `DocumentModel` 上提交，保证两个视图持续绑定同一对象。

副栏加载采用串行事务：读取和渲染期间只维护候选状态，最后一次请求才可以提交 `currentPath`、视图和 lease；失败时恢复上一份已提交文档。副栏文件监听同样使用 `ownerId` 租约，主栏标签和副栏可以共享同一个原生 watcher，只有最后一个 owner 释放后才真正停止监听。

```text
PaneManager（布局与焦点）
  ├─ primary -> DocumentManager + tabs/tree + primary EditorRegistry
  └─ secondary -> single document + SecondaryPaneRuntime + scoped EditorRegistry
                         └─ shared DocumentRegistry（内容真源与 lease）
```

应用级命令必须从 `getActivePaneContext()` 获取目标栏；文件树、标签导航和工作区恢复必须继续读取 `DocumentManager.activePath`，两者不可混用。

### 3. ViewManager

`ViewManager` 承接视图模式和渲染协议。

它提供：

- `resolveViewMode(filePath)`
- `resolveRenderer(filePath, targetViewMode)`
- `activateView(viewMode, options)`
- `createViewProtocol()`

当前以下能力都通过 `ViewManager` 协议协作：

- `fileOperations`
- renderer handlers
- markdown/code/svg/csv mode toggle
- `windowLifecycle`
- `fileMenuActions`

### 4. CommandManager

`CommandManager` 承接系统动作入口。

它负责：

- 命令注册
- 命令执行
- payload 与 context 透传
- 执行日志

菜单、快捷键、toolbar、context menu 等系统动作都会先进入 `CommandManager`。

### 5. KeybindingManager

`KeybindingManager` 承接快捷键绑定关系。

它负责：

- 默认快捷键注册
- 按键与命令映射
- 按键触发分发

当前快捷键主链如下：

```text
keydown
  -> KeybindingManager
  -> CommandManager
  -> command handler
```

### 6. FeatureManager

`FeatureManager` 承接功能模块挂载。

当前已经纳入：

- `ai-sidebar`
- `scratchpad`
- `card-export`

每个 feature 通过 `mount / unmount / getApi` 参与应用运行。

### 7. ExportManager

`ExportManager` 承接导出能力。

当前导出链路如下：

```text
menu / toolbar
  -> command
  -> ExportManager
  -> exporter
```

当前已经纳入：

- `currentView.image`
- `currentView.image.mobile`
- `currentView.pdf`

### 8. app 装配层

`src/app/` 下的 setup 与 bootstrap 承接初始化装配。

这一层负责：

- 创建 Manager
- 注册命令
- 注册 feature
- 注册 export
- 连接 UI 和 Manager
- 组织启动顺序

### 9. 业务模块层

`src/modules/` 承接运行时事务。

典型模块包括：

- `navigationController` — tab 激活事务、fallback 决策
- `fileOperations` — 文件加载、保存
- `fileMenuActions` — 文件菜单动作
- `recentFilesActions` — 最近文件
- `workspaceController` — workspace restore/apply
- `statusBarController` — 状态栏控制
- `untitledFileManager` — untitled 文件管理
- `fileWatchers` / `fileDropController` — 文件监听与拖拽
- `file-exclusions/` — 应用级目录发现规则的独立配置、持久化和跨窗口订阅。`SettingsFileExclusionsSection` 管理草稿，Rust `file_exclusions` 使用同一匹配器服务工作区目录查询和全文搜索；规则变更后刷新文件树并使旧查询失效，通用文件服务和已打开文稿不应用显示排除。详见 [全局文件排除规则](FILE_EXCLUSIONS_DESIGN.md)。
- `documentSessionManager` — 文档会话管理（本地写入抑制、watcher 事件过滤）
- `menuExports` / `menuListeners` — 菜单导出与监听
- `windowFocusHandler` — 窗口焦点处理
- `markdownCodeMode` / `svgCodeMode` / `csvTableMode` — 视图模式切换
- `scratchpadPanel` — 面板模块
- `ai-assistant/` — AI 助手
- `ai-file-task/` — 按文档隔离的 AI 多轮对话与工作稿。`DocumentTaskConversation` 统一清理、迁移与限制完整问答历史；`DocumentTaskResultStore` 持久化历史和当前可编辑工作稿；`DocumentTaskEngine` 将历史问答放入模型消息序列，并按需读取当前文档或工作稿。侧栏挂载于 `content-wrapper`，与工具栏顶部对齐并跨越工具栏和正文，顶部空白格延续标签栏底色；每条 AI 回复下方的插入、创建文档和复制操作绑定该条回复并随内容滚动，“新对话”位于侧栏头部；输入区固定在底部，输入提示使用占位文字，生成状态与输入框对齐并仅留 6px 间距；Enter 发送、Shift+Enter 换行，输入法确认不发送；发送立即清空输入，失败或取消恢复未完成的提问且不清除已完成问答，切换 tab 后后台结果仍绑定源文档。“新对话”清空该文档历史；历史最多保留最近 20 轮，并按 120,000 字符预算淘汰旧轮次，最新一轮不截断。
- `card-export/` — 卡片导出
- `document-library/` — Editorial 文档工作区。`DocumentHistory` 持久化已使用文件的路径、显示标题、保存时间和列表顺序，一次性迁入已有最近文件，不继承旧的 50 条容量限制；打开、切换和未保存的编辑不重排，新增文档或有内容变化的保存成功后进入顶部；排序订阅 DocumentModel 的成功保存快照，无修改的重复保存与保存失败不调整位置。`DocumentTitleReader` 优先提取正文一级标题或首句，本地读取并发限制为 3，内存中最新编辑优先于磁盘旧值；条目只显示单行正文标题或首句。`DocumentLibraryView` 提供新建、打开和移除记录，Mark2 标识旁的按钮打开工作区全文搜索；`DocumentLibraryContextMenu` 复用文件树菜单的定位与事件生命周期，文件操作始终绑定右键目标路径，重命名与移动成功后也同步已关闭文档的索引，删除取消或失败时保留记录；控制器通过文档生命周期投影选中、未保存、标题更新、重命名和关闭状态。已保存文件关闭 tab 后仍保留入口；未命名文档只来自当前工作区，不进入长期历史。Editorial 隐藏主栏 tab，列表、打开文件、链接与搜索导航复用已有 shared preview 位置，不再为磁盘文件新增固定 tab；切换前沿用保存检查，保存失败则停止导航，临时草稿与 Classic 已有固定文档继续保留。预览关闭沿用 shared 分支释放 watcher、session 与模型，单栏移除整行 tab 头；双栏使用横跨编辑区的共享工具栏，通过“正在编辑左/右栏”和文档头焦点色明确作用目标，焦点切换时同步绑定编辑器后再查询异步状态。两栏正文标题与副栏关闭控件使用紧凑文档头，顶栏与工具栏贯通同一纸色。移除记录不删除文件。文档模式的全文搜索以历史文档为范围，普通工作区仍使用目录与打开文件。

自定义 AI 网关与预设服务商统一通过 Rust AI 代理请求 `GET <baseUrl>/models`，携带 Bearer API Key，读取 `{ "data": [{ "id": "model-id" }] }`。设置卡片显式区分地址、遮罩密钥和模型 ID；获取后更新模型选择器，保存时沿用自定义 provider 的 `models` 字段。空响应、失败及配置已删除/变更的过期请求不覆盖已有模型；错误提示不回显远端正文或密钥。

文档任务请求使用 `DocumentTaskStreamTransport` 接收 SSE，并由 `CompletionStream` 将正文、工具名称/参数分片合并成完整 Chat Completions 结果后再执行。思考内容只计数、不存入回复；网关返回普通 JSON 也可兼容。Rust 代理没有流式生成总超时，连接等待及每次 body 读取按连续无响应时间计时，文档任务默认 90 秒；收到任何网络数据（含思考和心跳）重新开始计时。中文 UTF-8 跨块字节保留到完整字符才回传，避免替换提案原文变成乱码。收到 `[DONE]` 即清理监听及后端连接；关闭任务在等待首包时也可取消。真正的无响应超时保留正文与输入，显示可重试的轻提示。

文档任务执行器没有固定的工具轮次、子任务次数或新文档创建次数上限，由模型自行选择继续工具工作或输出最终回复。空正文且无工具、或网关响应截断时，保留原会话和已验证提案，追加恢复提示后继续；连续空响应只更新同一提示，不无限积累空消息。重复提交同一原文范围会更新旧提案，不制造重叠；其他不相交的修改继续保留。用户取消或临时文档生命周期失效时取消当前流式连接并停止后续调用，创建文档的意图核对仍保留。诊断只记录轮次、实际工具调用数、验证失败类型及有效修改数，不记录工具参数、文档正文或密钥。模型明确停止处理时保留正文与输入并显示轻提示。

AI 文档修改采用待应用提案协议 `propose_document_edits`：`DocumentSourceReferences` 将本轮原文按 Markdown 顶层块划分，读取返回整体/块 `source_id` 与正文且不重复传输源码；模型优先提交 `source_id` 与 `new_text`，无需复制长原文或计算位置。应用将引用解析为源码和精确锚点，区分重复段落，仍逐字校验。也兼容唯一、逐字匹配的 `old_text` 与 `new_text`，允许插入段落和删除，单批最多 32 处、200,000 字符。提案跟随所属回复预览、持久化并计入聊天容量，发送历史给模型时仍只使用 role/content。只有用户点击“应用修改”才执行；应用入口核对活动文档路径、临时文档生命周期及全部原文匹配，缺失、无锚点的重复原文或重叠时整批拒绝，其他源码逐字保留。普通完整回复可点击“替换当前文档”。两种应用均走编辑器编辑事务及既有 dirty/自动保存链路，不直接覆写磁盘。CodeMirror 使用原生历史隔离；Markdown 编辑器用 `MarkdownSourceHistory` 的可逆源码步骤把 frontmatter、隐式源码与正文放入同一个原生 undo/redo 事件，加载或外部同步仍不进入撤销历史。

浮框外壳统一使用 `--floating-panel-radius: 14px`，沿用 About 圆角；Settings、恢复、工具栏菜单、右键菜单、下拉框及皮肤覆盖均消费同一变量，内部输入框、按钮和气泡保持各自形状。

临时文档的 AI 问答只在当前应用实例内保留，并用每次创建时生成的 `documentId` 校验归属；不写入持久层，也不读取任何已保存的临时聊天。切换 tab 可继续本次多轮对话，关闭后重建或重启应用不恢复旧聊天；磁盘文档仍按完整路径持久化。AI 默认为聊天回复，问候不会续执行已完成任务；`DocumentTaskCreationGuard` 在模型请求创建文档时独立核对当前用户意图，只接收最近对话与本轮消息，不接收文档或执行计划，拒绝或核对失败时不创建。用户点击回复下的“创建文档”按钮仍直接打开该条回复。

这一层负责把用户动作、文档状态、视图状态和工作区状态串起来。

### 10. 组件层

`src/components/` 承接界面与交互实现。

这一层包括：

- `TabManager`（纯派生渲染层，订阅 DocumentManager 事件重建 tab 列表，不再双写状态）
- `file-tree/`（FileTree、FileTreeState、FileTreeRenderer、FileActions、FileCreator、FolderLoader、OpenFileManager 等）
  — `OpenFileManager` 订阅 DocumentManager 事件，派生 open files 列表渲染
- `FileTreeContextMenu`
- `markdown-editor/`（MarkdownEditor、ContentLoader、SaveManager、LinkHandler、ImagePasteHandler、AiStreamManager 等）
- `markdown-toolbar/`（MarkdownToolbar、toolbarConfig）
- `code-editor/`（CodeEditor、LanguageSupport、ThemeSupport、CodeFormatter）
- `SpreadsheetViewer` / `SheetPickerDialog`
- `PdfViewer`
- `ImageViewer` / `ImageModal`
- `MediaViewer`
- `UnsupportedViewer`
- `SettingsDialog` / `KeybindingsSettings`
- `TocPanel`
- `OpenFilesView`
- `AppMenu`（Windows 专有前端菜单）
- `FileMover` / `FileRenamer`
- `ExternalDropHandler` / `FileWatcher`
- 各类 sidebar / dialog / panel

组件层通过协议、Manager API 和 controller 协作。

#### Mermaid 图表绘制

`src/utils/mermaidRenderer.js` 负责 SVG 挂载和交互，`MermaidRenderScheduler`
负责串行调度、取消旧任务、视口观察和有界 LRU 缓存。阅读时优先绘制视口及其
邻近区域，远处的图接近屏幕后再绘制；缓存按源码和皮肤配色/明暗签名区分，
切换主题保留其他主题的缓存。任务返回后必须复查节点、源码和主题是否仍有效。

全文导出必须在克隆正文前调用 `await renderMermaidIn(root, { eager: true })`，
确保 PDF、图片和分享页不依赖用户是否已滚动浏览所有图表。导出期间外观发生
变化时，渲染器会补齐最新主题后再返回。

#### 外观系统分层

应用外观由三个互不替代的维度组成：

- `skin`：负责布局、排版气质、组件形态与交互行为。
- `colorSchemes`：按 skin 独立保存配色选择，只负责语义颜色。
- `appearance`：负责 `light`、`dark` 或跟随系统，并选择配色的对应明暗版本。

皮肤与可用配色在 `src/config/appSkins.js` 注册。运行时由
`src/utils/editorSettings.js` 将结果写入根节点的 `data-app-skin`、
`data-color-scheme` 与 `data-theme-appearance`。皮肤布局放在
`styles/skins/`，配色变量放在 `styles/color-schemes/`，Markdown 主题只消费
语义变量。Mermaid、分享页、导出和 HTML 预览必须沿用同一配色选择，不能再维护
独立的颜色常量。

当前 Classic 内置黑白、森绿、鸢尾，Editorial 内置红陶、松墨、靛青。Classic
仍允许用户选择独立的 Markdown 排版主题；选择默认 Markdown 主题时，正文颜色会
完整跟随 Classic 配色，其他 Markdown 主题则继续使用其自身的文档色彩定义。

### 11. 状态与实例层

`src/state/` 承接共享状态与实例注册。

当前主要包括：

- `AppState`
- `EditorRegistry`
- `TabHistoryManager`

这一层支撑 UI 同步、实例访问、Tab 历史管理和兼容层状态共享。

---

## 四、运行时主链

### 1. 启动链

当前启动顺序如下：

```text
main.js
  -> 创建基础设施与共享状态
  -> 创建核心 Manager
  -> 创建 controller / setup
  -> appBootstrap 注册命令、功能、导出
  -> 恢复 workspace
  -> 恢复或打开当前文档
```

### 2. 文件打开链

当前文件打开链如下：

```text
fileTree / recent / open dialog
  -> handleFileSelect
  -> fileOperations.loadFile
  -> ViewManager.resolveViewMode
  -> ViewManager.resolveRenderer
  -> renderer.load(...)
  -> DocumentManager / WorkspaceManager 同步
```

### 3. Tab 切换与关闭回退链

当前 tab 切换和关闭回退链如下：

```text
tab intent
  -> activateTabTransition
  -> 计算 fallback
  -> 提交 active tab
  -> 同步 fileTree
  -> handleFileSelect
  -> loadFile
```

当前已经覆盖以下场景：

- 普通 tab 点击切换
- 关闭 file tab 后回退
- 关闭 untitled/import tab 后回退
- 关闭 shared tab 后回退
- 删除当前文件后的 fallback 激活

### 4. 保存链

当前保存链如下：

```text
document.save
  -> saveCurrentFile
  -> DocumentManager active path
  -> markdown/code writer
  -> dirty = false
```

### 5. 自动保存链

当前自动保存链如下：

```text
handleFileSelect
  -> autoSaveActiveFileIfNeeded
  -> saveCurrentFile 或 skip
  -> load next file
```

同路径 no-op 切换已经在切换链上短路。

---

## 五、扩展方式

### 1. 新增文件类型 / 视图

标准接入顺序：

1. 在 `fileTypeUtils` 定义扩展名和默认 `viewMode`
2. 在 `fileRenderers/handlers` 新增 renderer
3. 通过 `RendererRegistry` 注册 renderer
4. 如有需要，接入对应 viewer / pane
5. 交给 `ViewManager` 统一解析和激活

### 2. 新增命令

标准接入顺序：

1. 在 `commandIds.js` 新增命令 ID
2. 在 `commandSetup.js` 注册 handler
3. UI 入口通过 `commandManager.executeCommand()` 执行
4. 如需快捷键，在 `KeybindingManager` 注册默认绑定

### 3. 新增功能模块

标准接入顺序：

1. 在 `featureSetup.js` 注册 feature
2. 提供 `mount()`，按需提供 `unmount()` 和 `getApi()`
3. 通过 `FeatureManager` 挂载
4. 在命令层或视图层消费 feature API

### 4. 新增导出能力

标准接入顺序：

1. 在 `exportSetup.js` 注册 exporter
2. 定义稳定 export id
3. 在命令层提供导出命令入口
4. 通过 `ExportManager` 执行

### 5. 新增工作区能力

标准接入顺序：

1. 把需要持久化的工作区状态纳入 `WorkspaceManager`
2. 在 restore / persist 链上接入
3. 在 UI 层消费工作区快照

### 6. 新增文档生命周期能力

标准接入顺序：

1. 把文档状态纳入 `DocumentManager`
2. 在 `handleFileSelect / loadFile / saveCurrentFile` 主链接入
3. 在需要的模块里读取统一文档上下文

---

## 六、工程标准

### 1. 真源标准

当前真源分工如下：

- 当前文档：`DocumentManager`
- 当前工作区快照：`WorkspaceManager`
- 当前命令入口：`CommandManager`
- 当前视图协议：`ViewManager`
- 当前功能挂载：`FeatureManager`
- 当前导出能力：`ExportManager`

### 2. 接入标准

系统动作接入标准：

```text
UI -> CommandManager -> handler -> Manager / module
```

视图切换接入标准：

```text
module / renderer -> ViewManager.createViewProtocol() -> view.activate(...)
```

功能模块接入标准：

```text
featureSetup -> FeatureManager -> feature api
```

导出接入标准：

```text
command -> ExportManager -> exporter
```

### 3. 日志标准

关键链路通过结构化日志验收。

当前正式日志域包括：

- `documents`
- `workspace`
- `views`
- `commands`
- `features`
- `export`
- `io`

详细规范见 [DEBUG_CONVENTIONS.md](DEBUG_CONVENTIONS.md)。

### 4. 文档标准

当前 `docs/` 文档分工如下：

- `ARCHITECTURE.md`
  当前正式架构白皮书
- `DEVELOPMENT.md`
  开发规范、接入流程、发布流程
- `DEBUG_CONVENTIONS.md`
  日志与 trace 约定

AI 对话计时使用 `DocumentTaskTimer` 单调时钟，覆盖读取、所有工具轮次和模型生成；Thinking 前实时显示，完成后的 `durationMs` 随该条助手回复保存与恢复，不传入模型上下文。历史无耗时的数据不伪造显示。Send 在运行时切换为 Stop，任务取消经 AbortSignal 立即传入主请求、子任务及创建意图核对，释放后端流与监听；已有问答及未完成提问保留，迟到结果无法写回，新发送独立计时。关闭与销毁释放刷新定时器。

## 发行渠道边界

`tools/release/` 统一生成 `github` / `mas` 构建计划，使用 Tauri 配置叠加而非改写源码。Cargo 的互斥渠道 features 决定是否编译生产 DevTools、更新和重启插件；Vite 的编译常量控制前端入口和模块裁剪。MAS 不加载更新 IPC 权限，独立使用沙盒 entitlements、前端目录和原生构建目录。

`src/modules/distributionUpdates.js` 是命令和启动层的更新适配边界；业务编辑器不判断发布渠道。`src/modules/privacy/` 管理第三方接收方授权，两种渠道共用，网络请求在发出前经过门禁。

MAS 发布工具以显式动作完成预检、打包、验证、上传、状态查询和提审，产物报告绑定精确版本、构建号与 PKG 校验和。使用方式见 [发布工具](../tools/release/README.md)。

### 商店买断

MAS 通过 App Store 付费下载一次购买，全功能开放。客户端不接入 StoreKit 订阅，不验证编辑权益，也不向编辑器或命令系统注入付费门禁；已有免费用户继续使用完整功能。AI 使用用户自己的 API Key，购买不包含模型额度。GitHub 渠道保持现有开放能力。
