# Mark2 渲染器与编辑器拆包方案

状态　0.1.0 已完成首轮本地拆包，可在浏览器和 WebView 中嵌入。尚未发布到 npm。交互版基线为 `c53c4f33`，拆包分支为 `feat/markdown-packages`。

## 在其他项目里试用

在 Mark2 根目录执行 `npm ci`，再执行 `npm run verify:packages`。后者生成临时目录，在仓库外分别安装真实 tarball，检查依赖并构建两个示例。终端会打印目录路径。把需要的压缩包拷到目标项目的 `vendor` 目录，按用途选一条安装命令。

```bash
# 只读项目
npm install ./vendor/mark2-renderer-0.1.0.tgz

# 编辑项目，同时提供两个尚未公开发布的包
npm install ./vendor/mark2-renderer-0.1.0.tgz ./vendor/mark2-editor-0.1.0.tgz
```

目标项目需要支持 ESM 和 CSS 资源导入。入口说明见 [Reader](../packages/renderer/README.md) 和 [Editor](../packages/editor/README.md)。优先使用根入口和样式入口。其余子入口供 Mark2 桌面适配层使用，后续可能调整。

## 本轮实现与验证范围

- 共享的分词器、预处理、节点映射、触控板事件处理位于 renderer。只读入口可单独安装，无 TipTap、ProseMirror 和 Tauri。代码高亮和 KaTeX 目前随入口加载。
- editor 提供 ProseMirror 解析与写回、选区、撤销、四类对象交互和实例生命周期。桌面应用通过原有路径接入相同的实现，保留本地文件、旧 HTML 兼容、工作区、AI 与全局快捷键。桌面导出链仍使用原来的主题文件。嵌入版提供独立的 Classic 和 Editorial 正文样式。
- 单独使用时，原始 HTML 显示为文本，粘贴采用纯文本。图片只有经过宿主 `resolveImage` 授权才加载，返回 Blob 时由组件管理临时地址。切换文稿会取消旧的图片请求，清空该实例的撤销历史。桌面图片代理只在宿主启用。
- 已验证两份独立项目的安装与 Vite 构建、单份 ProseMirror 依赖、严格 TypeScript 使用示例及浏览器内的双实例输入、撤销、主题切换、四类对象写回、异步图片取消和卸载。浏览器基线使用《把海浪拍成雾》，桌面编辑扩展在两套皮肤下的前后截图分别一致。首次测得示例 JS 经 gzip 压缩约为 270 kB 和 423 kB，不含字体和 CSS。
- 待实机验收的项目包括 macOS 物理触控板轻点、中文输入法组合输入、桌面文件保存和切换。后续再评估公式与高亮按需加载、桌面主题与嵌入样式的进一步合并。

## 先用两个场景验收

1. Mark2 Press 拿到 AI 生成的 Markdown，直接排版成可阅读的文章。它只安装渲染器，首屏无需启动桌面应用、编辑器、账户或工作区。
2. 另一个 Web 项目在自己的页面里嵌入编辑器。用户可以编辑表格、图片、公式和代码块，保存由该项目处理。Mark2 桌面版也使用这个编辑器，继续负责本地文件、快捷键、窗口和 AI。

先以原生 JavaScript、浏览器和 WebView 为目标。首版不承诺服务端生成 PDF、EPUB、React 组件或多端同步。后续的题图与知识博物馆排版可以做成渲染器的可选主题。

## 两个包如何分工

| 所属 | 负责 | 暴露给调用方 |
| --- | --- | --- |
| `@mark2/renderer` | Markdown 解析、节点语义、只读排版、主题、代码高亮、公式、图片布局 | `parse`、`mountReader`、主题 CSS 和可选扩展入口 |
| `@mark2/editor` | 基于同一份内容模型的 TipTap 编辑、选区、输入法、撤销、对象菜单、保真写回 | `mountEditor`、`setMarkdown`、`getMarkdown`、`focus`、`destroy` 和编辑事件 |
| 宿主项目 | 文件与授权、保存及冲突、工作区、AI、外部链接、剪贴板、系统对话框、全局命令 | 在挂载时注入可选能力，接收变更通知 |

依赖方向为宿主 → 编辑器 → 渲染器。纯阅读宿主只依赖渲染器。两个包都不能反向导入 Mark2 应用。共享代码放在渲染器的子入口，暂不增加第三个包。

### 最小用法

```js
import { mountReader } from '@mark2/renderer'
import '@mark2/renderer/style.css'

const reader = mountReader(article, { markdown, theme: 'editorial' })
reader.setMarkdown(nextMarkdown)
reader.destroy()
```

