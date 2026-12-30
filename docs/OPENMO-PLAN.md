# OpenMo 桌面版适配计划

2026-12-30 · Gemini Neon 协同审查，按当前分支的实际执行路径复核。目标仓库为 [heiyuan0801/cindy](https://github.com/heiyuan0801/cindy)，官网为 [openmo.dev](https://openmo.dev)。

## 1 · 主程序更新

已接入本仓库的稳定版 Releases。版本检查、手动下载、更新说明和自动安装都使用 OpenMo 的来源。Beta 恢复和旧的本地补丁不会触发上游应用覆盖。客户端模型引擎、插件与语音组件有自己的下载机制。

| 类型 | 验收要求 |
| --- | --- |
| 本地开发 | 未设置版本时使用 `0.0.0`。无版本构建不触发更新。 |
| 有版本号的测试包 | 在无正式发布、离线、限流、预发布、相同版本、低版本和异常附件下均不自动替换。发现更高正式版时可打开本仓库的下载页。 |
| 正式 macOS | 核对 GitHub 来源、归档名、SHA-256、大小、应用标识、架构、两个版本字段、开发者团队和系统策略。已提供[打包说明](../OPENMO.md#主程序更新)和[发布包检查脚本](../apps/desktop/scripts/prepare-openmo-release.mjs)。 |
| 仍需正式验收 | 在两台隔离测试机上用同一团队签名并公证的前后两个版本走完整升级，验证旧版退出、空闲重启、失败保护、用户数据、原有插件和账号。现有测试没有覆盖真实线上升级。 |

## 2 · 公开 Mac 版前优先处理

先确认每个外部服务的归属和用户授权，随后替换可见入口和素材。以下是待办事项。

| 范围 | 发现和处理方法 | 验收 |
| --- | --- | --- |
| 启动与组件下载 | [启动配置](../apps/desktop/src/main/clientEndpointsService.ts)仍会读取[上游端点](../config/endpoint.global.json)。梳理启动所需、可选和可移除的服务，准备自有配置和离线回退。独立验证每种资源的来源与完整性。 | 在全新配置及上游不可达的环境启动，实测登录、聊天和引擎准备，记录实际请求域名。 |
| 统计与日志 | [使用分析](../apps/desktop/src/main/analyticsPreferenceStoreCore.ts)默认关闭。用户主动启用后仍存在[上游 TapDB 配置](../apps/desktop/src/renderer/analytics/tapdbClient.ts)。在有自有接收端和清晰说明前，关闭上游上报入口，核对历史偏好与日志上传路径。 | 分别测试默认、开启、关闭和旧配置迁移。核对日志不含密钥、浏览器授权链接和个人资料。 |
| 反馈与社区 | [问题追踪](../apps/desktop/src/renderer/features/issue-tracker/IssueTrackerFeatureLayout.tsx)、[帮助](../apps/desktop/src/renderer/components/settings/HelpSection.tsx)和[日志支持](../apps/desktop/src/renderer/components/log-support/LogSupportActions.tsx)仍有上游入口。审查时自有仓库未启用 Issues。先确定正式支持渠道，再改跳转和提交目标。 | 从本地模式、已登录账号和报错提示分别测试。确认用户点击后进入正确服务，且不会自动公开诊断信息。 |
| 账号与消费 | 官网授权、充值和模型授权依赖[网站改动](https://github.com/heiyuan0801/sub2api-us/pull/18)。本机任务和手填密钥仍在本地配置中共享。 | 网站上线后验证新老账号、跨账号切换、拒绝授权、撤销、扣费与到账。共享电脑应使用不同系统用户。 |
| 应用形象 | [Dock 图标选项](../apps/desktop/src/renderer/components/settings/DockIconPicker.tsx)与 [DMG 资源](../apps/desktop/resources/dmg/)仍有上游素材。[菜单栏标题](../apps/desktop/native/menubar/macos-menubar-helper.swift)已显示 OpenMo，资源目录仍保留旧图。先确认哪些会打进安装包，再替换。 | 用干净账户安装，逐一检查菜单栏、访达、外观设置、Dock、安装窗口和小组件。 |
| 帮助内容 | [内置知识库](../apps/desktop/help-knowledge/)仍大量描述上游账号和服务。优先改登录、模型、余额、反馈、升级和远程能力说明，再重新生成帮助索引。 | 在新会话询问登录、额度与更新，核对回复、链接和实际应用一致。 |
| 远程桌面 | [macOS 原生调用方](../packages/remote-credentials-native/Sources/DesktopNativeCaller/DesktopNativeCaller.swift)仍绑定上游身份。应按构建绑定 OpenMo 的签名和守护进程身份，保留拒绝不可信调用方的检查。 | 使用正式签名验证授权、锁屏、撤销和跨应用隔离。未完成前保持功能边界提示。 |

## 3 · 品牌一致性和辅助功能

- 盘点[首次引导](../apps/desktop/src/renderer/features/first-run-guide/)、[对话分享](../apps/desktop/src/renderer/components/chat/ShareSelectionBar.tsx)、壁纸、角色、灵动岛、隐私遮罩和小组件。换用已确认可分发的 OpenMo 资产，核对中英文、深浅主题及多尺寸显示。
- 复核 13 种语言、系统通知、OAuth 回调页、连通性探针、帮助链接和后台进程的品牌配置。主聊天已经按构建注入助手身份，重点验证辅助模型和独立进程，避免对工具标识做全局替换。
- [原仓库 Star 入口](../apps/desktop/src/main/git-context/githubStar.ts)仍在，当前依赖上游云账号状态。迁移前核对触发条件，保留用户主动选择。盘点 [Host 定时构建](../.github/workflows/host-release.yml)与旧上传流程，按实际启用的平台和发布策略决定是否保留。

## 4 · Windows、Linux 与其他客户端

- Windows 要配套修改[安装卸载脚本](../apps/desktop/resources/installer.nsh)、签名工具、远程服务身份和[更新器](../apps/desktop/cindy-updater/)。验证 Authenticode、路径、进程、快捷方式和失败恢复，确保可与原版并存。
- Linux 要先改[安装脚本](../apps/desktop/resources/linux/)、包名、协议和启动路径，分别验证系统安装和用户目录安装。完成独立验签和升级测试后再启用应用内安装。
- 手机端、HarmonyOS、托管 Host 与跨设备云服务单独立项。先明确账号和协议边界，以兼容旧客户端和服务为验收条件。

## 保留的上游标识

保留开源许可证、作者与第三方归属。保留已有文件扩展名、插件 ID、工具名、协议名和旧数据识别规则。上游可选模型服务仍标为 Cindy AI，以区分 OpenMo 账号余额和计费。
