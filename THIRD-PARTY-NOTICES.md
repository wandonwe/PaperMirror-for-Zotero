# Third-Party Notices / 第三方声明

PaperMirror 文镜 for Zotero is licensed under AGPL-3.0-or-later (see LICENSE).
It incorporates work from the following projects, reproduced here with their
required notices.

## RetainPDF

- Project 项目: [wxyhgk/retain-pdf](https://github.com/wxyhgk/retain-pdf)
- Author 作者: wxyhgk and the RetainPDF contributors
- License 协议: MIT

诚挚致谢。5.7.1 及以前的版本移植了它的译文质量判定规则、公式密集风险评分和协议壳
检测;6.0 起这些由 [TRACE PDF](https://github.com/wandonwe/trace-pdf) 里独立重写的
实现代替。设计层面仍有参照:难块单独请求、纯文本兜底重译、逐块记录保留原因、文档内
术语记忆、页面基准字号、单段重译。

The following is the complete license text of RetainPDF, as required by the
MIT License:

```
MIT License

Copyright (c) 2026 RetainPDF contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## PDFMathTranslate (pdf2zh)

- Project 项目: [PDFMathTranslate/PDFMathTranslate](https://github.com/PDFMathTranslate/PDFMathTranslate)
- License 协议: AGPL-3.0(与本项目同协议)

字形级公式判定移植自其 `pdf2zh/converter.py::vflag`:数学字体名正则
(CM/TeX/Sym/Math/Mono/Ital 族)、Unicode 类别与希腊区码位、同段字号 <0.79×
判角标、公式括号配平。对应本项目 `src/reader/glyphFormula.ts`。诚挚致谢。

## BabelDOC

- Project 项目: [funstory-ai/BabelDOC](https://github.com/funstory-ai/BabelDOC)
- License 协议: AGPL-3.0(与本项目同协议)

`src/reader/glyphFormula.ts` 的公式起始/中间字符分类与纯数字公式降级移植自其
`document_il/utils/formular_helper.py`;扫描件检测的思想来自
`midend/detect_scanned_file.py`。5.7.1 及以前的版本还移植或参照了占位符规避与归一、
成对样式占位符、短行分段、目录行和边界扩展;6.0 起由 TRACE PDF 里独立重写的实现
代替。诚挚致谢。

## MinerU

- Project 项目: [opendatalab/MinerU](https://github.com/opendatalab/MinerU)
- License 协议: 5.7.1 及以前的版本移植时(2026-08)为 MinerU Open Source License(以
  Apache-2.0 为基础,附加商业规模门槛与署名条款)。本文件曾写作“Apache-2.0”,不准确,
  特此更正。

5.7.1 及以前版本的列表块检测与跨页续接的几何条件参照其
`backend/pipeline/para_split.py`;6.0 起不再含有,由 TRACE PDF 里独立重写的实现代替。
诚挚致谢。

## old-immersive-translate

- Project: [immersive-translate/old-immersive-translate](https://github.com/immersive-translate/old-immersive-translate)
- License: Mozilla Public License 2.0 (https://mozilla.org/MPL/2.0/)
- Scope: the free Bing and Google engines are ported from this project:
  `src/translation/providers/bingFree.ts`, `googleFree.ts` and `freeEngineUtils.ts`.
  These files stay under the MPL-2.0; their source is in this repository.

## Noto Sans SC

- The bundled CJK font is a subset of
  [Noto Sans SC](https://fonts.google.com/noto/specimen/Noto+Sans+SC),
  Copyright 2014-2021 Adobe, licensed under the
  SIL Open Font License 1.1 (https://openfontlicense.org).

## lobe-icons

- Provider brand marks are from
  [lobehub/lobe-icons](https://github.com/lobehub/lobe-icons) (MIT). Each mark
  is a trademark of its respective owner, used only to identify the service.

## TRACE PDF

- The layout and translation engine: [TRACE PDF](https://github.com/wandonwe/trace-pdf),
  Copyright 2026 Dongwei Wang, Apache License 2.0. What it brings along (pdf-lib and
  others, all MIT-style) is listed below; the build appends it to the copy in the XPI.