```js
import { mountEditor } from '@mark2/editor'
import '@mark2/editor/style.css'

const editor = mountEditor(container, {
  markdown,
  theme: 'classic',
  locale: 'zh-CN',
  host: { pickImage, resolveImage, openLink, writeClipboard },
  onChange: ({ revision }) => markDirty(revision)
})
const source = editor.getMarkdown()
editor.destroy()
```

`onChange` 只通知真实内容变更。选区、悬停、输入法占位、异步图片地址替换均不触发保存。宿主按需取源码，避免每次按键序列化全文。文稿切换要通过版本标识使旧的异步回调失效。卸载时回收监听器、浮层、观察器和临时图片地址。

## 原定迁移顺序与验收标准

### 第一步　固定输入输出

- 用 `tests/markdownRoundTripCorpus.test.js`、`tests/sourcePreservingMarkdownSerializer.test.js`、`tests/objectEditing.test.js` 建立共同样本。补齐相对图片地址、超长代码、中文输入法、表格对齐与公式错误。
- 记录 Classic 和 Editorial 的同文稿截图、首次渲染时间和只读产物大小。后续按相同设备、同一语料比较。
- 创建独立的最小宿主页，先用本地工作区依赖验证，不发布到公共仓库。

### 第二步　抽出只读渲染器

- 从 `src/modules/markdownPipeline.js` 分离分词、归一化和节点映射。当前 `src/utils/markdownPlugins.js` 还包含另一套 MarkdownIt 初始化与桌面图片代理，先用样本对齐规则，再归并。通用分词器不能直接引入 Tauri 或 TipTap 的编辑视图。
- 保留一个共享的语法定义。只读入口直接渲染，编辑器通过 `@mark2/renderer/model` 复用节点映射。隔离 Mermaid、翻译等可选模块，缺少扩展时保留源文本。
- 将 `styles/editor.css`、`styles/themes/` 中的正文样式抽到带根选择器的 CSS。字体、色彩、行距和内容宽度允许局部继承，禁止影响宿主的全局按钮、表格和代码样式。
- 默认禁用任意脚本、事件属性和危险链接。网络图片、远程资源代理、本地文件读取交由宿主决定。图片用原始路径写回，显式百分比宽度由相邻的 `<!--mark2-width:75%-->` 表示，单图图注使用 Markdown 的 title，保留独立 alt。

### 第三步　抽出编辑器

- 以 `src/components/markdown-editor/editorExtensions.js` 为入口拆分默认扩展和应用扩展。把 `blockEditing.js`、`documentEditing.js`、`objectEditing.js` 及源文保真逻辑移入编辑器。统一 TipTap 和 ProseMirror 版本，检查打包后只有一份节点与选区类型。
- `DocumentActions.js` 继续管理应用级命令。提取可挂到任意容器的对象菜单，将 `objectMenu.js`、`CodeBlockView.js`、`ImageControls.js` 的翻译、复制、图片选择和预览能力改成注入。触控板轻点统一经过 `addClickHandler`，宿主内部多个实例按焦点路由。
- 保留 `MarkdownEditor.js` 作为桌面适配层，接回 `ContentLoader`、`SaveManager`、文件冲突检测、AI 及应用快捷键。撤销只有一个处理方。宿主未提供文件选择器时仍能输入图片地址，未提供 AI 时隐藏对应入口。

### 第四步　独立消费验证

用 npm workspaces 管理两个包，提供 ESM、类型声明、样式子入口与 README。先分别执行 `npm pack`，在仓库外安装两个本地压缩包。以安装后的产物跑以下检查。

| 验收项 | 通过条件 |
| --- | --- |
| 最小只读项目 | 不安装编辑器也能显示示例文稿，产物中没有 TipTap 编辑视图、桌面桥、AI 或工作区代码 |
| 最小编辑项目 | 同页两个编辑器可独立输入、撤销、切换主题和销毁，快捷键不串到其他实例 |
| 源文兼容 | 未改的段落保留源码，编辑后重新打开时表格对齐、图片信息、公式和代码语言一致 |
| Mark2 桌面版 | 两套皮肤使用同一份包，通过完整回归、实际轻点、中文输入法、保存与切换文稿测试 |
| 回滚 | 先保留旧入口作为适配层，每一步独立提交，按入口切换，无需转换用户文件 |

首个可验收里程碑是仓库外的只读页面能直接打开一份 Markdown。第二个里程碑才是可编辑、可写回、可卸载的独立组件。
