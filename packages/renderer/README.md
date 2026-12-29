# @mark2/renderer

Browser ESM. Import the stylesheet once with a bundler that resolves CSS imports and KaTeX fonts.

```js
import { mountReader, parse } from '@mark2/renderer'
import '@mark2/renderer/style.css'

const reader = mountReader(document.querySelector('article'), {
  theme: 'editorial', markdown: '# 标题',
  host: { resolveImage: src => approvedImages.get(src), openLink: href => showLink(href) }
})
reader.setMarkdown('## 第二篇')
reader.setTheme('classic')
reader.destroy()
```

Images have no network source until your resolver returns an approved URL or Blob.
Hosts own returned URLs. Blob URLs created by the reader are released on replacement
and destroy. Links go to the host. Raw HTML is displayed as text. Details, checkboxes,
math, code, tables and adjacent image width comments are recognized. Unregistered
fences remain code. The optional host methods in the example are application-defined.

`parse(source)` returns frontmatter, body and Markdown-it tokens. Tokens are source
data, never trusted HTML. Style a container with `--mark2-font`, `--mark2-leading`,
`--mark2-width`, `--mark2-ink` and `--mark2-accent`.
