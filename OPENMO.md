# OpenMo Desktop

[OpenMo Desktop](https://github.com/heiyuan0801/cindy/tree/feat/openmo-desktop) 是 [Cindy](https://github.com/makecindy/cindy) 的独立桌面客户端分支，基于上游提交 `35bbfc46`。沿用 Apache-2.0 许可证，变更说明见 [NOTICE](NOTICE)。OpenMo 提供模型 API。客户端不包含 Sub2API 后台，也不会自动创建账号或密钥。

## 浏览器授权

网站改动见 [sub2api-us #18](https://github.com/heiyuan0801/sub2api-us/pull/18)。只有网站前后端同时上线后，正式域名才能生成有效链接。未上线时，使用「邮箱密码登录」或「进入本地模式」。

1. 打开 OpenMo。首次使用如提示选择引擎目录，可以使用默认目录。阅读启动页条款，选择「浏览器一键登录」，客户端会打开默认浏览器。选择「复制授权链接」则只复制链接，粘贴到自己常用的浏览器即可。两种方式均需保持桌面应用运行。
2. 在 openmo.dev 登录，确认账号和电脑端的核对码。仅对本人发起、两处核对码相同的请求点击「允许登录」。链接有效期为 5 分钟，请勿分享。
3. 授权通过后，客户端会自动回到前台并显示账号。拒绝、超时或关闭客户端后可以重新申请。已经进入本地模式的用户也可从侧栏个人菜单或设置中的账号卡片发起授权。
4. 浏览器授权生成独立的 30 天桌面凭据，使用系统安全存储加密。它只允许读取用户 ID、昵称、邮箱和余额，不会获取网站密码或自动创建、读取模型密钥。客户端退出登录时清理本机凭据并尝试撤销当前会话，不会退出外部浏览器。公共电脑上还应在网页端退出。切换账号不会自动切换本地任务或移除先前配置的模型密钥。

## 连接模型

1. 首次调用引擎可能需要下载运行组件。桌面账号授权与模型调用使用的 API Key 分开管理。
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
NODE_ENV=production NODE_OPTIONS=--max-old-space-size=10240 CINDY_VITE_CONCURRENCY=1 pnpm --filter desktop package
node apps/desktop/scripts/sign-openmo-local.mjs
node apps/desktop/scripts/smoke-packaged.mjs
```

默认产物为 `apps/desktop/out/OpenMo-darwin-arm64/OpenMo.app`。默认数据目录为 `~/Library/Application Support/OpenMo`。OpenMo 创建的 Git 工作树位于项目下的 `.openmo-worktrees`。主应用注册 `openmo://`，保留社区版本号 `0.0.0` 以免接收上游应用升级。引擎和插件仍可以从上游获取更新。

## 发布前检查

| 项目 | 当前行为与待办 |
| --- | --- |
| 视觉素材 | 桌面图标和主界面已使用 OpenMo 标识。[首次引导](apps/desktop/src/renderer/features/first-run-guide/)仍使用上游黑猫角色，上线前需确认素材授权或换成自有形象。 |
| 浏览器授权 | 部署网站端授权页和接口后，使用测试账号在正式域名验证允许、拒绝、超时和退出。 |
| 本机账号与用量 | 账号卡片在登录和恢复时读取余额。切换 OpenMo 账号会沿用本机任务和模型密钥。共享设备应使用独立的系统用户，切换付费账号时需核对模型密钥。 |
| 插件与跨设备 | 本地插件可以使用。插件发布和分享、跨设备、远程控制等原云端功能需要独立服务。菜单栏的 Cindy AI 配额和 OpenMo 账号余额来自各自服务。 |
| 服务与反馈 | [端点配置](config/endpoint.global.json)、插件市场、引擎和语音资源仍依赖上游。[反馈服务](apps/desktop/src/main/github-issue/index.ts)与[问题列表](apps/desktop/src/renderer/features/issue-tracker/IssueTrackerFeatureLayout.tsx)仍指向上游。公开发行前需确定支持渠道、资源托管、隐私条款与组件再分发条件。 |
| macOS | 本地脚本按组件签名，保留小组件和实时活动扩展的权限。公开发行需自有 Developer ID、签名与公证，验证自动更新和回滚。 |
| Windows | [远程桌面服务](apps/desktop/native/remote-desktop/windows-host/src/security.rs)和[签名工具](scripts/host-signing/windows.mts)仍校验上游可执行文件名。需要按构建身份适配并在 Windows 验证。 |
| Linux 和移动端 | [Linux 安装脚本](apps/desktop/resources/linux/)仍有上游下载地址、路径和链接协议。移动端和 HarmonyOS 尚未进行独立适配。 |

## 兼容性

- 本地模式沿用客户端现有的模型密钥存储、任务数据库和网络请求逻辑。本地 Claude 和 Codex 命令行登录及全局技能仍可能由多个客户端共享。「邮箱密码登录」使用独立的官网窗口。打开设置或侧栏个人菜单可查看余额、管理密钥或退出账号。
- 新 OpenMo 桌面配置默认关闭使用分析。原作者署名、上游服务名、插件 ID、内部协议和已有文件扩展名保留原名，以便识别来源并维护兼容性。
