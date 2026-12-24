# iPhone app: TestFlight（M4）

## 所有者一次性准备（代理不经手密钥）

1. **App Store Connect → 证书、标识符与描述文件 → 标识符**：注册 Bundle ID（显式，如 `com.<你的域名>.papermirror`），不需要额外功能。
2. **App Store Connect → App → 新建 App**：平台 iOS，名称、主要语言、上面的 Bundle ID、SKU 任填。
3. **用户和访问 → 集成 → App Store Connect API → 团队密钥**：新建密钥，角色 **管理（Admin）**（“App 管理”角色会在导出时报 Cloud signing permission error，开发者论坛多人反馈）；记下 Key ID、Issuer ID，下载 `.p8`（只能下载一次）。
4. **GitHub 仓库 → Settings → Secrets and variables → Actions**：
   - Variables：`PM_BUNDLE_ID`、`PM_TEAM_ID`（开发者账号页“会员资格”里的 10 位 Team ID）、`PM_APP_NAME`（图标下的名字，可选）。
   - Secrets：`ASC_KEY_ID`、`ASC_ISSUER_ID`、`ASC_KEY_P8`（`.p8` 文件全文）。
5. 隐私政策（`docs/ios/PRIVACY.md`）放到一个公开网址；App Store Connect 的“App 隐私”填 **不收集数据**。

## iCloud 同步（可选，需付费开发者账号）

不配置时 App 不带 iCloud 能力，设置里也不显示同步开关。要打开：

1. 先定一个**以后不会改**的容器名，如 `iCloud.com.<你的域名>.duoleaf`。容器建好后不能改名也不能删除，但可以给同一团队的其他 Bundle ID 用，所以不必跟着现在的测试 Bundle ID 起名。
2. `ios/Config/Local.xcconfig` 加两行：
   ```
   PM_ICLOUD_CONTAINER = iCloud.com.<你的域名>.duoleaf
   PM_ENTITLEMENTS = Config/iCloud.entitlements
   ```
3. `xcodegen generate` 后在 Xcode 里打开工程 → 目标 PaperMirror → Signing & Capabilities：iCloud 应已列出，勾选 iCloud Documents 和这个容器；没有就点 + 新建。自动签名会更新描述文件。
4. GitHub 工作流要用时，加仓库 Variable `PM_ICLOUD_CONTAINER`。

## 每次上传

Actions → **iOS TestFlight** → Run workflow（分支 `trace/6.0`）。工作流：

- 检查变量与密钥齐全、Bundle ID 不是占位值；
- 构建 web 部分 → XcodeGen → Release 归档，用 API 密钥自动签名（`-allowProvisioningUpdates`）；
- 检查 Release 包带隐私清单和图标、**不含** CI 测试钩子（`-PMConfigure` 等只在 Debug 编译）；
- 导出并上传；构建号 = 运行编号。密钥写在临时文件里，结束即删。

上传后约 10–30 分钟出现在 TestFlight；首次需在 App Store Connect 里填出口合规（App 只用 HTTPS，`ITSAppUsesNonExemptEncryption = NO` 已写入 Info.plist，通常不再询问）和测试信息，然后把自己加入内部测试组，用 TestFlight App 安装。

## 实机验收（M4）

在你的 iPhone 上用真实论文：导入 → 阅读翻页 → 设置服务商与密钥 → 翻译第 1 页 → 退出重开不再请求（缓存）→ 边读边译。记录块数、保留原文数、有无裁切。
