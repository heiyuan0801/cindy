# OpenMo Desktop

[OpenMo Desktop](https://github.com/heiyuan0801/cindy/tree/feat/openmo-desktop) 是 [Cindy](https://github.com/makecindy/cindy) 的独立桌面客户端分支，已同步到上游 [v0.1.219-beta](https://github.com/makecindy/cindy/releases/tag/v0.1.219-beta)（`2b2ad105`）。沿用 Apache-2.0 许可证，变更说明见 [NOTICE](NOTICE)。OpenMo 提供模型 API。客户端不包含 Sub2API 后台，也不会自动创建账号或密钥。

## 浏览器授权

网站改动见 [sub2api-us #18](https://github.com/heiyuan0801/sub2api-us/pull/18)。只有网站前后端同时上线后，正式域名才能生成有效链接。未上线时，使用「邮箱密码登录」或「进入本地模式」。

1. 打开 OpenMo。首次启动会自动使用默认引擎目录，可在「设置 → 关于」更改。阅读启动页条款，选择「浏览器一键登录」，客户端会打开默认浏览器。选择「复制授权链接」则只复制链接，粘贴到自己常用的浏览器即可。两种方式均需保持桌面应用运行。
2. 在 openmo.dev 登录并核对账号和授权码。链接仅供本人使用，5 分钟有效。使用邮箱密码登录时，在独立的官网窗口完成同一授权流程。
3. 选择用于计费的密钥，核对所属分组。仅有一把可用密钥时页面会预选，仍需手动确认。新用户可以选择可用分组并明确点「创建桌面密钥」。创建后，密钥会留在网站账号中，即使取消授权或退出客户端也不会删除。
4. 同意授权模型后，应用回到前台，自动获取该分组的可用模型。在对话的模型选择器选择「OpenMo · 分组名」下的模型即可。若选择仅登录，客户端只读账号资料和余额。以后可从侧栏账号菜单或设置中的个人卡片授权模型或更换计费密钥。
5. 浏览器授权生成独立的 30 天桌面凭据。模型授权另外使用与该会话绑定的令牌，不向桌面传送网站的原始 API Key。客户端通过系统安全存储加密保存凭据，模型引擎使用每次连接生成的本机临时凭据。退出或更换账号会断开账号模型并尝试撤销对应桌面会话，不会退出外部浏览器。公共电脑上还应在网页端退出。

## 余额与消费

已授权账号在应用可见时每分钟刷新，回到应用时也会刷新。可在账号菜单或个人卡片点「刷新」立即重试。「充值」依据网站设置打开购买或兑换页面，「消费记录」打开官网用量明细。请在付款前核对浏览器当前登录的账号，特别是通过另一台设备授权的情况。账号余额和手填密钥可能属于不同账号。

## 本机引擎与个人账号

桌面安装版会先检查 OpenMo 的托管目录，再查找本机的 Claude Code 和 Codex，包括常用安装位置、命令搜索路径和 Cindy 的托管目录。外部程序只有与当前平台锁定发行包的文件大小、SHA-256 全部相符时才会复用。Codex 需要完整程序包，单独的启动命令不够。缺少可用版本时，OpenMo 在后台下载缺少的引擎。已停用的引擎不会自动安装。

复用只复制校验通过的程序和运行资源。OpenMo 不会从引擎目录导入账号、配置、对话或密钥，也不会修改原安装。用户依然可以登录个人 ChatGPT 和 Claude 订阅、主动连接已有的本机账号，或添加其他模型渠道。主动关联的原生账号沿用其授权，切换引擎路径不会解除已有连接。

## 手动连接模型

1. 如果首次使用时引擎仍在下载，请等待安装完成。手动添加的渠道独立于账号授权，退出登录不会移除这些配置。
2. 登录 [OpenMo 密钥管理](https://openmo.dev/keys)，选择所需分组并获取 API Key。在客户端的「连接模型」页选择服务。OpenAI 分组选 **OpenMo**，Claude 分组从「其他供应商与 API Key」选 **OpenMo · Claude**。
3. 把密钥填入对应服务商的 API Key 输入框，点「下一步」，勾选分组允许的模型，再点「完成」。可在设置的模型供应商页添加其他渠道。
4. 用量可在 [单密钥查询](https://openmo.dev/key-usage) 查看。客户端不会把密钥放进打开的网页地址。

| 预设 | 请求协议 | 适用引擎 |
| --- | --- | --- |
| OpenMo | [Responses](https://openmo.dev/guides/codex) · `https://openmo.dev/v1/responses` | Codex、Pi、Claude Code（经兼容层） |
| OpenMo · Claude | [Messages](https://openmo.dev/guides/claude-code) · `https://openmo.dev/v1/messages` | Claude Code、Pi |

两个预设均从 `https://openmo.dev/v1/models` 获取当前密钥可用的模型，不写死型号。若无法拉取，请先确认密钥有效、分组与预设匹配并检查网络。不要把密钥写进代码、截图、日志或聊天。

## 本机语音转文字

桌面版打开「设置 → 语音输入」，开启「离线语音识别」。Android 和 iOS 打开「设置 → 语音」。在 TinyASR 中选择语言，点「下载」，完成后点「在本机使用」。选择语言、打开设置或启动应用都不会下载 TinyASR 模型。每次听写使用选定的语言。

首次下载包含共用的语音检测文件。简体和繁体中文共用一个包，首次合计约 37.4 MiB。切换到同一包内的其他语言无需再次下载。切回原语音服务或启用其他包后，可以删除不用的包。手机系统清理缓存后，回到这里重新下载即可。

启用 TinyASR 后，听写在当前设备完成。模型不可用时不会把录音转交云端。识别出的文字仍可按平时的方式编辑和发送。原有桌面 SenseVoice、自定义服务和实时通话设置保留。手机需要安装带有原生模块的新版本。引擎来源和构建方式见 [TinyASR 说明](apps/mobile/modules/openmo-tinyasr/vendor/README.md)。

## 开发和本机构建

使用 [.nvmrc](.nvmrc) 指定的 Node.js 22.22.3、项目锁定的 pnpm 11、Git LFS 和 macOS 的 Xcode 命令行工具。首次构建需要联网下载 Electron、引擎和 Swift 依赖。使用 nvm 时可先执行 `nvm install` 和 `nvm use`。本地也用 Node.js 24.21.0 打包过，但该版本下插件导航测试的 jsdom 和 Node 对 AbortSignal 的类型判断不一致，运行测试请使用仓库指定版本。

```sh
git lfs pull --include="apps/desktop/native/sqlite-vec/darwin-arm64/vec0.dylib"
pnpm install --frozen-lockfile
pnpm dev:desktop
```

在 Apple 芯片 Mac 上打包并运行隔离的启动检查。

长期在同一台 Mac 上测试时，建议用同一团队的 Developer ID Application 签名，便于系统识别更新后的 OpenMo。下列签名命令只在本机签名和验证，不上传公证或发布。如果有多个团队，可设置 `APPLE_TEAM_ID` 选定原团队。没有证书时去掉 `--developer-id` 可生成临时签名的测试包，换包后钥匙串可能再次请求授权。

```sh
export CINDY_AUTH_REGION=global APP_VERSION=0.2.0
NODE_ENV=production NODE_OPTIONS=--max-old-space-size=10240 CINDY_VITE_CONCURRENCY=1 pnpm --filter desktop package
node apps/desktop/scripts/sign-openmo-local.mjs --developer-id
node apps/desktop/scripts/smoke-packaged.mjs
```

默认产物为 `apps/desktop/out/OpenMo-darwin-arm64/OpenMo.app`。默认数据目录为 `~/Library/Application Support/OpenMo`。OpenMo 创建的 Git 工作树位于项目下的 `.openmo-worktrees`。主应用注册 `openmo://`。程序启动时不主动预取引擎更新。缺少引擎时的恢复、手动安装和插件下载有独立来源。

升级 Codex 时，用以下命令更新本机复用的文件清单。第一个目录按 OpenMo 镜像路径放置 Mac 两种架构、Windows x64 和 Linux x64 归档，第二个目录放置 `tools/codex-package/latest.json` 指定的其他架构官方包，按平台命名为 `win32-arm64.tar.gz` 等。生成脚本先验证每个归档的 SHA-256。Claude Code 直接使用 `tools/claude/latest.json` 中的可执行文件摘要。

```sh
node apps/desktop/scripts/openmo-runtime-files.mjs "$OPENMO_MIRROR_DIR" "$CODEX_ARCHIVE_DIR"
```

## 桌面引擎资源

OpenMo 在包内保存 macOS arm64 与 x64、Windows x64 和 Linux x64 的[引擎清单](apps/desktop/src/main/openmo-engines.json)。首次安装或恢复缺失引擎时，客户端使用清单中的相对路径、版本、大小和 SHA-256。主程序只从本仓库的 GitHub Releases 检查更新。Pi 的独立上游选项仍使用 Pi 项目自己的发布渠道。

Codex 和 Pi 默认从 [OpenMo 资源服务](deploy/openmo-assets/README.md) 下载。Claude Code 从 `downloads.claude.ai` 直接下载，文件名、平台、版本、长度和 SHA-256 均随包锁定。客户端运行时修改 `XDT_CDN_BASE_URL` 无法改变打包版的引擎来源。手动配置的模型 API 与引擎文件各自独立。

1. 在仓库根目录运行 `node apps/desktop/scripts/stage-openmo-engines.mjs all`。已有本地副本时，最后加上本地目录，文件层级与清单一致。也可将 `all` 换成 `darwin-arm64`、`darwin-x64`、`win32-x64` 或 `linux-x64`。脚本校验每个归档和清单提供了摘要的可执行文件，成功后输出 `artifacts/openmo/` 下的独立目录。它不执行引擎、不上传文件。
2. 按各组件许可确认托管权限。把获准托管的文件按原目录结构放到自己的 HTTPS 站点，验证目标架构所需的每个文件可下载且摘要一致。引擎资源不应作为主应用的最新版本发布。
3. 打包时设置 `OPENMO_ENGINE_MIRROR` 为已经验证的 openmo.dev 或其子域下的 HTTPS 目录。路径分段仅使用字母、数字、短横线和下划线。未部署时留空。设置后不会自动切回其他下载站。升级引擎时同步核对清单、归档与兼容性并重新打包。

这项配置仅覆盖上述四个平台的 Codex、Codex Package 和 Pi。插件市场、SenseVoice、声纹模型和八张静态壁纸走 `relay.openmo.dev`，不会随自定义引擎镜像切换。电脑控制组件使用 CUA 项目自身的下载地址。

## 主程序更新

客户端从 [heiyuan0801/cindy 的稳定发布](https://github.com/heiyuan0801/cindy/releases)检查新版本并读取发布说明。提交到分支不会触发更新。主程序不会回退到上游的应用包或 Beta 恢复通道。

| 安装方式 | 更新行为 |
| --- | --- |
| 开发模式、未指定版本的 `0.0.0` 构建 | 不检查更新。已安装的旧版需手动换装一次有版本号的 OpenMo。 |
| 有版本号的本地签名包、Windows 和 Linux | 检查正式版，发现新版时引导用户打开本仓库的发布页。 |
| 开发者签名的正式 macOS 全局版 | 在可写的应用程序目录内使用 `OpenMo.app` 时，自动下载匹配架构的正式版，并按设置提示重启或空闲安装。 |

手机端请在「设置 → 关于」手动检查更新。客户端只查看 GitHub 公开发布记录，定位与手机平台和版本相符的安装包。Android 从官网下载新版 APK，按系统提示安装。iOS 的 App Store 分发 IPA 无法直接安装，请通过原分发渠道更新。审核模式隐藏检查和下载入口。

桌面和手机端的「自动发送崩溃摘要」默认关闭。用户在「设置 → 关于」确认开启后，客户端才会把错误分类和有限的数字信息发送到 OpenMo 的[崩溃接收服务](deploy/openmo-crash/README.md)。关闭、退出或切换账号会清除待发记录。服务不接收聊天内容、完整堆栈和登录凭证。

### GitHub Actions 跨平台构建发布

仓库已提供 [OpenMo Desktop Release](.github/workflows/openmo-release.yml)，自动在 GitHub Actions 上构建 **macOS（arm64 + x64）**、**Windows（x64）** 与 **Linux（x64 `.deb`）** 并生成 `SHA256SUMS.txt`。

- **触发方式**：在 Actions 页手动运行 **OpenMo Desktop Release**（填写版本号 `X.Y.Z`，默认建 Draft 草稿，可选构建全部或单平台），或向仓库推送 `vX.Y.Z` 标签（同样默认先建 Draft 草稿，人工复核后再点 Publish）。
- **macOS 正式签名与公证 Secrets（可选）**：在仓库 Settings → Secrets and variables → Actions 配置以下 5 项后，macOS 构建自动完成 Developer ID 签名、Apple 公证、票据装订，产出 `OpenMo-X.Y.Z-darwin-{arm64,x64}.zip`（供应用内自动更新）与 `.dmg`；未配置时自动降级为本地 ad-hoc 签名并产出 `-unsigned.zip`，不阻断发版测试且不会误触发正式自动更新。
  - `APPLE_CERTIFICATE_P12_BASE64`（Developer ID Application `.p12` 证书的 Base64）
  - `APPLE_CERTIFICATE_PASSWORD`（`.p12` 导出密码）
  - `APPLE_ID`（Apple 开发者邮箱）
  - `APPLE_APP_SPECIFIC_PASSWORD`（Apple App 专用密码）
  - `APPLE_TEAM_ID`（10 位开发团队 ID）
- **Windows 代码签名 Secrets（可选）**：配置 `WINDOWS_CERTIFICATE_PFX_BASE64` + `WINDOWS_CERTIFICATE_PASSWORD`（或自定义 `CINDY_WIN_SIGN_CMD`）后自动执行 SHA-256 Authenticode 签名与时间戳；未配置时产出未签名 `OpenMo-X.Y.Z-win32-x64-Setup.exe` 与 `OpenMo-X.Y.Z-win32-x64-update.zip`。

### 本地准备 macOS 正式更新包

先运行 `node apps/desktop/scripts/openmo-signing.mjs` 检查本机是否存在有效的 Developer ID Application 身份和公证工具。此检查不会输出证书持有人信息，也不会签名或发送文件。正式归档会检查主应用、远程输入助手、凭据助手、实时活动和小组件的签名团队与强化运行时。远程助手只接受同团队签名的 `dev.openmo.desktop` 主程序，并核验父进程、可执行路径及应用封装的资源。

1. 用比已发布版本高的 `APP_VERSION=X.Y.Z` 和 `CINDY_AUTH_REGION=global` 打包。不要调用上游的自动递增版本、发布或上传命令。
2. 使用项目自有的 Developer ID Application 完成签名和公证，将公证票据装订到应用。上面的本地签名脚本仅适用于测试。首次正式安装需手动安装签名版。
3. 执行 `node apps/desktop/scripts/prepare-openmo-release.mjs "$APP_VERSION" arm64`，Intel 构建使用 `x64`。脚本核对身份、版本、架构、签名、公证和 Gatekeeper，生成只含根目录 `OpenMo.app` 的应用归档并输出摘要。脚本不联网发布。
4. 经发布负责人确认后，在上述仓库创建 `vX.Y.Z` 的正式 Release，并将其设为最新版本。附件名必须是 `OpenMo-X.Y.Z-darwin-arm64.zip` 或 `OpenMo-X.Y.Z-darwin-x64.zip`。核对 GitHub 返回的 `digest` 和 `size` 与打包输出一致，完善发布说明。
5. 用较旧的正式签名版验证检查、下载、重启、更换与数据保留。校验失败应保留原应用。手动恢复时使用受信任的签名包和事先备份的用户数据，避免让低版本打开已升级的数据。

自动更新只接受当前平台对应的附件。安装前再次核对 SHA-256、应用标识 `dev.openmo.desktop`、版本、架构、开发者团队与系统策略。GitHub 不可用或限流时保留当前版本。没有匹配的自动安装包时，可从「设置 → 关于」打开发布页。

## AI 伙伴

桌面、iOS 和 Android 客户端的「伙伴」加号用于新建个人伙伴。OpenMo 暂停本机和共享群聊，保留已有群聊数据。个人伙伴仍可单聊，同账号手机可在电脑允许远程控制时连接电脑。

## 帮助与反馈

从设置里的帮助页打开[使用文档](https://openmo.dev/docs)或[支持中心](https://openmo.dev/support)。输入 `/issue` 可在本机整理反馈，复制后到[反馈中心](https://openmo.dev/tickets)粘贴、提交并跟进。复制操作不会发送内容，也不会附上对话、截图或日志。请先移除密码、密钥与个人信息。

## 发布前检查

具体问题、处理顺序和验收方式见 [OpenMo 客户端适配计划](docs/OPENMO-PLAN.md)。

| 项目 | 当前行为与待办 |
| --- | --- |
| 视觉素材 | [首次引导](apps/desktop/src/renderer/features/first-run-guide/)、桌面图标、菜单栏、分享长图、安装背景和小组件空态已使用 OpenMo 标识。默认伙伴头像、状态动画、插件讨论头像及默认灵动岛标识已改为 OpenMo。保留可选角色和用户自选头像，发行前需核对再分发条件。 |
| 浏览器授权 | 部署网站端授权页和接口后，使用测试账号在正式域名验证允许、拒绝、超时和退出。 |
| 本机账号与用量 | 切换 OpenMo 账号会沿用本机任务和手动配置的密钥。共享设备应使用独立的系统用户。正式上线后需验证生产环境授权、模型请求扣费与充值到账。 |
| 插件与跨设备 | 检查同账号设备配对、远程任务、模型分享及自定义中转。跨账号共享任务暂未开放。Web Search 使用用户选择的搜索服务密钥，Art 使用已配置的可用模型。 |
| 服务与反馈 | 桌面打包版的两个区域共用 OpenMo 端点。插件市场、[公开技能市场](deploy/openmo-skillhub/README.md)、静态资源和崩溃摘要接收服务托管在 relay.openmo.dev。尚未接入的服务留空。 |
| macOS | 本地脚本按组件签名，保留小组件和实时活动扩展的权限。公开发行需自有 Developer ID、签名与公证，验证自动更新和回滚。 |
| Windows | [远程桌面服务](apps/desktop/native/remote-desktop/windows-host/src/security.rs)已识别 OpenMo.exe 与 OpenMoDev.exe，[签名工具](scripts/host-signing/windows.mts)已识别 OpenMo.exe。仍需在 Windows 验证安装目录、权限、活动控制台和锁屏控制。 |
| Linux 和移动端 | [Linux 安装脚本](apps/desktop/resources/linux/)仍有上游下载地址、路径和链接协议。iOS 和 Android 见[移动端构建与联调清单](docs/OPENMO-MOBILE-PLAN.md)。HarmonyOS 尚未进行独立适配。 |

## 兼容性

- 本地模式沿用客户端现有的模型密钥存储、任务数据库和网络请求逻辑。本地 Claude 和 Codex 命令行登录及全局技能仍可能由多个客户端共享。「邮箱密码登录」使用独立的官网窗口。打开设置或侧栏个人菜单可查看余额、管理密钥或退出账号。
- 桌面版禁用上游使用统计、账号心跳、企业和插件用量上报、手动及自动日志上传。仍可打开本机日志目录。原作者署名、上游服务名、插件 ID、内部协议和已有文件扩展名保留原名，以便识别来源并维护兼容性。
