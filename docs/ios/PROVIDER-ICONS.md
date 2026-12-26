# 服务商图标

设置里每家翻译服务用它自己的图标，和 Zotero 版是同一套文件（`src/ui/brandIcons/`，来源与许可见其中的 README）。商标属于各家公司，这里只用来指明所选的服务。

换图标或加服务商：

1. 把 SVG 放进 `src/ui/brandIcons/`。
2. 在 `scripts/ios/provider-icons.py` 的 `ICONS` 里对上服务商 id。
3. 运行 `python3 scripts/ios/provider-icons.py`（需要 `rsvg-convert`），提交生成的 `ios/DuoLeaf/Assets.xcassets/Providers/`。

“OpenAI 兼容接口”不是一家公司，用服务器图标。
