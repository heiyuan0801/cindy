# OpenMo Desktop

本目录是 [Cindy](https://github.com/makecindy/cindy) 的独立桌面客户端分支，基于上游提交 `1f878701`。沿用 Apache-2.0 许可证，变更说明见 [NOTICE](NOTICE)。OpenMo 提供模型 API。客户端不包含 Sub2API 后台，也不会修改网站、创建账号或自动创建密钥。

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

使用 Node.js 24、项目锁定的 pnpm 11、Git LFS 和 macOS 的 Xcode 命令行工具。首次构建需要联网下载 Electron、引擎和 Swift 依赖。

```sh
git lfs pull --include="apps/desktop/native/sqlite-vec/darwin-arm64/vec0.dylib"
pnpm install --frozen-lockfile
pnpm dev:desktop
```

在 Apple 芯片 Mac 上打包并运行隔离的启动检查。

```sh
NODE_ENV=production NODE_OPTIONS=--max-old-space-size=10240 CINDY_VITE_CONCURRENCY=1 pnpm --filter desktop package
codesign --force --deep --sign - --timestamp=none apps/desktop/out/OpenMo-darwin-arm64/OpenMo.app
node apps/desktop/scripts/smoke-packaged.mjs
```

默认产物为 `apps/desktop/out/OpenMo-darwin-arm64/OpenMo.app`。默认数据目录为 `~/Library/Application Support/OpenMo`。OpenMo 创建的 Git 工作树位于项目下的 `.openmo-worktrees`。主应用注册 `openmo://`，保留社区版本号 `0.0.0` 以免接收上游应用升级。引擎和插件仍可以从上游获取更新。

## 边界

- 本地模式沿用客户端现有的模型密钥存储、任务数据库和网络请求逻辑。本地 Claude 和 Codex 命令行登录及全局技能仍可能由多个客户端共享。「邮箱密码登录」使用独立的官网窗口。打开设置或侧栏个人菜单可查看余额、管理密钥或退出账号。网站账号不授予上游插件市场、跨设备和远程控制权限。
- 新 OpenMo 桌面配置默认关闭使用分析。原作者署名、上游服务、协议名、部分帮助内容保留原名称。手机端、云端账号回调、远程解锁及跨设备服务未做独立品牌适配。
- 本机构建用于验证。对外发布前需处理自有签名与公证、更新服务、隐私条款和第三方组件再分发条件。上游使用说明仍保留在仓库中。
