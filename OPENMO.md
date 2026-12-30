# OpenMo Desktop

[OpenMo Desktop](https://github.com/heiyuan0801/cindy/tree/feat/openmo-desktop) 是 [Cindy](https://github.com/makecindy/cindy) 的独立桌面客户端分支，基于上游提交 `35bbfc46`。沿用 Apache-2.0 许可证，变更说明见 [NOTICE](NOTICE)。OpenMo 提供模型 API。客户端不包含 Sub2API 后台，也不会自动创建账号或密钥。

## 浏览器授权

网站改动见 [sub2api-us #18](https://github.com/heiyuan0801/sub2api-us/pull/18)。只有网站前后端同时上线后，正式域名才能生成有效链接。未上线时，使用「邮箱密码登录」或「进入本地模式」。

1. 打开 OpenMo。首次使用如提示选择引擎目录，可以使用默认目录。阅读启动页条款，选择「浏览器一键登录」，客户端会打开默认浏览器。选择「复制授权链接」则只复制链接，粘贴到自己常用的浏览器即可。两种方式均需保持桌面应用运行。
2. 在 openmo.dev 登录并核对账号和授权码。链接仅供本人使用，5 分钟有效。使用邮箱密码登录时，在独立的官网窗口完成同一授权流程。
3. 选择用于计费的密钥，核对所属分组。仅有一把可用密钥时页面会预选，仍需手动确认。新用户可以选择可用分组并明确点「创建桌面密钥」。创建后，密钥会留在网站账号中，即使取消授权或退出客户端也不会删除。
4. 同意授权模型后，应用回到前台，自动获取该分组的可用模型。在对话的模型选择器选择「OpenMo · 分组名」下的模型即可。若选择仅登录，客户端只读账号资料和余额。以后可从侧栏账号菜单或设置中的个人卡片授权模型或更换计费密钥。
5. 浏览器授权生成独立的 30 天桌面凭据。模型授权另外使用与该会话绑定的令牌，不向桌面传送网站的原始 API Key。客户端通过系统安全存储加密保存凭据，模型引擎使用每次连接生成的本机临时凭据。退出或更换账号会断开账号模型并尝试撤销对应桌面会话，不会退出外部浏览器。公共电脑上还应在网页端退出。

## 余额与消费

已授权账号在应用可见时每分钟刷新，回到应用时也会刷新。可在账号菜单或个人卡片点「刷新」立即重试。「充值」依据网站设置打开购买或兑换页面，「消费记录」打开官网用量明细。请在付款前核对浏览器当前登录的账号，特别是通过另一台设备授权的情况。账号余额和手填密钥可能属于不同账号。

## 手动连接模型

1. 首次调用引擎可能需要下载运行组件。手动添加的渠道独立于账号授权，退出登录不会移除这些配置。
2. 登录 [OpenMo 密钥管理](https://openmo.dev/keys)，选择所需分组并获取 API Key。在客户端的「连接模型」页选择服务。OpenAI 分组选 **OpenMo**，Claude 分组从「其他供应商与 API Key」选 **OpenMo · Claude**。
3. 把密钥填入对应服务商的 API Key 输入框，点「下一步」，勾选分组允许的模型，再点「完成」。可在设置的模型供应商页添加其他渠道。
4. 用量可在 [单密钥查询](https://openmo.dev/key-usage) 查看。客户端不会把密钥放进打开的网页地址。

| 预设 | 请求协议 | 适用引擎 |
| --- | --- | --- |
| OpenMo | [Responses](https://openmo.dev/guides/codex) · `https://openmo.dev/v1/responses` | Codex、Pi、Claude Code（经兼容层） |
| OpenMo · Claude | [Messages](https://openmo.dev/guides/claude-code) · `https://openmo.dev/v1/messages` | Claude Code、Pi |

两个预设均从 `https://openmo.dev/v1/models` 获取当前密钥可用的模型，不写死型号。若无法拉取，请先确认密钥有效、分组与预设匹配并检查网络。不要把密钥写进代码、截图、日志或聊天。

## 开发和本机构建

使用 [.nvmrc](.nvmrc) 指定的 Node.js 22.22.3、项目锁定的 pnpm 11、Git LFS 和 macOS 的 Xcode 命令行工具。首次构建需要联网下载 Electron、引擎和 Swift 依赖。使用 nvm 时可先执行 `nvm install` 和 `nvm use`。本地也用 Node.js 24.21.0 打包过，但该版本下插件导航测试的 jsdom 和 Node 对 AbortSignal 的类型判断不一致，运行测试请使用仓库指定版本。

```sh
git lfs pull --include="apps/desktop/native/sqlite-vec/darwin-arm64/vec0.dylib"
pnpm install --frozen-lockfile
pnpm dev:desktop
```

在 Apple 芯片 Mac 上打包并运行隔离的启动检查。

```sh
export CINDY_AUTH_REGION=global APP_VERSION=0.2.0
NODE_ENV=production NODE_OPTIONS=--max-old-space-size=10240 CINDY_VITE_CONCURRENCY=1 pnpm --filter desktop package
node apps/desktop/scripts/sign-openmo-local.mjs
node apps/desktop/scripts/smoke-packaged.mjs
```

默认产物为 `apps/desktop/out/OpenMo-darwin-arm64/OpenMo.app`。默认数据目录为 `~/Library/Application Support/OpenMo`。OpenMo 创建的 Git 工作树位于项目下的 `.openmo-worktrees`。主应用注册 `openmo://`。程序启动时不主动预取引擎更新。缺少引擎时的恢复、手动安装和插件下载有独立来源。

## 主程序更新

客户端从 [heiyuan0801/cindy 的稳定发布](https://github.com/heiyuan0801/cindy/releases)检查新版本并读取发布说明。提交到分支不会触发更新。主程序不会回退到上游的应用包或 Beta 恢复通道。

| 安装方式 | 更新行为 |
| --- | --- |
| 开发模式、未指定版本的 `0.0.0` 构建 | 不检查更新。已安装的旧版需手动换装一次有版本号的 OpenMo。 |
| 有版本号的本地签名包、Windows 和 Linux | 检查正式版，发现新版时引导用户打开本仓库的发布页。 |
| 开发者签名的正式 macOS 全局版 | 在可写的应用程序目录内使用 `OpenMo.app` 时，自动下载匹配架构的正式版，并按设置提示重启或空闲安装。 |

### 准备正式更新包

1. 用比已发布版本高的 `APP_VERSION=X.Y.Z` 和 `CINDY_AUTH_REGION=global` 打包。不要调用上游的自动递增版本、发布或上传命令。
2. 使用项目自有的 Developer ID Application 完成签名和公证，将公证票据装订到应用。上面的本地签名脚本仅适用于测试。首次正式安装需手动安装签名版。
3. 执行 `node apps/desktop/scripts/prepare-openmo-release.mjs "$APP_VERSION" arm64`，Intel 构建使用 `x64`。脚本核对身份、版本、架构、签名、公证和 Gatekeeper，生成只含根目录 `OpenMo.app` 的应用归档并输出摘要。脚本不联网发布。
4. 经发布负责人确认后，在上述仓库创建 `vX.Y.Z` 的正式 Release，并将其设为最新版本。附件名必须是 `OpenMo-X.Y.Z-darwin-arm64.zip` 或 `OpenMo-X.Y.Z-darwin-x64.zip`。核对 GitHub 返回的 `digest` 和 `size` 与打包输出一致，完善发布说明。
5. 用较旧的正式签名版验证检查、下载、重启、更换与数据保留。校验失败应保留原应用。手动恢复时使用受信任的签名包和事先备份的用户数据，避免让低版本打开已升级的数据。

自动更新只接受当前平台对应的附件。安装前再次核对 SHA-256、应用标识 `dev.openmo.desktop`、版本、架构、开发者团队与系统策略。GitHub 不可用或限流时保留当前版本。没有匹配的自动安装包时，可从「设置 → 关于」打开发布页。

## 帮助与反馈

从设置里的帮助页打开[使用文档](https://openmo.dev/docs)或[支持中心](https://openmo.dev/support)。输入 `/issue` 可在本机整理反馈，复制后到[反馈中心](https://openmo.dev/tickets)粘贴、提交并跟进。复制操作不会发送内容，也不会附上对话、截图或日志。请先移除密码、密钥与个人信息。

## 发布前检查

具体问题、处理顺序和验收方式见 [OpenMo 客户端适配计划](docs/OPENMO-PLAN.md)。

| 项目 | 当前行为与待办 |
| --- | --- |
| 视觉素材 | [首次引导](apps/desktop/src/renderer/features/first-run-guide/)、桌面图标、菜单栏、分享长图、安装背景和小组件空态已使用 OpenMo 标识。伙伴头像、动画与灵动岛皮肤仍需核对。 |
| 浏览器授权 | 部署网站端授权页和接口后，使用测试账号在正式域名验证允许、拒绝、超时和退出。 |
| 本机账号与用量 | 切换 OpenMo 账号会沿用本机任务和手动配置的密钥。共享设备应使用独立的系统用户。正式上线后需验证生产环境授权、模型请求扣费与充值到账。 |
| 插件与跨设备 | 本地插件可以使用。插件发布和分享、跨设备、远程控制等原云端功能需要独立服务。菜单栏的 Cindy AI 配额和 OpenMo 账号余额来自各自服务。 |
| 服务与反馈 | 启动端点和供应商目录随包提供。插件市场、引擎恢复、语音及部分资源仍依赖上游。发布前逐项复核托管和再分发条件。 |
| macOS | 本地脚本按组件签名，保留小组件和实时活动扩展的权限。公开发行需自有 Developer ID、签名与公证，验证自动更新和回滚。 |
| Windows | [远程桌面服务](apps/desktop/native/remote-desktop/windows-host/src/security.rs)和[签名工具](scripts/host-signing/windows.mts)仍校验上游可执行文件名。需要按构建身份适配并在 Windows 验证。 |
| Linux 和移动端 | [Linux 安装脚本](apps/desktop/resources/linux/)仍有上游下载地址、路径和链接协议。移动端和 HarmonyOS 尚未进行独立适配。 |

## 兼容性

- 本地模式沿用客户端现有的模型密钥存储、任务数据库和网络请求逻辑。本地 Claude 和 Codex 命令行登录及全局技能仍可能由多个客户端共享。「邮箱密码登录」使用独立的官网窗口。打开设置或侧栏个人菜单可查看余额、管理密钥或退出账号。
- 桌面版禁用上游使用统计、账号心跳、企业和插件用量上报、手动及自动日志上传。仍可打开本机日志目录。原作者署名、上游服务名、插件 ID、内部协议和已有文件扩展名保留原名，以便识别来源并维护兼容性。
