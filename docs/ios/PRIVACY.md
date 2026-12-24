# PaperMirror for iPhone — 隐私政策 / Privacy Policy

生效日期 / Effective: 待定（TestFlight 前由所有者填写）

## 中文

**PaperMirror 不收集任何数据。** 开发者没有服务器，不接收你的论文、译文、设置或使用情况。

- **论文**：你从“文件”App 或分享菜单导入的 PDF，只复制到本 App 在你设备上的存储里。删除 App 即删除这些文件。
- **翻译**：你点“翻译”或打开“边读边译”时，当前页（以及接下来几页）的文字会直接从你的设备发给**你自己选择并配置的翻译服务**（如 OpenAI、Anthropic、Google Gemini、DeepSeek、DeepL，或你在局域网里运行的 Ollama），使用**你自己的密钥**。这些文字如何处理，由该服务的隐私政策决定。开发者看不到这些请求。
- **文献信息**：只有当你点“查询文献信息”，或打开“自动查询文库里的论文”时，App 才把论文的 DOI 发给公开的学术数据库 OpenAlex，取回期刊、年份和引用数。不发送论文内容。
- **密钥**：保存在 iOS 钥匙串里，只发给你配置的那个服务。
- **缓存**：译文缓存在你的设备上，下次打开同一篇论文时不再请求。
- **iCloud 同步**（默认关闭）：只有你在设置里打开后，PDF、阅读位置、论文信息和译文才会存进**你自己的 iCloud**，用来在你的设备之间同步，由 Apple 的 iCloud 条款与隐私政策管辖。开发者看不到这些内容。API 密钥不会同步。
- **没有统计、广告、崩溃上报或追踪。** App 不使用任何第三方统计或广告组件。
- **局域网**：只有当你把翻译服务地址设成局域网地址（如本机 Ollama）时，App 才会访问局域网，iOS 会先询问你。

联系：<https://github.com/wandonwe/PaperMirror-for-Zotero/issues>

## English

**PaperMirror collects no data.** The developer runs no server and receives none of your papers, translations, settings or usage.

- **Papers** you import from the Files app or the share sheet are copied into the app's storage on your device only. Deleting the app deletes them.
- **Translation**: when you tap Translate or turn on “Translate while reading”, the text of the current page (and the next few pages) is sent directly from your device to **the translation service you chose and set up** (such as OpenAI, Anthropic, Google Gemini, DeepSeek, DeepL, or an Ollama server on your local network), with **your own key**. That service’s privacy policy governs the text. The developer never sees these requests.
- **Paper details**: only when you tap “Look Up Details”, or turn on automatic lookup, the app sends the paper’s DOI to OpenAlex, an open scholarly database, for its journal, year and citations. The paper’s contents are never sent.
- **Keys** are kept in the iOS Keychain and sent only to the service you configured.
- **Cache**: translations are cached on your device, so reopening a paper sends nothing.
- **iCloud sync** (off by default): only when you turn it on in Settings are your PDFs, reading positions, paper details and translations stored in **your own iCloud** to keep your devices in step, under Apple’s iCloud terms and privacy policy. The developer cannot see them. API keys are never synced.
- **No analytics, ads, crash reporting or tracking**, and no third-party SDKs for them.
- **Local network**: the app reaches your local network only when you point it at a local server (such as Ollama); iOS asks you first.

Contact: <https://github.com/wandonwe/PaperMirror-for-Zotero/issues>
