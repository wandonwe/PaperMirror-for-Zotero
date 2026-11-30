/**
 * 5.4: types shared by the pane and its render pump, kept apart so renderPump.ts
 * does not import translationPane.ts (a type-only import cycle).
 */
/**
 * 一次整页重建的结果 (2.5.2)。
 *
 *   'translated' 译文页已画上。
 *   'original'   这页本来就没有可替换的译文(纯图/扫描页,或该页尚未翻完)
 *                —— 画原文是**正确**结果,是终态。
 *   'degraded'   这页确实翻完了、有译文,但这一趟重建没成(buildStrictPage
 *                抛异常或返回 null),画的是原文兜底。**必须能再试**:此前它
 *                和 'original' 不分,被当成终态钉死,于是一次偶发失败会让那
 *                一页整个会话都停在英文 —— 用户看到的就是"往回翻译文消失"。
 *   false        现在画不了(底图没拿到、渲染被更新的一趟顶掉),保持 ghost。
 */
export type PageRenderResult = 'translated' | 'partial' | 'original' | 'degraded' | false;
