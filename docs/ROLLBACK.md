# 回滚一个已发布的版本

适用于：新版本发布后发现严重问题（翻译错、页面空白、启动报错、隐私问题）。

## 先弄清两件事

1. **Zotero 不会自动降级。** 自动更新只装比当前更高的版本。已经升级的用户，只能靠发一个**更高版本号**的修复版来回到好代码。
2. **更新地址指向「最新 release」。** `manifest.json` 的 `update_url` 是 `releases/latest/download/updates.json`，谁是 latest 决定还没升级的用户会拿到什么。

## 步骤

### 1. 立刻止血（几分钟内，可逆）

把上一版好版本重新标为 latest，还没升级的用户就停在好版本上：

```bash
gh release edit v<上一版> --latest
```

坏版本的 release **不要删、不要替换附件**（删了会让已经下载到一半的更新失败；替换会让按版本号核对身份的验收失效）。可以在它的说明顶部加一句「已撤回，请勿安装」。

### 2. 发修复版（同一天内）

- 从上一版好版本的标签开分支：`git switch -c hotfix/<新版本> v<上一版>`；或者在 main 上 `git revert` 坏提交。
- 版本号升一个补丁号（例如坏版本是 5.2.0，修复版就是 5.2.1，即使内容等于 5.1.0）。`manifest.json` 与 `package.json` 一起改，`CHANGELOG.md` 写明「回滚 5.2.0 的 …，原因 …」。
- 合入 main 后 Release 工作流自动发布：先跑浏览器门槛，通过后才发布，并标为 latest。不要用 `publish.sh` 绕过门槛，除非 Actions 本身不可用。

### 3. 缓存兼容性

- 译文缓存按文献和设置哈希存放，各版本共用同一个目录。启动后的清扫会**删除** schema 版本（`src/cache/cacheSchema.ts` 的 `CACHE_SCHEMA_VERSION`）与当前代码不同的缓存文件。
- 所以：坏版本**没有**升 schema 版本 → 回滚后缓存照常可用。坏版本**升了** schema 版本 → 回滚到旧 schema 的代码会删掉坏版本期间写下的全部缓存，用户重新打开时会重新付费翻译；修复版应保留新的 schema 版本（只回滚出问题的逻辑），实在要退回旧 schema 时在说明里写明「首次打开会重新翻译」。
- 坏版本写进共享段落库（`shared-segments`）的错误译文，回滚后仍会被复用。若问题是「译文错」，修复版需要提升对应的提示词规则版本（`promptPolicies.ts`），让这些段落失效；或在说明里请用户「清缓存重译全文」。

### 4. 验证

- 浏览器打开 `https://github.com/wandonwe/PaperMirror-for-Zotero/releases/latest/download/updates.json`，`version` 应是修复版。
- 实机：在装着坏版本的 Zotero 里「检查更新」，应升到修复版；用 `scripts/zotero/` 下的验收脚本复查受影响的页。
- 在项目文档里记一份发布记录：坏版本、发现时间、止血时间、修复版、受影响范围。
