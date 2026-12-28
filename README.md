<div align="center">

<img src="assets/icons/icon128.png" width="96" alt="PaperMirror">

# PaperMirror 文镜 · for Zotero

**中英对照阅读 · 版面级重排 · 就地覆盖翻译**
**Bilingual side‑by‑side reading, layout‑faithful, right inside Zotero**

[![Release](https://img.shields.io/github/v/release/wandonwe/PaperMirror-for-Zotero?label=release)](https://github.com/wandonwe/PaperMirror-for-Zotero/releases/latest)
[![CI](https://github.com/wandonwe/PaperMirror-for-Zotero/actions/workflows/ci.yml/badge.svg)](https://github.com/wandonwe/PaperMirror-for-Zotero/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](LICENSE)
[![Zotero 9 – 11](https://img.shields.io/badge/Zotero-9%20%E2%80%93%2011-CC2936.svg)](https://www.zotero.org/)

**[中文](#中文) · [English](#english)**

</div>

---

<a id="中文"></a>

## 中文

**PaperMirror(文镜)** —— 文字之镜,原文与译文两相映照。在 Zotero 自带的 PDF 阅读器里直接对照阅读外文文献:一边是**原版 PDF**(排版、图表、公式原封不动),另一边是**按版面重排的整页译文**,大小与原文一致、逐段对齐。图表、表格、公式、分栏、页眉页脚等都从原页原样保留,只有正文被替换并重新排版,不会被硬塞进原文的换行里。

**5.6.0**：跨栏、跨页和分段更准；侧放的表格可以翻译；正文里提到的「Figure 2」不再被当成图题；公式碎片少误译。长段落改按自然段翻译，旧论文重新打开时部分段落会重新翻译。

**5.3.0**：保留原文的段落有标记；服务慢或无响应时说明原因；状态胶囊支持读屏；排版不再卡住界面；关闭的论文和旧版本不再留在内存里。

**5.2.3**：译文面板标题栏按实际宽度收起，英文界面下不再溢出；菜单宽度贴合内容。

**5.2.2**：译文面板左上角显示应用图标，点它切换阅读模式；左右对照时不再显示重复的工具栏按钮。

**5.2.1**：工具栏按钮显示应用图标并跟随系统深浅色；整个界面跟随 Zotero 的语言，不再中英混杂；「···」菜单更简洁。

**5.2.0**：恢复路径（版面压缩、兜底重发）不再丢数字和否定；免费必应 / 谷歌不再把小数切成两半；仅本地模式按实际请求地址只连本机；「清除全部翻译缓存」先确认；压缩稿只用于原位显示，导出和复制拿完整译文；新图标，工具栏改用单色线条图标。升级后带跨页续句的段落和表格单元格会重新翻译一次（约 17% 的正文字符）。详见 [更新记录](CHANGELOG.md#520--2026-11-30) 和 [5.2.0 验证记录](docs/RELEASE-5.2.0-VALIDATION.md)。5.1.0 起：粗体小节标题单独成标题，表格单元格带行列标题翻译。

### 三种阅读模式

点击阅读器工具栏的**翻译图标**开关翻译;图标右边的**箭头 ▾**可选择模式。

| 模式 | 你会看到 |
| --- | --- |
| **原文** | 未改动的原版 PDF。 |
| **覆盖翻译** | 译文就地绘制在原页上——分页、图表、公式、版式完全不变,只有文字变成译文。鼠标悬停任一段落即可掀开看原文。 |
| **左右对照**(默认) | 左边原版 PDF,右边是同一页按版面重排的整页译文,大小相同,滚动同步。 |

### 安装

1. 到 [Releases](https://github.com/wandonwe/PaperMirror-for-Zotero/releases/latest) 下载最新的 `.xpi` 文件。
2. Zotero 里:**工具 → 插件 → ⚙ → 从文件安装插件…**,选择该 `.xpi`。
3. 打开 **设置 → PaperMirror**,选择翻译引擎;若引擎需要密钥,填入你自己的 API Key。

需要 **Zotero 9、10 或 11**,支持 macOS / Windows / Linux。

安装后插件会**自动更新**:Zotero 会检查本仓库的最新 Release 并自动升级(**插件 → ⚙ → 检查更新**可立即检查)。0.5.2 及以后的版本都走这条自动更新通道,无需再手动下载 `.xpi`。

### 使用介绍

1. **打开一篇 PDF**。在库中双击任意 PDF 附件,进入 Zotero 阅读器。
2. **点翻译图标**(阅读器顶部工具栏)。首次会弹出一次隐私提示,确认后开始翻译;默认进入**左右对照**模式,右侧出现译文面板。
3. **等待逐页翻译**。当前页优先翻译,并预取前后相邻页;每页翻译完成前显示原文,完成后自动替换为译文。
4. **切换模式**:点翻译图标旁的 **▾** → 选 原文 / 覆盖翻译 / 左右对照;菜单里还有**悬停看原文**、**原文淡化**两个开关(覆盖模式下用)。
5. **译文面板顶部工具条**(左右对照模式)自左向右依次为:语言对 · 翻译服务 · 刷新(重新翻译本页) · 同步滚动开关 · **✦ 解析** · 保存到笔记 · 左右布局切换 · 设置 · 关闭。语言和翻译服务可在这里直接切换,无需进设置。
6. **深度解析**:选中 PDF 原文，选区稳定后自动解析；可在 **设置 → PaperMirror** 中关闭“选中原文后自动解析”，之后仍可点击 **✦ 解析**。在覆盖模式下**双击原文**，或**双击译文段落**，会解析所在整段原文；解析保留当前阅读模式。点击卡片外部、按 **Esc** 或点击 **×** 关闭，卡片内部仍可复制或保存。解析需要已配置的大模型服务，可能产生 API 费用；免费必应/谷歌引擎不支持。
7. **保存到笔记**:点**保存到笔记**,把当前页(或所选段落)的原文+译文存为该条目的子笔记。
8. **重新翻译**:某页翻译不理想时点**刷新**,跳过页面缓存并复用合格的段落译文。升级后若仍有版面问题，可先刷新该页；旧译文有统计数值错误时，对受影响段落右键选择“重译此段”，无需清空全库缓存。

### 翻译引擎(自备密钥 BYOK)

插件不内置、不共享任何开发者密钥;你的密钥只会发给你所配置的那一家服务。

- **免密钥**:微软(必应)免费、谷歌翻译免费、Ollama(本地)。
- **大模型**:OpenAI 及所有 OpenAI 兼容端点(DeepSeek、Kimi、通义千问、智谱 GLM、OpenRouter、SiliconFlow、Groq…)、Anthropic Claude、Google Gemini。
- **专业机翻**:DeepL。
- **自定义**:任意 HTTPS 端点。

想更快?**设置 → 性能与并行**里可以调并发数,并勾选多个已配置密钥的服务商**并行分担**页面(文本会发给每一个勾选的服务)。

密钥保存在操作系统的凭据管理器(Mozilla Login Manager)里,绝不明文写入项目文件、日志或导出。

### 术语表

**设置 → 术语表**里每行一条 `原文 → 译文` 规则,让专有名词全篇统一;行尾加 ` ?` 表示仅供参考。支持 JSON 导入/导出。

### 隐私

- 论文文本只通过 HTTPS 发送给你配置的引擎;无遥测,你的文献库、账户、数据库信息都不会离开本机。
- 自定义端点默认必须 HTTPS;可选的本地整篇 PDF 服务仅允许回环地址(loopback),因为那类请求会携带密钥。
- 译文按"文件哈希 + 设置"缓存在本地,可在设置里一键清除。
- 启用“仅本地模式”时，页面翻译及自动、手动解析均只允许本机回环端点。

完整声明见 [docs/PRIVACY.md](docs/PRIVACY.md)。

### 常见问题

- **一直转圈/没出译文?** 该 PDF 可能没有文本层(是扫描件),需要先 OCR;或所选引擎需要密钥而尚未配置。
- **提示需要 LLM?** 解析功能需要大模型服务商,免费必应/谷歌引擎只做翻译、不做讲解。
- **部分段落仍是原文?** 先刷新该页。提取或校验失败、空间不足时会保留原文，状态提示会说明原因。
- **检查更新说已是最新但其实有新版?** 到 **插件 → ⚙ → 检查更新** 手动触发一次。

---

<a id="english"></a>

## English

Read foreign‑language papers side by side inside Zotero's own PDF reader: the
**original PDF** on one side (layout, figures and formulas untouched) and a
**layout‑faithful, full‑page translation** on the other — same size, paragraph
for paragraph. Figures, tables, equations, columns and running heads are kept
from the rendered page exactly; only body text is replaced and re‑flowed, never
crammed back into the original line breaks.

**5.6.0**: columns, page breaks and paragraphs are joined and split more accurately; tables printed sideways are translated; an in‑text “Figure 2” is no longer taken for a caption; fewer formula fragments are translated. Long passages are now translated paragraph by paragraph, so some paragraphs of papers you already translated are requested again.

**5.3.0**: paragraphs kept in the original are marked; a slow or unresponsive service is named; the status capsule speaks to screen readers; placement no longer freezes the interface; closed papers and old versions are released from memory.

**5.2.3**: the pane bar collapses by measured width, so English labels no longer push it off the edge; menus fit their content.

**5.2.2**: the pane shows the app icon, which opens the reading-mode menu; side by side no longer shows a duplicate toolbar button.

**5.2.1**: the toolbar button shows the app icon and follows light and dark mode; the whole interface follows Zotero's language with no mixing; a shorter "···" menu.

**5.2.0**: recovery paths (layout compression, unmasked retry) no longer drop numbers or negations; the free Bing / Google engines no longer split decimals; local-only mode checks the actual request URL; clearing all caches asks first; compressed text is for the in-place view only, so export and copy get the full translation; a new icon, and a monochrome toolbar glyph that follows light and dark mode. After upgrading, paragraphs that continue across pages and table cells are re-translated once (about 17% of body text). See the [changelog](CHANGELOG.md#520--2026-11-30) and the [5.2.0 validation record](docs/RELEASE-5.2.0-VALIDATION.md). Since 5.1.0: bold section headings become headings, and table cells are translated with their row and column headers.

### Three reading modes

Click the **translate icon** in the reader toolbar to toggle translation; the
**caret ▾** beside it picks the mode.

| Mode | What you see |
| --- | --- |
| **Original** | The untouched PDF. |
| **Overlay** | The translation painted onto the page itself — same pagination, figures, formulas and layout, only the words change. Hover a paragraph to reveal the source underneath. |
| **Side by side** *(default)* | The original PDF on the left; on the right, the same page rebuilt with the text re‑flowed in your language, at the same size, scroll‑synced. |

### Install

1. Download the latest `.xpi` from [Releases](https://github.com/wandonwe/PaperMirror-for-Zotero/releases/latest).
2. In Zotero: **Tools → Add‑ons → ⚙ → Install Add‑on From File…** and pick the `.xpi`.
3. Open **Settings → PaperMirror**, choose a translation engine, and paste your
   own API key if that engine needs one.

Requires **Zotero 9, 10 or 11**. macOS, Windows and Linux.

Once installed, PaperMirror **updates itself**: Zotero checks this repository's
latest release and upgrades automatically (**Add‑ons → ⚙ → Check for Updates**
forces a check now). Every release from 0.5.2 on is served this way — no need to
download the `.xpi` again.

### How to use

1. **Open a PDF** — double‑click any PDF attachment to open Zotero's reader.
2. **Click the translate icon** in the reader toolbar. A one‑time privacy notice
   appears first; after you accept, translation starts in **Side by side** mode
   and the translation pane opens on the right.
3. **Pages translate lazily** — the current page first, with neighbours
   prefetched. Each page shows the original until its translation is ready, then
   swaps to the translation.
4. **Switch modes** with the **▾** next to the icon: Original / Overlay / Side by
   side. The menu also has **Peek original on hover** and **Dim original**
   toggles for overlay mode.
5. **The pane's top bar** (side‑by‑side mode), left to right: language pair ·
   engine · refresh (re‑translate this page) · sync‑scroll toggle · **✦ Explain**
   · Save to note · layout swap · Settings · Close. Language and engine can be
   switched right here, no trip to Settings.
6. **Deep explanation** — select source text in the PDF; explanation starts
   when the selection settles. Turn off **Automatically explain source selections**
   in **Settings → PaperMirror** to use **✦ Explain** manually instead.
   **Double-click** a source paragraph in Overlay mode or a translated paragraph
   to explain the full source paragraph while keeping the current reading mode.
   Click outside the card, press **Esc**, or click **×** to close it; copying and
   saving inside the card remain available. Explanation requires a configured
   LLM provider and may incur API charges; free Bing/Google engines cannot explain.
7. **Save to note** — store the current page's (or the selected paragraph's)
   original + translation as a child note of the item.
8. **Re‑translate** — if a page came out poorly, click **refresh** to redo it,
   bypassing the page cache while reusing valid saved segments. After upgrading,
   refresh pages with layout issues. For statistical errors in an old translation,
   right-click the affected paragraph to retranslate that segment; clearing the
   entire library cache is unnecessary.

### Translation engines (bring your own key)

No developer keys are bundled or shared; your key only ever goes to the provider
you configured.

- **No key needed:** Microsoft (Bing) free, Google Translate free, Ollama (local).
- **LLM providers:** OpenAI and any OpenAI‑compatible endpoint (DeepSeek, Kimi,
  Qwen, GLM, OpenRouter, SiliconFlow, Groq…), Anthropic Claude, Google Gemini.
- **Dedicated MT:** DeepL.
- **Custom:** any HTTPS endpoint.

Want it faster? **Settings → Performance & parallelism** lets you raise the
concurrency and tick several key‑configured providers to **share pages in
parallel** (text is sent to every ticked service).

Keys live in the OS credential store (Mozilla Login Manager) — never in plain
text, logs, or exports.

### Glossary

**Settings → Glossary**: one `source → target` rule per line to keep terminology
consistent across the whole paper; append ` ?` for reference‑only rules. JSON
import/export supported.

### Privacy

- Paper text goes only to the engine you configured, over HTTPS. No telemetry;
  nothing about your library, account or database leaves the machine.
- Custom endpoints must be HTTPS unless you explicitly allow otherwise; the
  optional local full‑PDF service is restricted to loopback because those
  requests carry your key.
- Translations are cached locally, keyed by file hash + settings, and can be
  cleared from the settings pane.
- With **Local-only mode** enabled, page translation and automatic or manual
  explanation may use only a loopback endpoint on this computer.

Full statement: [docs/PRIVACY.md](docs/PRIVACY.md).

### FAQ

- **Spinner never resolves / no translation?** The PDF may have no text layer (a
  scan) and needs OCR; or the chosen engine needs a key you haven't set.
- **"Requires an LLM"?** Explanation needs an LLM provider; the free Bing/Google
  engines translate but don't explain.
- **Some paragraphs remain in the source language?** Refresh that page first.
  Extraction or validation failures and limited space can retain the original;
  the page status reports the reason.
- **"No updates found" but there is one?** Trigger **Add‑ons → ⚙ → Check for
  Updates** manually.

---

## Development

```bash
npm install          # install dependencies
npm test             # unit + integration tests (node:test)
npm run build        # compile TypeScript → build/addon
npm run package      # build and zip → dist/*.xpi
npm run dev-install  # build and drop into a local Zotero profile
```

TypeScript in `strict` mode, bundled with esbuild. No test may be deleted to
make a build pass.

### Releasing (VS Code only, no tags, no terminal)

1. Bump the version in `manifest.json` **and** `package.json` (keep them equal).
2. Add a `CHANGELOG.md` entry.
3. Commit and **Sync** (push to `main`).

That push triggers the Release workflow, which builds, creates the `v<version>`
tag, and publishes the `.xpi` plus `updates.json` as release assets. The plugin's
`update_url` is the latest‑release alias, so every installed copy — anyone's,
anywhere — auto‑updates from that release. Pushes that don't change the version
are ignored; an already‑released version is skipped.

### Layout

```
src/
├── platform/     What the engine asks of Zotero: settings, files, secrets, HTTP
├── reader/       Reader integration: toolbar, split view, overlay, extraction
├── ui/           Translation pane, brand icons
├── preferences/  Settings page
└── translation/  The free Bing and Google engines
vendor/           The pinned release of the TRACE PDF engine
docs/             Architecture, specification, privacy
```

Page structure, translation and typesetting are in [TRACE PDF](https://github.com/wandonwe/trace-pdf), an
independent engine under Apache-2.0. `npm run engine -- <version>` takes another version of it.

Everything that touches Zotero's undocumented reader internals is confined to
[`src/reader/zoteroReaderAdapter.ts`](src/reader/zoteroReaderAdapter.ts), so a
Zotero upgrade has exactly one file to check. See
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Diagnostics

In **Tools → Developer → Run JavaScript**:

```js
return await Zotero.PaperMirror.diagnose();          // environment + engine self-test
return Zotero.PaperMirror.lastErrors();              // recent warnings and errors
return await Zotero.PaperMirror.diagnoseExtraction();// why a page found no text
```

## Contributing

Issues and pull requests welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Bug
reports are most useful with the output of `Zotero.PaperMirror.lastErrors()` and,
for layout problems, a screenshot.

## License

[AGPL-3.0-or-later](LICENSE).

The engine, [TRACE PDF](https://github.com/wandonwe/trace-pdf), is under Apache-2.0. The per-character formula
detection comes from [PDFMathTranslate](https://github.com/Byaidu/PDFMathTranslate) and
[BabelDOC](https://github.com/funstory-ai/BabelDOC) (AGPL-3.0). [RetainPDF](https://github.com/wxyhgk/retain-pdf) (MIT) by
wxyhgk and contributors inspired the repair chain and the scheduling; versions up to 5.7.1 also carry code
ported from it. 诚挚致谢原项目与作者;完整声明见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

The bundled CJK font is a subset of
[Noto Sans SC](https://fonts.google.com/noto/specimen/Noto+Sans+SC)
(SIL Open Font License 1.1). The free Bing and Google engine adapters are ported
from [old-immersive-translate](https://github.com/immersive-translate/old-immersive-translate) (MPL-2.0).
Provider brand marks are from [lobe-icons](https://github.com/lobehub/lobe-icons)
(MIT); each mark is a trademark of its respective owner, used only to identify
the service.
