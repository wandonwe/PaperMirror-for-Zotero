# TRACE 6.0 (iOS M4b): writes ios/PaperMirror/Localizable.xcstrings and
# InfoPlist.xcstrings from the table below (source zh-Hans; en and zh-Hant).
# Run: python3 scripts/ios/strings.py   (tests/unit/iosStrings60.test.ts checks the result)
import json, os
ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'ios', 'PaperMirror')
T = [
 # key as Swift builds it at run time (interpolations become %@ / %lld, in order;
 # translations may reorder with %1$@), English, Traditional Chinese
 ("还没有论文", "No papers yet", "還沒有論文"),
 ("点右上角 + 从“文件”导入 PDF，或在别的 App 里用“分享 → 霜叶”打开。", "Tap + to import a PDF from Files, or open one from another app with Share → DuoLeaf.", "點右上角 + 從「檔案」匯入 PDF，或在別的 App 裡用「分享 → 霜葉」打開。"),
 ("设置", "Settings", "設定"),
 ("导入 PDF", "Import PDF", "匯入 PDF"),
 ("无法导入", "Couldn’t Import", "無法匯入"),
 ("好", "OK", "好"),
 ("翻译本页", "Translate Page", "翻譯本頁"),
 ("第 %@ 页没译：请先在设置里填写 API 密钥", "Page %@ not translated: add an API key in Settings first", "第 %@ 頁沒譯：請先在設定裡填寫 API 金鑰"),
 ("第 %@ 页没译：这个地址不能用明文 HTTP", "Page %@ not translated: this address can’t use plain HTTP", "第 %@ 頁沒譯：這個位址不能用明文 HTTP"),
 ("第 %@ 页：服务商限流，稍后再试", "Page %@: the service is rate limiting, try again later", "第 %@ 頁：服務商限流，稍後再試"),
 ("第 %@ 页没译：API 密钥无效", "Page %@ not translated: the API key is invalid", "第 %@ 頁沒譯：API 金鑰無效"),
 ("第 %@ 页没译：服务商不认这个模型", "Page %@ not translated: the service doesn’t know this model", "第 %@ 頁沒譯：服務商不認這個模型"),
 ("第 %@ 页没译：服务商额度用完了", "Page %@ not translated: the service quota is used up", "第 %@ 頁沒譯：服務商額度用完了"),
 ("第 %@ 页没译：连不上服务商", "Page %@ not translated: can’t reach the service", "第 %@ 頁沒譯：連不上服務商"),
 ("第 %@ 页没有文字层（可能是扫描件）", "Page %@ has no text layer (it may be a scan)", "第 %@ 頁沒有文字層（可能是掃描件）"),
 ("第 %@ 页没译（%@）", "Page %1$@ not translated (%2$@)", "第 %1$@ 頁沒譯（%2$@）"),
 ("第 %@ 页已译 · %lld 处保留原文", "Page %1$@ translated · %2$lld kept in the original", "第 %1$@ 頁已譯 · %2$lld 處保留原文"),
 ("第 %@ 页已译", "Page %@ translated", "第 %@ 頁已譯"),
 ("第 %@ 页排版中…", "Laying out page %@…", "第 %@ 頁排版中…"),
 ("第 %@ 页没译", "Page %@ not translated", "第 %@ 頁沒譯"),
 ("正在翻译第 %@ 页…", "Translating page %@…", "正在翻譯第 %@ 頁…"),
 ("通义千问 Qwen", "Qwen", "通義千問 Qwen"),
 ("智谱 GLM", "Zhipu GLM", "智譜 GLM"),
 ("OpenAI 兼容接口", "OpenAI-compatible", "OpenAI 相容介面"),
 ("Ollama（局域网）", "Ollama (local network)", "Ollama（區域網路）"),
 ("翻译服务", "Translation Service", "翻譯服務"),
 ("服务商", "Service", "服務商"),
 ("Base URL（留空用默认）", "Base URL (empty for the default)", "Base URL（留空用預設）"),
 ("默认", "Default", "預設"),
 ("模型（留空用默认）", "Model (empty for the default)", "模型（留空用預設）"),
 ("已保存（输入新的以替换）", "Saved (type a new one to replace it)", "已儲存（輸入新的以取代）"),
 ("API 密钥", "API Key", "API 金鑰"),
 ("删除已保存的密钥", "Delete Saved Key", "刪除已儲存的金鑰"),
 ("密钥只存在本机钥匙串里，只发给你选的服务商。", "The key is kept only in this device’s Keychain and sent only to the service you chose.", "金鑰只存在本機鑰匙圈裡，只傳給你選的服務商。"),
 ("边读边译", "Translate While Reading", "邊讀邊譯"),
 ("在一篇论文里点过一次“翻译本页”后，翻到哪页译哪页。译过的页存在本机，不会重复收费。", "After you tap Translate Page once in a paper, each page you turn to is translated. Translated pages are kept on this device, so you aren’t charged twice.", "在一篇論文裡點過一次「翻譯本頁」後，翻到哪頁譯哪頁。譯過的頁存在本機，不會重複收費。"),
 ("译文语言", "Translate Into", "譯文語言"),
 ("目标语言", "Language", "目標語言"),
 ("取消", "Cancel", "取消"),
 ("保存", "Save", "儲存"),
 ("密钥没能存进钥匙串：%@", "Couldn’t save the key in the Keychain: %@", "金鑰沒能存進鑰匙圈：%@"),
 ("此段放不下，页面上保留原文：%@", "This paragraph didn’t fit; the page keeps the original: %@", "此段放不下，頁面上保留原文：%@"),
 ("此段放不下，页面上保留原文", "This paragraph didn’t fit; the page keeps the original", "此段放不下，頁面上保留原文"),
 ("此段没有译文：服务没有返回结果。点“翻译本页”可以再试。", "No translation: the service returned nothing for this paragraph. Tap Translate Page to try again.", "此段沒有譯文：服務沒有回傳結果。點「翻譯本頁」可以再試。"),
 ("此段还没有翻译。", "This paragraph isn’t translated yet.", "此段還沒有翻譯。"),
 ("译文", "Translation", "譯文"),
 ("拷贝译文", "Copy Translation", "拷貝譯文"),
 ("原文", "Original", "原文"),
 ("拷贝原文", "Copy Original", "拷貝原文"),
 ("第 %lld 页", "Page %lld", "第 %lld 頁"),
 ("完成", "Done", "完成"),
 # M4d: the library cards, the reader's toolbar, the settings page
 ("分享", "Share", "分享"),
 ("删除", "Delete", "刪除"),
 ("搜索论文", "Search papers", "搜尋論文"),
 ("文库", "Library", "文庫"),
 ("从文库删除这篇论文？", "Remove this paper from the library?", "從文庫刪除這篇論文？"),
 ("只删除 App 里的这份副本和它的阅读记录；“文件”里的原件不受影响。", "Only the app’s copy and its reading record are removed; the original in Files is not touched.", "只刪除 App 裡的這份副本和它的閱讀記錄；「檔案」裡的原件不受影響。"),
 ("%lld 页", "%lld pages", "%lld 頁"),
 ("未读", "Not read yet", "未讀"),
 ("还没有翻译", "Not translated yet", "還沒有翻譯"),
 ("已译 %lld / %lld 页", "%1$lld of %2$lld pages translated", "已譯 %1$lld / %2$lld 頁"),
 ("已译 %lld 页", "%lld pages translated", "已譯 %lld 頁"),
 ("对照原文，精读论文", "Read papers closely, against the original", "對照原文，精讀論文"),
 ("译文排在原文的位置上，图表、公式和版式不变；点一段就能核对原文。", "Translations sit where the original was, with figures, formulas and layout unchanged; tap a paragraph to check it against the original.", "譯文排在原文的位置上，圖表、公式和版式不變；點一段就能核對原文。"),
 ("也可以在别的 App 里用“分享 → 霜叶”打开 PDF。", "You can also open a PDF from another app with Share → DuoLeaf.", "也可以在別的 App 裡用「分享 → 霜葉」打開 PDF。"),
 ("显示译文", "Show Translation", "顯示譯文"),
 ("显示原文", "Show Original", "顯示原文"),
 ("第 %lld 页，共 %lld 页", "Page %1$lld of %2$lld", "第 %1$lld 頁，共 %2$lld 頁"),
 ("地址", "Address", "位址"),
 ("模型", "Model", "模型"),
 ("阅读", "Reading", "閱讀"),
 ("版本", "Version", "版本"),
 ("不收集任何数据：论文和译文只在这台设备上。", "No data collected: papers and translations stay on this device.", "不收集任何資料：論文和譯文只在這台裝置上。"),
 ("关于", "About", "關於"),
 ("%@ · 不需要密钥", "%@ · no key needed", "%@ · 不需要金鑰"),
 ("%@ · 密钥已保存", "%@ · key saved", "%@ · 金鑰已儲存"),
 ("%@ · 还没有密钥", "%@ · no key yet", "%@ · 還沒有金鑰"),
 # M5a
 ("关闭", "Close", "關閉"),
 # M5b: the card, the status capsule, the reader menu, the settings
 ("深度解析", "Explain", "深度解析"),
 ("重译此段", "Translate Again", "重譯此段"),
 ("拷贝对照", "Copy Both", "拷貝對照"),
 ("拷贝", "Copy", "拷貝"),
 ("正在解析…", "Explaining…", "正在解析…"),
 ("没能解析（%@）", "Couldn’t explain (%@)", "沒能解析（%@）"),
 ("读至第 %lld / %lld 页", "Read to page %1$lld of %2$lld", "讀至第 %1$lld / %2$lld 頁"),
 ("去设置", "Settings", "去設定"),
 ("重试", "Retry", "重試"),
 ("导出译文 PDF", "Export Translated PDF", "匯出譯文 PDF"),
 ("更多", "More", "更多"),
 ("没能导出译文 PDF（%@）", "Couldn’t export the translated PDF (%@)", "沒能匯出譯文 PDF（%@）"),
 ("测试连接", "Test Connection", "測試連線"),
 ("翻译参考文献", "Translate References", "翻譯參考文獻"),
 # M5d: the whole paper and its Live Activity
 ("翻译全文", "Translate Whole Paper", "翻譯全文"),
 ("停止翻译全文", "Stop Translating", "停止翻譯全文"),
 ("已译 %lld/%lld 页", "%1$lld of %2$lld pages translated", "已譯 %1$lld/%2$lld 頁"),
 ("已暂停：回到 App 继续 · 已译 %lld/%lld 页", "Paused: open the app to go on · %1$lld of %2$lld pages", "已暫停：回到 App 繼續 · 已譯 %1$lld/%2$lld 頁"),
 ("已译 %lld/%lld 页 · %lld 页没译成", "%1$lld of %2$lld pages · %3$lld not translated", "已譯 %1$lld/%2$lld 頁 · %3$lld 頁沒譯成"),
 ("打开第 %lld 页", "Open Page %lld", "打開第 %lld 頁"),
 ("打开论文", "Open Paper", "打開論文"),
 # M5e
 ("排序方式", "Sort By", "排序方式"),
 ("最近阅读", "Recently Read", "最近閱讀"),
 ("标题", "Title", "標題"),
 # Books-A: the shelf
 ("继续阅读", "Continue Reading", "繼續閱讀"),
 ("全部论文", "All Papers", "全部論文"),
 ("网格", "Grid", "網格"),
 ("列表", "List", "列表"),
 ("显示方式", "View As", "顯示方式"),
 ("已译完", "Translated", "已譯完"),
 ("继续精读", "Keep Reading", "繼續精讀"),
 # Brand: DuoLeaf (霜叶 / 霜葉)
 ("霜叶", "DuoLeaf", "霜葉"),
 # M5f: the page's Live Activity
 ("第 %lld 页", "Page %lld", "第 %lld 頁"),
 ("第 %lld 页已译", "Page %lld translated", "第 %lld 頁已譯"),
 ("第 %lld 页已译 · %lld 处保留原文", "Page %1$lld translated · %2$lld kept in the original", "第 %1$lld 頁已譯 · %2$lld 處保留原文"),
 ("第 %lld 页没译成", "Page %lld not translated", "第 %lld 頁沒譯成"),
 ("正在翻译第 %lld 页…", "Translating page %lld…", "正在翻譯第 %lld 頁…"),
 ("已暂停：回到 App 继续翻译第 %lld 页", "Paused: return to the app to finish page %lld", "已暫停：回到 App 繼續翻譯第 %lld 頁"),
 # Books-B: the paper's look
 ("外观", "Appearance", "外觀"),
 ("原纸", "Original", "原紙"),
 ("棉纸", "Cotton", "棉紙"),
 ("暖黄", "Warm", "暖黃"),
 # Books-C: the contents, the pages, and back from a jump
 ("目录", "Contents", "目錄"),
 ("页面", "Pages", "頁面"),
 ("目录与页面", "Contents and Pages", "目錄與頁面"),
 ("正在读取目录…", "Reading the contents…", "正在讀取目錄…"),
 ("这篇论文没有可用的目录", "This paper has no contents to show", "這篇論文沒有可用的目錄"),
 ("查看页面", "Show Pages", "查看頁面"),
 ("回到第 %lld 页", "Back to Page %lld", "回到第 %lld 頁"),
 ("%@，第 %lld 页", "%1$@, page %2$lld", "%1$@，第 %2$lld 頁"),
 ("第 %lld 页，已译", "Page %lld, translated", "第 %lld 頁，已譯"),
]
INFO = [("CFBundleDisplayName", "霜叶", "DuoLeaf", "霜葉"),
        ("CFBundleName", "霜叶", "DuoLeaf", "霜葉"),
        ("NSLocalNetworkUsageDescription", "用于连接你在局域网里运行的本地翻译模型（如 Ollama）。", "Used to connect to a translation model you run on your local network (such as Ollama).", "用於連接你在區域網路裡執行的本地翻譯模型（如 Ollama）。")]
# Language names stay in their own language: not translated.
KEEP = ["简体中文", "繁體中文", "English", "%lld / %lld"]

def unit(v): return {"stringUnit": {"state": "translated", "value": v}}
strings = {}
for k, en, hant in T: strings[k] = {"localizations": {"en": unit(en), "zh-Hant": unit(hant)}}
for k in KEEP: strings[k] = {"shouldTranslate": False}
cat = {"sourceLanguage": "zh-Hans", "strings": dict(sorted(strings.items())), "version": "1.0"}
open(os.path.join(ROOT, 'Localizable.xcstrings'), 'w').write(json.dumps(cat, ensure_ascii=False, indent=2) + "\n")
info = {"sourceLanguage": "zh-Hans", "strings": {k: {"comment": "Info.plist", "localizations": {"en": unit(en), "zh-Hans": unit(hans), "zh-Hant": unit(hant)}} for k, hans, en, hant in INFO}, "version": "1.0"}
open(os.path.join(ROOT, 'InfoPlist.xcstrings'), 'w').write(json.dumps(info, ensure_ascii=False, indent=2) + "\n")
print(len(T), "strings;", len(INFO), "Info.plist")
