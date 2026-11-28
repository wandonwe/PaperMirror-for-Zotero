papermirror-prefpane-label = PaperMirror 文镜
papermirror-toolbar-toggle = 中英对照阅读
papermirror-explain = 解析
# 名称与行为统一 (2.3.1, 第四批 item3 · WF-8): 工具条按钮只解析**选中内容**,名称如实。
papermirror-explain-selection = 解析
papermirror-explain-tip = 解析 PDF 中选中的文字(先选中,再点这里)
papermirror-explain-title = 深度解析
papermirror-explain-no-selection = 请先在 PDF 中选中要解析的文字,或双击一个译文段落。
papermirror-explain-needs-llm = 解析功能需要 LLM 服务商(如 DeepSeek、Kimi、Claude);免费必应/谷歌引擎不支持解析。
papermirror-explain-copy = 复制解析
papermirror-explain-save = 保存解析
papermirror-pane-title = 镜像译文
papermirror-explain-subtitle = 基于你选中的句子
papermirror-status-translating-page = 正在翻译第 %n% 页…
papermirror-status-done-page = 第 %n% 页已翻译
papermirror-page-suffix = 页
papermirror-toast-copied = 译文已复制到剪贴板
papermirror-toast-saved = 已保存为当前条目的子笔记
papermirror-toast-retranslated = 本页译文已更新
papermirror-pane-direction = 翻译方向
papermirror-status-idle = 就绪
papermirror-status-translating = 正在翻译…
papermirror-status-done = 完成
papermirror-status-cached = 已从缓存加载
papermirror-status-error = 出错
papermirror-no-text-layer = 该 PDF 没有文本层,需要先进行 OCR。
papermirror-page = 第
papermirror-retranslate = 全文重译(丢弃已翻译内容)
papermirror-cancel = 取消
papermirror-save-note = 保存到笔记
papermirror-settings = 设置
papermirror-close = 关闭
papermirror-swap-sides = 交换左右
papermirror-pending = …
papermirror-privacy-notice = 翻译功能会将所选论文文本发送至您配置的第三方翻译服务。请确认您有权处理相关文献,并了解服务商的数据保留政策。
papermirror-privacy-accept = 我已了解,继续

papermirror-error-no-api-key = 尚未配置 API Key,请在 PaperMirror 设置中添加。
papermirror-error-invalid-api-key = API Key 被拒绝,请在设置中检查。
papermirror-error-invalid-model = 模型名称或接口地址有误。
papermirror-error-network = 网络错误,请检查网络连接。
papermirror-error-timeout = 请求超时。
papermirror-error-rate-limited = API 正在限流,将自动重试。
papermirror-error-quota-exceeded = API 配额或余额不足。
papermirror-error-bad-response = 服务返回了无效的响应。
papermirror-error-no-text-layer = 该 PDF 没有文本层(需要 OCR)。
papermirror-error-pdf-encrypted = 该 PDF 已加密。
papermirror-error-extraction-failed = 文本提取失败。
papermirror-error-reader-api-changed = Zotero 阅读器接口发生变化,该功能暂不可用。
papermirror-error-cache-corrupt = 缓存条目已损坏并被清除。
papermirror-error-cancelled = 翻译已取消。
papermirror-error-http-insecure = 已阻止不安全的 HTTP 接口,如需使用请在设置中显式开启。
papermirror-error-unknown = 发生未知错误。

papermirror-prefs-provider = 服务商
papermirror-prefs-baseurl = API Base URL
papermirror-prefs-apikey = API Key
papermirror-prefs-model = 模型名称
papermirror-prefs-test = 测试连接
papermirror-prefs-language = 语言与模型
papermirror-lang-auto = 自动
papermirror-prefs-custom-prompt = 自定义提示词(附加在翻译指令之后)
papermirror-prefs-syncscroll = 同步滚动
papermirror-prefs-glossary = 术语表
papermirror-prefs-glossary-hint = 每行一条规则:原文 → 译文。行尾加 " ?" 表示仅供参考;# 开头为注释。
papermirror-prefs-glossary-save = 保存
papermirror-prefs-glossary-import = 导入 JSON…
papermirror-prefs-glossary-export = 导出 JSON
papermirror-prefs-cache = 缓存与隐私
papermirror-prefs-cache-refresh = 刷新大小
papermirror-prefs-cache-clear = 清除全部翻译缓存
papermirror-prefs-cache-clear-confirm-title = 清除全部翻译缓存
papermirror-prefs-cache-clear-confirm = 将删除所有文献的全部译文缓存（{ $size }）。此操作不可撤销，之后打开的每一页都会重新请求翻译。确定继续？
papermirror-prefs-privacy-note = 默认 BYOK(自备密钥)。文本仅发送至上方配置的服务商;不收集任何遥测数据。API Key 保存在系统凭据管理器中,绝不写入缓存或日志。
papermirror-prefs-local-only-note = 开启后，任何请求只能发往本机（localhost），包括测试连接和诊断；云端服务商与免费必应 / 谷歌引擎会停止工作，已缓存的译文照常显示。适合配合本机部署的模型使用。
papermirror-prefs-advanced = 高级设置
papermirror-prefs-about = 关于
papermirror-prefs-about-byok = PaperMirror 不内置、不共享任何开发者 API Key;请配置您自己的密钥。

# 阅读模式三态切换器(工具栏)
papermirror-mode-original = 原文
papermirror-mode-overlay = 覆盖翻译
papermirror-mode-split = 左右对照

papermirror-compare = 翻译
papermirror-compare-tip = 就地覆盖译文,保留原版排版;再按一次回到原文
papermirror-mode-pick = 选择阅读模式
papermirror-peek-hover = 悬停看原文
papermirror-peek-hover-tip = 鼠标停在译文段落上时显示该段原文;按住 Option/Alt 可暂时隐藏全部译文
papermirror-dim-original = 原文淡化
papermirror-dim-original-tip = 译文半透明,原文始终隐约可见

# 完整 PDF 翻译 (BabelDOC 本地服务)
papermirror-view-article = 完整文章流
papermirror-view-page = 整页对照
papermirror-export-running = 正在生成译文PDF (%n%%)…
papermirror-export-done = 译文PDF已生成并添加为附件
papermirror-export-failed = 译文PDF生成失败

# 2.10.0: 工具栏文案(此前在源码里写死为简体中文)
papermirror-switch-language = 切换语言
papermirror-switch-provider = 切换翻译服务
papermirror-terms = 术语
papermirror-terms-tip = 预览本篇自动学得的术语,可保存到词汇表(可撤销)或仅复制 TSV
papermirror-more = 更多:保存到笔记、术语、导出、诊断
papermirror-configure-provider = 配置翻译服务 →
papermirror-configure-provider-tip = 打开设置选择翻译服务商 / 填写 API Key
