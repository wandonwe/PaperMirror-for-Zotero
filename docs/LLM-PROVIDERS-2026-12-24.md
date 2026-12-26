# LLM 厂商核对（2026-12-24）

接 [2026-11-19 的核对](LLM-PROVIDERS-2026-11-19.md)，只列变化。未用付费密钥调用任何厂商。

| 厂商 | 变化 | 依据 |
| --- | --- | --- |
| Anthropic | 目录加入 `claude-opus-5-6`、`claude-sonnet-5-6`（12-21 发布）。5.6 关不掉思考：`disabled` 与 `between_tools` 都返回 400，改发 adaptive + effort low。默认仍为 `claude-sonnet-5-5`：官方迁移指南说最看重延迟时留在 5.5 | [官方迁移指南](https://platform.claude.com/docs/en/models/sonnet-5-6/migration-guide)（已读） |
| OpenAI | `gpt-6.3-astra`（12-11）取代 6.2，6.2 移到旧版。默认仍为 `gpt-6-luna` | 二手：多个型号汇总页一致；官方页未能打开 |
| Google Gemini | 加入 `gemini-4-carbon`、`gemini-4-neon`、`gemini-4-hydrogen`、`gemini-helium`。Google 已把 Argon 转到 Carbon（12-15）、2.5 Pro 转到 3.8 Flash、2.5 Flash 转到 3.5 Flash-Lite（12-01），型号迁移照此改名。思考：Helium 最低 minimal，Gemini 4 最低 low。默认仍为 `gemini-3.8-flash`（仍在服务；换默认会让已译页全部重译） | 二手：两处更新日志汇总与一处型号页一致；官方页未能打开 |
| 智谱 | 加入 `glm-5.4`（接口 12-02 上线）。思考参数按 GLM-5.3 的契约发低强度，**未在官方参数页核对** | 媒体报道 |
| 阿里 Qwen | 无需改动（`qwen4-max`、`qwen3.8-flash` 在列） | [官方上架记录](https://help.aliyun.com/zh/model-studio/newly-released-models)（搜索摘要） |
| DeepSeek | 无需改动 | [官方价格页](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)（已读） |
| Kimi | 无需改动。K3 已从 Kimi App 下架，开放平台没有下线公告 | 媒体报道、官方型号页（搜索摘要） |
| Groq、OpenRouter、SiliconFlow、Ollama、DeepL | 本轮未核对 | — |

iOS 设置页的型号列表由 `scripts/build-web.mjs` 从同一份目录生成（`models.json`）。
