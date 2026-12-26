# 服务商官方图标

设置里每家翻译服务用它自己的图标。商标属于各家公司，仓库不收录这些文件；没有文件时，App 显示首字母。

1. 从各家官网的品牌或媒体资源页下载图标，看清使用条款。
2. 存成正方形 PNG（建议 120×120 像素），按下表命名，放进 `ios/PaperMirror/ProviderIcons/`（没有就新建；git 会忽略它）。
3. 在 `ios/` 里重新运行 `xcodegen generate`，再构建。

| 服务商 | 文件名 |
|---|---|
| OpenAI | `provider-openai.png` |
| Anthropic Claude | `provider-anthropic.png` |
| Google Gemini | `provider-gemini.png` |
| DeepSeek | `provider-deepseek.png` |
| 通义千问 Qwen | `provider-qwen.png` |
| Moonshot Kimi | `provider-moonshot.png` |
| 智谱 GLM | `provider-zhipu.png` |
| OpenRouter | `provider-openrouter.png` |
| SiliconFlow | `provider-siliconflow.png` |
| Groq | `provider-groq.png` |
| DeepL | `provider-deepl.png` |
| Ollama | `provider-ollama.png` |

“OpenAI 兼容接口”不是一家公司，一直用服务器图标。GitHub 上的 TestFlight 工作流不含这些文件；从自己的 Mac 归档才会带上。
