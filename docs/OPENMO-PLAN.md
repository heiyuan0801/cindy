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

## 2 · Mac 测试版已完成的改动

| 范围 | 当前行为 | 核验方法 |
| --- | --- | --- |
| 启动 | [启动配置](../apps/desktop/src/main/clientEndpointsService.ts)从包内读取，官网固定为 openmo.dev。两个区域共用本地清单，不拉取远程配置、镜像或旧缓存。联网检测使用 OpenMo 官网。 | 用空数据目录阻断外网启动。能打开登录页，无配置重试框。 |
| 模型与引擎 | [服务商目录](../apps/desktop/src/main/maker-host/createDesktopProviderService.ts)使用随包版本，保留自定义服务商。授权分组和手填密钥从对应渠道获取可用模型。启动不预取引擎更新，保留本地引擎和 Pi 缺失恢复。 | 核对启动请求与模型列表。测试手动添加、授权分组、切换账号、断网重启及缺失运行组件。 |
| 隐私 | 桌面版关闭 TapDB、SLS 上传、崩溃补传、企业用量上报、插件统计与原账号心跳。保留本机日志和性能录制。 | 带入历史同意设置、待补传标记及上传目标，确认不会重新开启上报。检查设置搜索与错误弹窗。 |
| 支持 | [帮助](../apps/desktop/src/renderer/components/settings/HelpSection.tsx)使用[支持中心](https://openmo.dev/support)与[文档](https://openmo.dev/docs)。`/issue` 在本机编辑，复制后由用户到[反馈中心](https://openmo.dev/tickets)提交。关闭上游代提、列表和 Star 请求。 | 检查账号和本地模式，确认不会附加日志、聊天或密钥。切换账号应关闭反馈弹窗。 |
| 外观 | 首次引导、Dock、菜单栏、DMG 背景、分享长图、隐私遮罩、小组件空态及部分弹窗换用 OpenMo 视觉。新用户不再看到旧角色壁纸选项，保留历史选择。 | 检查中英文与明暗主题，再在对应平台检查原生组件。 |
| 帮助 | [产品专属主题](../apps/desktop/help-knowledge/openmo/)覆盖账号、密钥、计费、反馈、更新和跨设备能力。保留可复用的操作说明和真实插件名。 | 检查帮助生成结果，以及模型助手发现的能力和操作入口。 |

### 0.2.2 适配范围

- [Mac 引擎清单](../apps/desktop/src/main/openmo-engines.json)随客户端发布，分开记录 Apple 芯片与 Intel 文件。[镜像准备工具](../apps/desktop/scripts/stage-openmo-engines.mjs)按清单验证文件。已在本地验证两个架构共 8 个归档。配置方式和未配置时的行为见[资源说明](../OPENMO.md#macos-引擎资源)。
- 默认灵动岛和实时活动显示 OpenMo 的工作、等待确认、完成状态。保留旧偏好值、其他角色、现有插件名和头像引用。内置 10 个伙伴包更新到 0.5.3，保留来源信息与文件完整性检查。既有用户内容无批量迁移。
- OpenMo 桌面构建的两个原生远程助手绑定独立的开发者签名身份。其他构建和独立守护进程沿用各自的身份规则。已加入[签名检查](../apps/desktop/scripts/openmo-signing.mjs)，无正式证书时只能测试本地签名版本。

## 3 · 公开发行前仍需处理

- 官网授权、充值和模型授权依赖[网站改动](https://github.com/heiyuan0801/sub2api-us/pull/18)。上线后验证新老账号、拒绝和取消、凭据撤销、切换账号、扣费与到账。本机任务和手填密钥会沿用，需隔离时使用不同的系统用户。
- 上线自有引擎镜像并验证独立下载，确认引擎缺失恢复、手动安装、插件市场、电脑控制、语音模型和动态壁纸各自的网络目标。逐项核对再分发条件、完整性校验、更新策略和自有托管。启动配置本地化无法替代这些服务。
- 继续核对可选头像、可选皮肤、旧用户已选素材、独立进程和系统通知。复核其余语言和辅助功能。
- [macOS 远程桌面调用方](../packages/remote-credentials-native/Sources/DesktopNativeCaller/DesktopNativeCaller.swift)已适配独立桌面身份，仍需使用正式签名验证同团队、异团队、资源被替换和父进程不匹配的行为。
- 复核 [Host 定时构建](../.github/workflows/host-release.yml)、签名、上传和版本回退流程。发布包需要正式开发者签名与公证。

## 4 · Windows、Linux 与其他客户端

- 已适配 Windows [安装卸载脚本](../apps/desktop/resources/installer.nsh)与目录提示、[远程桌面服务身份](../apps/desktop/native/remote-desktop/windows-host/src/security.rs)、[签名审计](../scripts/host-signing/windows.mts)以及 [OpenMo 更新器文案与标识](../apps/desktop/cindy-updater/)，并在 [GitHub Actions 发布流程](../.github/workflows/openmo-release.yml)接入 `win32-x64` 自动构建与冒烟测试。仍需在真实 Windows 机器验证首装、升级、卸载与（配置证书后的）Authenticode 签名。
- 已适配 Linux [`.deb` 构建信息](../apps/desktop/forge-linux.ts)、[安装识别](../apps/desktop/src/main/linuxInstallation.ts)、[用户目录安装与桌面注册脚本](../apps/desktop/resources/linux/)以及 [GitHub Actions 发布流程](../.github/workflows/openmo-release.yml)中的 `linux-x64` `.deb` 构建与 Xvfb 冒烟测试。应用内自动安装待完成独立升级实测后再开启，当前发现新版时引导前往 GitHub Releases 下载。
- 手机端、HarmonyOS、托管 Host 与跨设备云服务单独立项。先明确账号和协议边界，以兼容旧客户端和服务为验收条件。

## 保留的上游标识

保留开源许可证、作者与第三方归属。保留已有文件扩展名、插件 ID、工具名、协议名和旧数据识别规则。上游可选模型服务仍标为 Cindy AI，以区分 OpenMo 账号余额和计费。
