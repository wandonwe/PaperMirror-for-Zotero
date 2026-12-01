# PaperMirror 5.3.0 发布验证记录

日期：2026-12-01。合入 main：PR #45（`dc6b7d2`）、#46（`0d07f17`）、#47（`9633e0c`）、#48（`96bc1f4`）。基线 `v5.2.3`。

## 范围

| PR | 内容 |
| --- | --- |
| #45 | 保留原文段落的持续标记（实线：放不下；虚线：未返回译文）；服务 30 秒无响应时状态胶囊点名并给出下一步，超时 / 连不上改为本地化提示；状态胶囊的读屏播报（polite / assertive 两个 live region，圆环按钮命名） |
| #46 | 工程整理（不改行为）：类型外移消除 10 个循环引用；引擎特性表；`readerSession` 拆出 `cacheIdentity` 与 `requestExit` |
| #47 | 排版不卡界面：扩边 / 缩字按段切片（约 40 ms 让出）；压缩未带回新文字的段落不重量；调试探针每段每张画布只读一次像素；`.pm-repage` 加 `contain: size layout style` |
| #48 | 内存：`ReaderSession` / `TranslationPane` / `PdfOverlay` 的销毁在阅读器文档已失效时也能走完；工具栏控制器的循环对单个失败兜底；`bootstrap.js` 以 `ignoreCache` 加载插件包，关停时丢掉沙盒里的旧入口 |

第 2 项（可见的「重新翻译本段」按钮）按决定不做，UI 不变。

## 自动化

- `npm test` 2209/2209；`dprint check` 通过。
- CI 五项全部通过（#48 头 `7d584c1`）。强制 macOS Firefox 门槛：placed 421 / ink-blocked 36，与 5.2.3 相同；25 项检查只有允许清单里的 2 项失败。新检查 `checkKeptMarks`、`checkProbeReads`、`checkPageContainment` 通过。
- 回归测试都在修复前的代码上失败：`serviceStall53`、`capsuleSpeech53`、`timeSlice54`、`strictRetrySession52` 新增用例、`checkProbeReads`（旧代码 37 段读 570 次像素）、`checkPageContainment`、`sessionTeardown53`（旧代码抛 "can't access dead object"、轮询计时器不停、插件包走缓存）。

## Zotero 实机

Zotero 10 / macOS arm64，真实论文，仅本地模式（只读缓存）。

### 卡顿（#47）

同 6 篇 20 页，两版交替各两轮，调用次数完全相同：

| | 5.2.3.6（改动前） | 5.2.3.7（改动后） |
| --- | --- | --- |
| > 250 ms 卡顿 | 2 | 0 |
| > 100 ms 卡顿 | 23 | 9 |
| 最长 / 每页最长的中位数 | 338 / 122 ms | 173 / 66 ms |
| 定位单次最长 | 596 ms | 131 ms |
| 缩字单次最长 | 834 ms | 170 ms |
| 探针单次最长 | 266 ms | 20 ms |

排版结果不变：3084 p1 排完后 5.2.3.6、5.2.3.7、5.2.3 的行、保留段落与原因完全一致。

### 内存（#48）

- 原因经 Gecko 采样剖析与 `findPath`（从 `Zotero` 到旧插件沙盒全局）确认：`Zotero.Prefs` 的 `localOnlyMode` 观察者列表持有已关闭标签的会话；测试机 Zotero 连续运行 19 小时后有 40 份旧插件副本、JS 堆 4.3 GB。
- 5.2.3 每关一个标签记一次 "can't access dead object"；候选 5.2.3.10 / 5.2.3.11 左右对照开关两次，零次。
- 普通原地更新后运行的是新代码（无需手动清缓存）。
- Zotero 重启后，两次更新 + 两次开关，JS 堆 108 → 161 MB。
- 遗留（不是本插件）：更新后旧副本仍可从 `Zotero.__etherealProSignedClockV2` → `controllers` → `observedToolbar` 到达（Ethereal Style / Reference 插件）。现在只留插件代码本身，会话已释放。

### 5.3 功能（#45）

候选 5.2.3.1，英文界面：3084 p1 保留 9 段，9 条实线标记，原因正确；2958 p3 保留 2 段，2 条实线；读屏区域播报「Page 3 · 2 paragraphs kept in the original…」。

结束时装回 5.2.3，仅本地关、自动更新开，用户的论文（3427）已重新打开。

## 回滚

见 `docs/ROLLBACK.md`。本版不改缓存结构和翻译结果。
