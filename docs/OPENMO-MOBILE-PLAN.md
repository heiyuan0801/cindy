# OpenMo 移动端与自建中继实施规划

iPhone 和 Android 共用 Expo 工程。手机通过 Device Link 连接在线电脑，查看会话、发送任务、处理审批和取回附件。电脑负责执行。官方中转固定为 `https://relay.openmo.dev`，保留自定义中转和手动邀请。两种线路均采用可信 v1 中转，服务端能接触转发内容。需要端到端加密时请单独部署并验证 Agent-Net。

## 官网更新后统一验收

| 范围 | 已接入 | 上线或联调前待办 |
| --- | --- | --- |
| 官网与中转 | 官网桌面登录、移动 OAuth、官方中转账号目录及旧配对兼容 | 合并并部署[官网 PR #22](https://github.com/heiyuan0801/sub2api-us/pull/22)，确认 Redis 支持 GETDEL。客户端需要含自动入网功能的新版本。 |
| 桌面和手机 | 官网登录、同账号发现、按账号隔离、自定义中转邀请和切回官方 | 验证首次登录、已登录冷启动、续期、断网恢复、退出和换号。用两个账号确认目录、指令和附件互不可见。先关远控确认拒绝，再开启验证任务和审批。 |
| 既有配对 | 保留已选的自定义线路，包括曾通过邀请配对的官方域名 | 分别验证重启和切回官方。设备须在同一线路才能互相发现。退出自定义线路前保留重新申请邀请的途径。 |
| iOS | 独立标识、浏览器登录、回调、设备接入、原生打包和 TestFlight 工作流 | 工作流尚未实跑。核对开发团队、能力与签名，完成原生归档、真机授权回跳和前后台恢复。JS 导出不能代替 IPA。 |
| Android | 独立 APK 工作流 | 生成新版 APK，核对签名、覆盖安装及数据保留。与 iOS 一起验证扫码、附件、网络切换。 |
| 账号和账单 | 移动端余额与账单页、官网明细接口 | 更新官网后对照实际扣款，检查切换账号、订阅标识和分页。Apple 绑定和注销流程已编写，仍需服务配置和隔离账号验收。 |
| 后台通知 | Android 可在无 Google 服务时直连。iOS 和 Android 的系统推送需单独配置。 | 先升级中转，再在无 Google 服务的 Android、启用 FCM 的 Android 和 iPhone 真机上分开验收。 |
| 通话和远程画面 | 本机听写、通过电脑的语音通话和手机远程桌面入口已接入 | 视频优先尝试直连。电脑默认不接受远程桌面。跨网视频转发需要单独部署和真机验收。 |

## 1. 端到端路径

| 角色 | 职责和信任边界 |
| --- | --- |
| openmo.dev | 账号、模型、余额、计费和中转票据。模型凭据留在执行端，手机不接收桌面密钥。 |
| 管理员工作站 | 生成根签名密钥并保留管理员凭证，批准或撤销设备。手动部署时使用 owner.mts，桌面和手机均为成员。未来可把管理接到桌面安全存储。 |
| relay.openmo.dev | 用户控制的独立域名。Nginx 443 转回环 47820，HTTPS REST、WSS 长连接和签名媒体 URL 共用同一主机。官方账号目录按官网用户 ID 在内存隔离，旧邀请配对保留独立的持久状态。 |
| 桌面 | 主进程 device-link/index.ts 负责连接、授权和调用路由。只接受已授权设备和现有 IPC 允许列表中的操作，任务、工具、文件及权限仍由电脑掌握。 |
| iOS / Android | apps/mobile/app/relay-join.tsx 和 src/device-link/ 负责加入、密钥保存、连接及前台恢复。显示目标电脑、当前网络方式、离线和撤销状态。 |

### 官方中转自动接入

1. 桌面和手机分别向官网 `POST /api/v1/relay/ticket`，提交各自的登录凭证、设备 ID 和设备公钥。移动登录须含 `devices` 权限。官网签发有效期 45 秒的一次性票据。
2. 客户端向官方中转 `POST /api/device-link/openmo/enroll` 提交票据。中转向官网 `POST /api/v1/relay/redeem` 兑换并复核登录状态，按官网确认的账号加入设备目录。中转不接收官网登录凭证。
3. 设备凭证有效期 5 分钟，正常约 3 分钟续期。设备私钥留在客户端。退出或切换线路时停止使用原凭证并尝试注销，离线未注销的凭证到期失效。中转重启后需重新入网。
4. 官方设备发现不依赖云聊天。登录不会开启电脑远控。官网或中转暂时不可用时重试，不自动切换到其他中转。

### 自定义中转邀请与远程调用

1. 桌面现有入口是设置中的 RelayServicePanel、主进程 selfHostedRelayRuntime.ts 与 selfHostedRelayDeploy.ts。可在电脑内启动，也可经 SSH 部署到 Linux。当前 SSH 流程传入 Agent-Net bootstrap，可能同时管理 systemd、TLS、Nginx 和 TURN。本文 Compose 方案独立运行 v1，勿在同一实例叠加两套管理方式。
2. 管理员请求 `POST /api/device-link/relay/admin/join-codes`，在本地组合一次性 code、根公钥、配对秘密和基地址。桌面粘贴、手机扫码或打开链接。客户端读取 `GET /api/device-link/relay/info`，检查协议 v1 与签名能力。移动端须已登录且有稳定 user.id 与 deviceId。
3. 客户端生成签名身份，向 `/api/device-link/relay/pair` 提交设备公钥、配对证明及 accountUserId。服务器比较 ownerUserId 字符串，**没有验证网站登录票据**。管理员应独立核对目标设备四位码及证明，签发成员证书。客户端用 x-cindy-relay-poll-token 长轮询请求 ID，验根公钥、设备 ID 和证书后保存设备凭证与签名种子。拒绝、过期和账号切换必须中断旧流程。
4. selfHostedRelay.ts 按账号将秘密写入设备安全存储，selfHostedRelayRouting.ts 切换 Device Link 地址。DeviceLinkContext.tsx 与桌面使用 `Authorization: CindyRelay <设备凭证>` 访问 REST 和所选中转的 `/api/device-link/ws`，通过 /relay/certs 刷新签名证书。hello、在线状态、调用应答和事件经 Hub 路由。撤销会断开连接，客户端应清掉旧身份及离线缓存。
5. 双方支持且网络允许时，经现有连接交换 direct-signal，移动 WebView 的 DirectLinkTransport 与 directRtcRuntime.ts 建立 WebRTC DataChannel，ICE 列表为空，适合同网直连。失败时继续经 WSS 传输允许的帧。直连仍依赖发现、配对与信令。断网、切后台与桌面睡眠都需要恢复或重新订阅，服务器不代为执行任务。
6. 附件可用 media/presign-put、presign-get 与 relay/blob 路径。签名 URL 属于临时访问凭据。TLS 和帧签名提供链路保护及身份验证，不能保证 v1 中继看不到内容。敏感场景要求端到端加密时，先部署并验证 Agent-Net，保留只允许加密连接的偏好。

### 服务边界与处理策略

| 能力 | 当前代码与 OpenMo 处理方式 |
| --- | --- |
| 单账号设备管理与转发 | packages/device-link-relay/src/{server,hub,pairing,store,media}.ts 提供审批、档案、在线状态、路由、撤销和临时媒体。CLI 不提供网站登录、模型推理或计费。多账号不能共用一个管理员身份。 |
| Agent-Net v2 | packages/agent-net-relay/src/{cli,server,gateway}.ts 另有 bootstrap、私网证书、/api/agent-net/join、/api/agent-net/ws、UDP 和租户能力。v1 CLI 未开启可选 /api/device-link/agent-net，二者不可互换。v1 邀请不带 agentNetCode。第二阶段部署双栈、分开数据目录并验证原生引擎、证书、撤销与防降级。跨账号共享还要兼容 issuer、JWKS 和账号授权。 |
| 身份与设备目录 | 桌面 openmoSession.desktop.ts 的加密授权文件仅用于网站和模型。桌面主进程从官网验证结果单独提取 profile.id，用于自建中继的 ownerUserId、accountUserId 和分账号配置目录。手机从 useAuth 读取相同 ID。自定义中转的云推荐依赖 chat.request，默认关闭，仍可通过邀请加入。 |
| 云功能与模型 | provider-shares 只返回空列表。共享任务媒体还会选择官方地址。首版不接云电脑、云聊天、共享任务与模型共享后端，保留桌面本地会话和 openmo.dev 模型服务。任何未适配服务显式不可用。 |
| APNs / FCM | 新版 v1 中转按平台开放任务推送。手机只向当前选中的中转注册。通知只显示通用状态，点击后校验账号、线路和本机身份，再向在线电脑读取任务。无凭据、权限不足或旧中转返回空响应时保留前台同步。 |
| 语音与桌面画面 | 手机听写选用本机 TinyASR。通话由同账号电脑使用实时语音模型，或使用语音识别、会话模型和语音合成。用户自行选择服务和承担相关费用。中转不提供语音模型。远程画面需 WebRTC、电脑授权、对应平台支持和跨网验证。 |
| 更新与统计 | expo-updates、EAS、原生 OTA、自建更新清单和 TapDB 均独立于 relay。首发嵌入 JS，关闭更新检查、下载、安装权限及远端配置回退。保留原生模块，阻断 xdt-tapdb 初始化和上游埋点出口，只保留本地脱敏诊断。后续若自建 OTA 需单独评审签名、runtimeVersion、灰度与回退。 |

## 2. 共用工程与身份改造

- 以 apps/mobile/package.json 的 Expo 58、React Native 0.88.1、Expo Router 为基础。在 app.config.js 分流，独立套用 app.json 的原生模块和本地化资源。应用名 OpenMo，独立 slug，Bundle ID 与 applicationId 均为 `dev.openmo.mobile`。已适配展示名、启动与登录标记、常用文案、权限说明和法律链接。上架前再核验单色图标、深浅色、系统通知、快捷方式、分享组件、帮助和隐私页面。保留开源声明和内部兼容标识。
- 当前地区配置仅有 cn/global/dev。CINDY_USE_LOCAL_REGION_CONFIG 只部分替换身份；EXPO_PUBLIC_XDT_OTA_SELFHOST 还要求 TapDB，global 要求 Google 参数。新增独立 OpenMo 构建配置，明确禁用未用插件与模块，构建时断言最终 Expo 配置、Android 合并清单、Info.plist、签名权限及归档内容。检查扩展 ID、App Groups、Keychain 和存储前缀。保留原生模块和扩展代码。按实际构建逐一核验 Watch、CarPlay、Widget、分享及通知扩展的签名与授权。
- 注册 `openmo://`，以 `openmo://relay/join` 为目标。packages/device-link/src/selfHostedRelay.ts 和管理工具已兼容 openmo、cindy、cindycn、cindydev。桌面内置邀请的 scheme、冷启动和热启动仍需两端联调。旧客户端保持原行为，不能全局替换协议字符串。首版登录回调为 openmo://auth，后续迁移到 openmo.dev 验证过的 HTTPS 回调，配 AASA 与 assetlinks.json、正确 Team ID 及 Android 发布证书指纹。拒绝非授权回调、跨域重定向、明文或意外中继地址。
- 移动登录使用系统浏览器、一次性授权码、PKCE 和 state。两端共享官网用户 ID，模型授权不会自动开启远控。退出、注销和切账号时先尝试取消推送，再断开中转、清理本地凭据与缓存。离线时可能无法撤销远端注册，自定义中转需由管理员核对。
- OpenMo 跳过 scripts/shared/client-endpoint-build-env.cjs 的地区值注入，移动 config/env.ts 读取内嵌端点，Metro 不打入上游地区和镜像清单。账号、模型与计费指向 https://openmo.dev，Device Link 仅使用确认过的自建域。禁止把账号 Bearer 发给中继或把设备凭证发给官网。抓包覆盖首次启动、登录、邀请、媒体、后台、退出和网络错误，确认没有上游域名回退、统计、推送或更新流量。

### OpenMo 构建参数

在仓库根执行 `OPENMO_MOBILE=1 pnpm --filter mobile exec expo config --type public`。原生预构建和 Metro 打包必须使用同一组变量。未设置此开关时沿用原有三种地区逻辑。OpenMo 仅复用 global 的内部 realm 类型，启动使用内嵌配置，禁用跨区清单、镜像和远程刷新。官方地址固定，用户可通过邀请选择独立 HTTPS 中转。网站登录凭证只发送给官网。

| 构建输入 | 默认行为及上线依赖 |
| --- | --- |
| OPENMO_MOBILE_VERSION、OPENMO_MOBILE_BUILD | 本地默认 app.json 版本和构建号 1。工作流使用输入版本或标签，构建号默认取各自的 github.run_number，也可手动传 build_number。 |
| OPENMO_RELAY_ORIGIN | 旧构建变量保留格式校验，不改变官方地址。自定义线路由用户在客户端选择。 |
| OPENMO_APPLE_SIGNIN | 默认 0。设 1 时添加 Apple 登录插件及签名能力，登录服务器配置另行准备。 |
| OPENMO_IOS_WIDGETS、OPENMO_IOS_SHARE_EXTENSION | 默认 0。按需添加小组件、接收分享扩展与对应 App Group。Android 文件分享回调独立保留。 |
| OPENMO_IOS_APS_ENV | 开启推送时可用 development 或 production。分发工作流固定 production。 |
| OPENMO_IOS_NOTIFICATION_EXTENSIONS | 默认 0。仅当 OPENMO_PUSH=1 时可额外打包通信通知和内容扩展。普通任务通知不需要这两项扩展。 |
| OPENMO_AGENT_NET | 默认 0。设 1 允许原生引擎；还需自建 v2 成员证书、用户偏好与双栈邀请，不对接上游公共 v2。 |
| OPENMO_IOS_PUSH、OPENMO_ANDROID_PUSH | GitHub 构建分别控制 APNs、FCM。只启用苹果推送时，设 OPENMO_IOS_PUSH=1、OPENMO_ANDROID_PUSH=0。安卓仍可独立使用直连通知。 |
| OPENMO_PUSH、OPENMO_GOOGLE_SERVICES_FILE | 各平台工作流未设置专用变量时沿用 OPENMO_PUSH，默认 0。工作流将最终值传给该平台的 OPENMO_PUSH。本地单平台构建也用 OPENMO_PUSH。Android 启用 FCM 需 Firebase 客户端配置，iOS 启用 APNs 需匹配推送权限及描述文件。中转另配发送凭据。 |
| OPENMO_VOICE、OPENMO_REMOTE_DESKTOP | 语音通话默认 1，仅控制通过电脑通话的通道。手机听写不调用官网托管语音。手机远程桌面入口默认 1。可用仓库变量 OPENMO_REMOTE_DESKTOP=0 关闭，iOS 和 Android 工作流均验证并传入设置。电脑的远程控制、远程桌面开关与系统授权仍由用户决定。 |
| 群聊 | OpenMo 客户端已停用建群、入群和群消息，旧版电脑提供的群聊也不会显示。保留个人伙伴会话。 |

布尔开关使用 0 或 1。iOS 工作流允许从 GitHub Variables 读取 Apple 登录、扩展和推送开关。配置中的 origin、版本和能力均可从客户端读取，不得包含秘密。iOS 沿用 ONNX 原生依赖但不注入上游私有 Pod 镜像。首包使用桌面现有 OpenMo 标记，后续需校验商店高清图标和各尺寸截图。未经适配的原生配置、旧协议和法律文本须在上架前逐项验收。

## 3. 构建与分发

在 `apps/mobile` 中执行 iOS 预构建后，先运行 `node scripts/openmo-ios.mjs prepare-pods`，再到 `ios` 目录执行 `pod install`。这一步与预构建使用相同的 OpenMo 环境变量。构建机优先从 ONNX Runtime 官方源获取两份固定版本的归档，下载失败时使用仓库已有的 HTTPS 备用源。只解压通过仓库固定 SHA-256 校验的文件，CocoaPods 读取生成目录内的本地依赖。下载地址不进入客户端运行配置。

手动触发移动端工作流时，选择 `ios_check_only` 可单独验证 iOS 未签名归档，不会触发 Android 构建、更新发行草稿或上传 TestFlight。

[Android](../.github/workflows/openmo-mobile-android.yml) 和 [iOS](../.github/workflows/openmo-mobile-ios.yml) 都可手动指定 X.Y.Z 版本，推送 openmo-mobile-vX.Y.Z 标签会触发两者。两端复用[版本和检查步骤](../.github/actions/openmo-mobile-prepare/action.yml)，按版本串行执行[发布步骤](../.github/workflows/openmo-mobile-publish.yml)。手动构建若需统一构建号，两个工作流填入相同的正整数，并确保高于已分发版本。重跑旧运行不会自动递增构建号。

默认写入草稿，分别上传 SHA256SUMS-android.txt 和 SHA256SUMS-ios.txt。只有同一提交的产物可以合入同一版本。已发布的同名文件不能覆盖。正式签名且手动选择 draft=false 时才可公开，含测试 APK 的草稿不可转公开。TestFlight 上传和 GitHub 公开发布分别控制。

### Android APK

1. [独立工作流](../.github/workflows/openmo-mobile-android.yml) 仅接受 openmo-mobile-vX.Y.Z 标签或手动版本 X.Y.Z，不响应 PR 和桌面标签。仓库管理员应保护标签及签名环境。Linux runner 固定 Node、pnpm、JDK、Android SDK/NDK 和 Rust 工具链，安装 cargo-ndk 与所选 ABI 的 Rust targets。核对 packages/agent-net-native/build-android.mjs，首包建议包含 arm64-v8a 和模拟器测试 ABI。
2. 锁文件安装，执行 mobile typecheck、test、test:smoke 和中继 interop。干净工作区按专用配置执行 Expo prebuild Android，显式递增 versionCode，保持 versionName 与标签一致。通过 Gradle release signingConfig 引用临时 keystore，运行 `./gradlew :app:assembleRelease`。密钥、别名与密码只由受保护环境注入，长期备份同一签名密钥，构建后清理临时文件。
3. 用 apksigner 验签并匹配生产指纹，用 aapt 检查包名和版本。真机验证新装、覆盖升级、拒绝通知、无 Google 服务、附件和网络切换。工作流只给发布作业 contents:write，上传版本化 APK 与 SHA256SUMS。标签触发及手动默认均为 Draft Release，仅手动显式 draft=false 且正式签名时可公开。不要在完成真机验收前公开。失败时停止分发，以更高 versionCode 同签名发布修复。
4. 启用 FCM 时，设置仓库变量 OPENMO_ANDROID_PUSH=1，使用 OPENMO_GOOGLE_SERVICES_JSON_BASE64 提供对应 dev.openmo.mobile 的 google-services.json。工作流临时写入 OPENMO_GOOGLE_SERVICES_FILE。仅使用 Firebase 客户端配置，服务账号私钥留在中转。验证 Android 通知权限、频道、令牌更新和无 GMS 时的前台同步。

签名 Secrets 为 `OPENMO_ANDROID_KEYSTORE_BASE64`、`OPENMO_ANDROID_KEYSTORE_PASSWORD`、`OPENMO_ANDROID_KEY_ALIAS`、`OPENMO_ANDROID_KEY_PASSWORD`。全部为空时用 Expo 模板测试签名构建 release 变体，文件名含 test 且强制草稿，不用于生产或覆盖正式版。缺少部分字段直接失败。正式签名在打包后比对证书 SHA-256。新旧签名类型不可混用同一版本。

### iOS TestFlight 与 App Store

默认只生成主应用 dev.openmo.mobile。[构建机软件清单](https://github.com/actions/runner-images/blob/main/images/macos/macos-15-arm64-Readme.md)对应 macos-15。工作流选择镜像中版本最高的稳定版 Xcode，可用 OPENMO_IOS_XCODE_PATH 指定已安装路径。使用 Node 24.21.0、预装的稳定版 CocoaPods 1.16 至 2.0 之前的版本，以及 Rust 真机和模拟器目标。先核对原生工程的标识、回调和权限，再归档，正式签名后解包校验每个目标。

1. 选择 signing_mode。auto 在四项签名配置全部为空时只验证未签名归档。release 强制正式签名。unsigned-check 始终只做未签名归档。签名配置缺项会中止。未签名归档不输出 IPA，不执行发布。
2. 在受控环境设置 OPENMO_IOS_TEAM_ID、OPENMO_IOS_CERT_P12_BASE64、OPENMO_IOS_CERT_PASSWORD 和 OPENMO_IOS_PROVISIONING_PROFILES_JSON。证书须为含配套私钥的 Apple Distribution P12。描述文件配置为 JSON 对象，键为每个目标的完整 Bundle ID，值为对应 App Store 分发描述文件的 Base64。只包含启用的目标。临时钥匙串和安装的描述文件由归档脚本退出时清理。
3. 在 App Store Connect 创建对应的应用记录。仅手动选择 upload_testflight=true 时需要 OPENMO_ASC_KEY_ID、OPENMO_ASC_ISSUER_ID、OPENMO_ASC_PRIVATE_KEY_P8_BASE64。工作流只上传经过校验的 IPA，不提交商店审核或自动分配外部测试人员。

| 可选开关 | 主应用以外的描述文件 Bundle ID | 配套能力 |
| --- | --- | --- |
| OPENMO_IOS_WIDGETS | dev.openmo.mobile.OpenMoHomeWidgets | 与主应用共用 group.dev.openmo.mobile |
| OPENMO_IOS_SHARE_EXTENSION | dev.openmo.mobile.expo-sharing-extension | 与主应用共用 group.dev.openmo.mobile |
| OPENMO_IOS_PUSH | 无 | 主应用开通推送，使用包含相应权限的主应用描述文件。APNs 私钥仅配置在中转，不用于签名或上传 TestFlight。 |
| OPENMO_IOS_NOTIFICATION_EXTENSIONS | dev.openmo.mobile.OpenMoNotificationService 和 dev.openmo.mobile.OpenMoNotificationContent | 需同时开启 OPENMO_PUSH，主应用另需通信通知授权。通知服务和主应用使用相同的通知钥匙串访问组。首版保留关闭。 |

### 上架前另行完成

1. 如启用 Sign in with Apple，开通对应能力，Web 流程另配 Services ID 与回调。服务端校验 Apple 身份、nonce、受众、签发方和有效期，按稳定标识绑定 OpenMo，处理隐藏邮箱与重复绑定。第三方登录上线前核对 [Apple 4.8](https://developer.apple.com/app-store/review/guidelines/)。设置里提供删除账号入口、二次确认、处理状态和留存说明，后端删除关联数据并撤销 Apple 授权，双端均验证旧会话失效。参考 [Apple 账号删除说明](https://developer.apple.com/support/offering-account-deletion-in-your-app/)。
2. 开启推送时更新 App ID、描述文件及 entitlements，验证开发沙盒和 TestFlight 生产环境。APNs 签名密钥仅存服务端，以 Team ID、Key ID 和正确 topic 发送。测试拒权、轮换、失效、注销、冷启动和通知跳转。关闭推送时移除无用后台模式。
3. 先 TestFlight 内测，再提交外部 Beta 审核、收集崩溃和网络证据。上架前准备 iPhone/iPad 截图、隐私政策与支持页、数据收集及 SDK 隐私清单、年龄分级、加密出口问题、审核账号、常在线隔离电脑和配对演示。按 [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) 核对 2.5.2 动态代码、3.1 数字购买、4.2 独立价值、4.2.7 特定软件镜像的局域网限制及 5.1 隐私。首版采用原生任务界面，暂不开放跨网软件镜像或站外充值入口。提交前复核目标地区规则，审核通过后分阶段发布。

## 4. 网站接口与后续能力

以下接口基址为 `https://openmo.dev`。保留桌面 #18 既有授权与模型范围，不赋予移动端桌面模型密钥。OpenMo 模式已通过 AuthContext 接入下述授权码、刷新、撤销和资料查询契约。移动端不采集密码。桌面现有 /api/v1/auth/desktop/{start,exchange,me,logout} 与网站窗口 /api/v1/auth/me 并非移动 OAuth 接口，网站 PR 合并后还要真机联调。

### 统一身份与授权码

- 注册两个公共客户端 openmo-ios、openmo-android，回调精确匹配 `openmo://auth`。生产优先迁移已验证域名的回调，单独登记并同步客户端。禁止通配、二次跳转和客户端内置 secret。系统浏览器打开授权页，移动端保存随机 state 和 PKCE verifier，按一次登录事务隔离，只保存在内存，五分钟超时，取消或重启后重新授权。
- `GET /oauth/authorize` 传 response_type=code、client_id、redirect_uri、state、code_challenge_method=S256、code_challenge 和 scope。建议仅请求 profile、offline_access、devices 与 billing:read。网站完成登录与确认后回调 code、state，拒绝时返回 error=access_denied、state。校验失败的回调地址不跳转。应用先校验回调和 state，再换票。授权码建议 60 秒有效、一次使用，绑定客户端、回调、用户与 challenge。
- `POST /oauth/token` 使用 application/x-www-form-urlencoded。换票传 grant_type=authorization_code、code、code_verifier、client_id、redirect_uri 和安装级 device_id。成功返回 JSON，字段为 token_type=Bearer、access_token、expires_in（建议 900 秒）、refresh_token、refresh_expires_in、scope、session_id 与 user。设置 Cache-Control: no-store，不在 URL 或日志记录票据。
- `GET /api/v1/mobile/me` 使用 Bearer，返回 JSON 顶层字段 user，含 id、sub、username、email（可空）、balance（可空）、currency 和 account_status。id 与 sub 必须相同，取自网站永久账号主键，按无前导零十进制字符串输出，符合桌面 openMoProfile 的 1–20 位正整数约束。不得转换成 JS number。登录和刷新都返回相同结构的 user，account_status 必须为 active，username 与 email 至少一项非空。映射到 auth.user.id、桌面中继账号、ownerUserId 与 v2 subject。Apple 邮件别名、邮箱更改、设备重装不改变该 ID，不复用注销 ID。设备 ID 单独生成，不能作为用户凭据。
- `GET /api/v1/mobile/billing/summary` 仅限 billing:read，返回 balance、currency 和 updated_at，明确金额单位与精度。账户余额与模型代理授权分开校验。无充值、购买或自动签发模型 Key 的副作用。

### 移动账单

手机通过官网凭证只读查询，既不接收桌面模型密钥，也不向中转查询账单。设置页读取余额摘要，明细页使用 `GET /api/v1/mobile/billing/records?page=1&page_size=20&days=30`。官网按当前登录用户和 `billing:read` 权限过滤，只接受页号 1 至 1000、每页 1 至 50 条、范围 1 至 90 天。按时间和记录 ID 倒序，返回本页记录与 has_more。今日累计暂不可用时显示占位符，不替换成零。

明细页可选 7、30、90 天，列出请求模型、输入输出、缓存读写、原价、倍率和实际费用。订阅用量独立标识，不作为余额扣款。官网未提供明细时保留可读取的余额。登录失效、切换账号、退出和离开设置时清理内存数据。验收时分别核对空账单、零费用、微额扣费、换号期间迟到响应和重试。

### 生命周期、Apple 与注销

- 刷新时使用 `POST /oauth/token`，提交 refresh_token、client_id、device_id。旧刷新令牌不能复用。退出使用 `POST /oauth/revoke`，清理本地凭证、缓存和连接。
- 账号页读取 `GET /api/v1/mobile/account`。官网先应用 290_mobile_account_controls.sql。Apple 绑定默认关闭。iOS 包设置 OPENMO_APPLE_SIGNIN=1，官网通过受保护的配置提供 MOBILE_APPLE_ENABLED、MOBILE_APPLE_TEAM_ID、MOBILE_APPLE_KEY_ID、MOBILE_APPLE_CLIENT_ID（dev.openmo.mobile）、MOBILE_APPLE_PRIVATE_KEY_PEM 和稳定的 TOTP_ENCRYPTION_KEY。登录密钥、推送密钥、分发证书和 App Store Connect 密钥分别管理。
- 绑定走 `/api/v1/mobile/apple/challenge` 和 `/api/v1/mobile/apple/bind`。一次性挑战限同一账号、客户端和登录会话，有效期 5 分钟。官网按 [Apple 身份验证流程](https://developer.apple.com/documentation/signinwithapple/verifying-a-user) 检查身份令牌、随机数及换码结果，按 Apple 主体绑定，不用邮箱合并。撤销材料加密保存，不进入账号详情或导出。解绑走 `/api/v1/mobile/apple/unbind`，先确认仍有其他登录方式。该功能用于关联现有官网账号。
- 手机注销从 `POST /api/v1/mobile/account/deletion/start` 开始，系统浏览器打开官网授权页。官网在 `POST /api/v1/mobile/account/deletion/reauth` 核对同一账号、本地密码或最近一次交互登录，启用双重验证时还需要动态码。网页只签发一次性注销凭证。用户回到手机再次确认，才提交带 Idempotency-Key 的 `POST /api/v1/mobile/account/deletion`。
- 管理员和仍拥有多人团队的用户不可自行注销。注销事务清理身份、禁用密钥和账号，记录回执。账单、防滥用等记录可能保留。自行维护的中转成员和本机备份需单独清理。若 [Apple 授权撤销](https://developer.apple.com/documentation/signinwithapplerestapi/revoke-tokens) 未完成，回执提示手动操作。
- 手机在设备安全存储中保留回执，重新登录时清除。24 小时内可用回执专用的 Bearer 凭证查询 `GET /api/v1/mobile/account/deletion/{request_id}`，原登录凭证不能查询。验证注销流程须使用隔离的测试账号。

### 手机查看和控制电脑画面

1. 在手机和电脑上登录同一个 OpenMo 账号并选择同一中转。电脑保持在线。共享任务、模型邀请、访客连接和共享的中转线路均不提供桌面控制权。
2. 在电脑的「设置 → 远程连接」开启同账号远程控制和「允许远程桌面」。只看任务和发消息无需开启桌面画面。macOS 还需要屏幕录制权限，控制键鼠需要辅助功能权限。Windows 锁屏控制需单独安装和授权服务。Linux 可能需要在电脑上确认桌面门户请求并保持会话解锁。
3. 在手机的设备列表选择这台电脑，打开「远程桌面」。初次测试建议两端连同一 Wi-Fi。连接后在显示设置选择线路。当前中转无法提供视频转发时，手机会提示改用能直连的网络。视频失败时可视电脑能力回退到截图模式，截图经受信任的中转传输。仅使用自己信任的服务器。
4. 结束时点「断开连接」。在电脑关闭任一开关或撤销手机授权后，核对旧会话不能继续看画面或发送键鼠操作。切换账号或中转后重新选择设备。当前 OpenMo 暂不开放手机保存电脑密码自动解锁，也不通过普通中转同步剪贴板。
5. 跨网受限时由管理员按[配对视频转发说明](../deploy/openmo-relay/README.md#可选的远程桌面视频转发)配置 TURN。启用前后分别在同一 Wi-Fi、不同网络及蜂窝数据下验证。检查后台切换、设备离线、收回系统权限、结束控制和切换账号。测试证据不含用户画面、凭证、剪贴板或 ICE 地址。

### 后台任务通知与验收

客户端、中转和官网分别配置。官网 PR #22 提供入网票据。账单、账号管理和注销清理还需单独合入官网改动并应用数据库迁移。中转按[推送配置](../deploy/openmo-relay/README.md#可选的后台任务通知)启用所需平台。手机用户需要在设置中开启通知并授予系统权限。

1. 分开验证系统推送和 [Android 直连](../deploy/openmo-relay/README.md#android-直连通知)。未配 Firebase 或没有 Google 服务的安卓设备上，应先打开通知。自动模式应显示常驻通知，收到中转连接确认后才显示已连接。拒绝通知权限、手动关闭直连或连接旧中转时，前台任务仍应正常。恢复系统推送时，确认自动模式停止直连。
2. 使用已启用远控并保持在线的桌面端。让同一账号的手机锁屏超过五分钟，分别触发任务完成、失败和需要回复。确认通知无对话正文、文件名和命令，点击后能在恢复连接时定位对应任务。再核对前台在线时不重复投递。
3. 使用两个账号及官方、自定义两条线路验证通知隔离。切换后点击旧通知不能跳转到新账号的任务。覆盖推送令牌轮换、撤销设备、退出、清除权限和中转重启。
4. 最后用隔离账号验证注销。检查官网能清理该账号在官方中转的全部注册，其他账号不受影响。模拟清理失败时核对官网注销仍生效，另行核对自定义中转。系统已接收的通知可能延迟出现。

## 5. 完整部署与里程碑

首台主机按服务分进程或容器。TLS 入口按路径把 /api/device-link/ 与 /api/agent-net/ 转到各自的回环监听器。TURN 需要独立媒体入口与防火墙规则，或使用仓库已有配套 ingress；不能把普通 HTTP location 当作 TURN。推送网关只接受鉴权的投递事件，APNs 和 FCM 密钥只在服务端，失败限次重试并清理失效令牌。语音网关鉴权、限额、签发短期会话，隔离音频与诊断日志。扩容优先拆出 TURN、语音与推送，按租户路由有状态中继，v1 不共享状态文件多写。v2 扩容前验证集群路由、撤销传播、离线重连和流量预算。

| 阶段 | 开启条件与退出标准 |
| --- | --- |
| Phase 1 独立构建和 v1 | 部署[单机包](../deploy/openmo-relay/README.md)，按上文网站契约完成两端身份接入和移动独立签名。验证 HTTPS、WSS 101、未授权 401、过期邀请、错账号、撤销、重启。Android APK 和 iOS 开发包分别与真实桌面完成 Wi-Fi 直连、蜂窝中转、前台恢复、任务、指令、审批及大于 1 MiB 的附件往返。自动化 interop 仅代表传输层。 |
| Phase 2 加密、多租户与分发 | 在独立数据目录启动 agent-net-relay，初始化私网和共享授权，v1 与 v2 邀请并行验证。测试旧设备兼容、强制加密、防跨租户访问、证书撤销。v1 任务通知可提前独立验收，v2 推送另行接入。进入 Android 正式签名内测及 iOS TestFlight。 |
| Phase 3 语音、远程桌面与正式分发 | 配置个人语音模型及 TURN，验证对称 NAT、移动网络切换、音频权限、弱网恢复、远程输入授权与停止。按审核地区核对镜像和计费规则，完成 iOS 上架及 Android 稳定版本分发。与 Cindy 的云目录、聊天、共享和更新能力逐项做接口与体验验收，未通过时独立关闭对应入口，不回退上游。 |
