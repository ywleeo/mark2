# @mark2/editor

Use with a browser bundler. Install the matching @mark2/renderer tarball alongside this package.

```js
import { mountEditor } from '@mark2/editor'
import '@mark2/editor/style.css'

const editor = mountEditor(document.querySelector('main'), {
  markdown: '# 草稿', locale: 'zh-CN', theme: 'editorial',
  onChange({revision}) { console.log(revision) }
})
editor.focus()
const source = editor.getMarkdown()
editor.setMarkdown(source)
editor.destroy()
```

Right-click in a paragraph to insert a block or on an object to edit it. Use
`undo()`, `redo()` and `setTheme('classic')` on the instance. Replacing a document
resets undo history and cancels pending image work. The revision increases only on
content changes, including undo. Persist Markdown in the host. Destroy before
unmounting. Styles include the reader CSS.

Optional host methods are defined in index.d.ts. Supply `resolveImage` to allow
image loading and `openLink` for navigation. An omitted `pickImage` falls back to
entering a path. An omitted `writeClipboard` uses the browser clipboard. Pass
`onError` to handle host errors. Raw HTML is text and paste uses plain text.
File access, desktop shortcuts, workspace, AI and custom desktop extensions stay
in the application. Root imports are the public API. Deep entries support Mark2's
desktop adapters and can change during extraction.
