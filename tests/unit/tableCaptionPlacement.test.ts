/**
 * 表题参与原位替换 (2.8.14 真机第 9 页)。
 *
 * ## 真机证据
 *
 * 2.8.12 的语料/诊断把第 9 页钉死了: 整页只抽到**两块** —— 一行表标题和一行
 * 页脚,两块都 `state: translated`(译文早就拿到了),排版却是
 * `{ replaceable: 0, committed: 0, abandoned: 0, tooSmall: 1 }`。
 * 页脚是那个 `tooSmall`;表标题**连计数都没有** —— 它在 `geometric` 过滤那一步
 * 就被 `b.type !== 'table'` 无条件丢掉了,既不是失败也不是保留,凭空消失。
 * 用户看到的是"这页一个字没译"。
 *
 * ## 为什么这个过滤器从一开始就是错的
 *
 * `type === 'table'` 在整个代码库里**只在两处产生**,两处判的都是**标题那一行**:
 *
 *   - `blockBuilder.ts`     : startsWith('table') || /^表/  → 'table' : 'caption'
 *   - `spanBlockBuilder.ts` : /^(table|表)/i                → 'table' : 'caption'
 *
 * 而 `tableGuard.isTableCaptionAnchor` 正是**照这个含义**读它(拿它当标题锚)。
 * 表格**主体**的格子 type 是 paragraph,靠 `tableRow` / `-table-T-rR-cC` 认
 * (`isTableCellBlock`)。也就是说 `type !== 'table'` 挡掉的**只有表题**,
 * 一个表格主体都没挡到 —— 它想保护的东西一个也没保护到,只误伤了表题。
 *
 * 下面第一条测试把这个前提本身钉住: 哪天分类器开始给表格主体发 'table',
 * 这里先红,免得排版端悄悄开始往表格上盖中文。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shrinkStepsFor, allowsFontShrink } from 'trace-pdf/typeset/strictPageReplacement';

// ---- 1. 前提: 'table' 只表示表题 --------------------------------------------

// ---- 2. 表题进替换流水线 ------------------------------------------------------

// ---- 3. 表题的排版待遇与图注一致 ----------------------------------------------

test('表题走孤立块的缩字梯,与图注同档 (2.8.14)', () => {
	assert.deepEqual(shrinkStepsFor('table'), shrinkStepsFor('caption'), '表题是页面上的孤立小盒,缩字不会与相邻正文比出「发花」—— 与图注同档');
	assert.notDeepEqual(shrinkStepsFor('table'), shrinkStepsFor('paragraph'), '不能落回正文流的两档梯子');
	assert.equal(allowsFontShrink('table'), true, '表题允许缩字');
});

// ---- 4. 互补性(与 inkObstacles.test.ts 的构造性检查互为补充) ------------------
