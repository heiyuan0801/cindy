# OpenMo 移动端与自建中继实施规划

目标是用 iPhone 或 Android 手机连接自己的在线电脑，查看会话、发送任务、处理审批和取回附件。两端共用 Expo 工程，桌面负责执行，用户自己的 Linux 主机负责中转。目标与 Cindy 完整移动能力对齐。已确认先用可信单账号 Device Link v1、自建 Linux 服务器及统一的 openmo.dev 用户 ID，验证前台看任务、发指令、审批和附件。Agent-Net v2、推送、语音和远程桌面保留原生实现与显式开关，按服务就绪进度开启。禁止回退到上游私有服务。

**先决条件**　仅部署中继能验证传输层。当前 OpenMo 网站授权与上游移动登录没有共同的 Device Link 会话。发布前必须完成桌面及移动端身份适配，并实测两端同一账号。不能把官网授权成功、HTTP 200 或自动化互操作通过当成 OpenMo 真机已连通。

基线为 heiyuan0801/cindy 的 168eb03b。已对照上游 origin/main ecd2be20，Device Link 中继源码一致。上游另有移动前后台恢复和 Agent-Net 数据报调整，将来合并需回归，本文没有迁移这些改动。第一阶段文件见[单机部署手册](../deploy/openmo-relay/README.md)。本轮已加入独立构建配置、服务开关、端点隔离、邀请链接兼容和 Android 构建工作流。手机官网账号登录和桌面中继 ID 映射已按第 4 节接入，网站接口、真机联调、服务器部署和正式分发尚未完成。

## 1. 端到端路径

| 角色 | 职责和信任边界 |
| --- | --- |
| openmo.dev | 账号、模型、余额及计费。后续补齐移动登录、撤销与注销。模型凭据留在执行端，手机不接收桌面密钥。 |
| 管理员工作站 | 生成根签名密钥并保留管理员凭证，批准或撤销设备。手动部署时使用 owner.mts，桌面和手机均为成员。未来可把管理接到桌面安全存储。 |
| relay.openmo.dev | 用户控制的独立域名。Nginx 443 转回环 47820，HTTPS REST、WSS 长连接和签名媒体 URL 共用同一主机。一个状态目录绑定一个账号及管理员。 |
| 桌面 | 主进程 device-link/index.ts 负责连接、授权和调用路由。只接受已授权设备和现有 IPC 允许列表中的操作，任务、工具、文件及权限仍由电脑掌握。 |
| iOS / Android | apps/mobile/app/relay-join.tsx 和 src/device-link/ 负责加入、密钥保存、连接及前台恢复。显示目标电脑、当前网络方式、离线和撤销状态。 |

### 从邀请到远程调用

1. 桌面现有入口是设置中的 RelayServicePanel、主进程 selfHostedRelayRuntime.ts 与 selfHostedRelayDeploy.ts。可在电脑内启动，也可经 SSH 部署到 Linux。当前 SSH 流程传入 Agent-Net bootstrap，可能同时管理 systemd、TLS、Nginx 和 TURN。本文 Compose 方案独立运行 v1，勿在同一实例叠加两套管理方式。
2. 管理员请求 `POST /api/device-link/relay/admin/join-codes`，在本地组合一次性 code、根公钥、配对秘密和基地址。桌面粘贴、手机扫码或打开链接。客户端读取 `GET /api/device-link/relay/info`，检查协议 v1 与签名能力。移动端须已登录且有稳定 user.id 与 deviceId。
3. 客户端生成签名身份，向 `/api/device-link/relay/pair` 提交设备公钥、配对证明及 accountUserId。服务器比较 ownerUserId 字符串，**没有验证网站登录票据**。管理员应独立核对目标设备四位码及证明，签发成员证书。客户端用 x-cindy-relay-poll-token 长轮询请求 ID，验根公钥、设备 ID 和证书后保存设备凭证与签名种子。拒绝、过期和账号切换必须中断旧流程。
4. selfHostedRelay.ts 按账号将秘密写入设备安全存储，selfHostedRelayRouting.ts 切换 Device Link 地址。DeviceLinkContext.tsx 与桌面使用 `Authorization: CindyRelay <设备凭证>` 访问 REST 和 `wss://relay.openmo.dev/api/device-link/ws`，通过 /relay/certs 刷新签名证书。hello、在线状态、调用应答和事件经 Hub 路由。撤销会断开连接，客户端应清掉旧身份及离线缓存。
5. 双方支持且网络允许时，经现有连接交换 direct-signal，移动 WebView 的 DirectLinkTransport 与 directRtcRuntime.ts 建立 WebRTC DataChannel，ICE 列表为空，适合同网直连。失败时继续经 WSS 传输允许的帧。直连仍依赖发现、配对与信令。断网、切后台与桌面睡眠都需要恢复或重新订阅，服务器不代为执行任务。
6. 附件可用 media/presign-put、presign-get 与 relay/blob 路径。签名 URL 属于临时访问凭据。TLS 和帧签名提供链路保护及身份验证，不能保证 v1 中继看不到内容。敏感场景要求端到端加密时，先部署并验证 Agent-Net，保留只允许加密连接的偏好。

### 服务边界与处理策略

| 能力 | 当前代码与 OpenMo 处理方式 |
| --- | --- |
| 单账号设备管理与转发 | packages/device-link-relay/src/{server,hub,pairing,store,media}.ts 提供审批、档案、在线状态、路由、撤销和临时媒体。CLI 不提供网站登录、模型推理或计费。多账号不能共用一个管理员身份。 |
| Agent-Net v2 | packages/agent-net-relay/src/{cli,server,gateway}.ts 另有 bootstrap、私网证书、/api/agent-net/join、/api/agent-net/ws、UDP 和租户能力。v1 CLI 未开启可选 /api/device-link/agent-net，二者不可互换。v1 邀请不带 agentNetCode。第二阶段部署双栈、分开数据目录并验证原生引擎、证书、撤销与防降级。跨账号共享还要兼容 issuer、JWKS 和账号授权。 |
| 身份与设备目录 | 桌面 openmoSession.desktop.ts 的加密授权文件仅用于网站和模型。桌面主进程从官网验证结果单独提取 profile.id，用于自建中继的 ownerUserId、accountUserId 和分账号配置目录。手机从 useAuth 读取相同 ID。账号自动发现和邀请依赖 chat.request，首期只用私密邀请，关闭云目录。 |
| 云功能与模型 | provider-shares 只返回空列表。共享任务媒体还会选择官方地址。首版不接云电脑、云聊天、共享任务与模型共享后端，保留桌面本地会话和 openmo.dev 模型服务。任何未适配服务显式不可用。 |
| APNs / FCM | v1 push-token 仅鉴权并返回 204，Hub 忽略 notify。pushNotifications.ts 在自建模式跳过任务注册，仍可能向聊天服务注册；另有 Agent-Net 和 Widget 路径。全部关闭，前台恢复同步。后续自建通知网关、按用户和设备验证绑定，支持刷新、注销与失效清理，最小通知仅唤起拉取。Agent-Net 的 notificationBridge 也需投递后端。 |
| 语音与桌面画面 | MobileVoiceCallController 经设备调用控制桌面语音，mobileCindyVoiceSession.ts 另需语音服务。自建中继不提供 ASR、TTS 或实时模型。首期文字和附件，后续接 OpenMo 兼容语音服务。远程画面另需 WebRTC，未配套 TURN 时鉴权访问 ice-servers 返回 404；若启用需 coturn、短期凭证、就绪检查、独立入口及跨 NAT 实测。agentNetWebRtc.ts 在自建路由直接停用，不能假定部署 TURN 后所有路径自动可用。 |
| 更新与统计 | expo-updates、EAS、原生 OTA、自建更新清单和 TapDB 均独立于 relay。首发嵌入 JS，关闭更新检查、下载、安装权限及远端配置回退。保留原生模块，阻断 xdt-tapdb 初始化和上游埋点出口，只保留本地脱敏诊断。后续若自建 OTA 需单独评审签名、runtimeVersion、灰度与回退。 |

## 2. 共用工程与身份改造

- 以 apps/mobile/package.json 的 Expo 58、React Native 0.88.1、Expo Router 为基础。在 app.config.js 分流，独立套用 app.json 的原生模块和本地化资源。应用名 OpenMo，独立 slug，Bundle ID 与 applicationId 均为 `dev.openmo.mobile`。已适配展示名、启动与登录标记、常用文案、权限说明和法律链接。上架前再核验单色图标、深浅色、系统通知、快捷方式、分享组件、帮助和隐私页面。保留开源声明和内部兼容标识。
- 当前地区配置仅有 cn/global/dev。CINDY_USE_LOCAL_REGION_CONFIG 只部分替换身份；EXPO_PUBLIC_XDT_OTA_SELFHOST 还要求 TapDB，global 要求 Google 参数。新增独立 OpenMo 构建配置，明确禁用未用插件与模块，构建时断言最终 Expo 配置、Android 合并清单、Info.plist、签名权限及归档内容。检查扩展 ID、App Groups、Keychain 和存储前缀。保留原生模块和扩展代码。按实际构建逐一核验 Watch、CarPlay、Widget、分享及通知扩展的签名与授权。
- 注册 `openmo://`，以 `openmo://relay/join` 为目标。packages/device-link/src/selfHostedRelay.ts 和管理工具已兼容 openmo、cindy、cindycn、cindydev。桌面内置邀请的 scheme、冷启动和热启动仍需两端联调。旧客户端保持原行为，不能全局替换协议字符串。首版登录回调为 openmo://auth，后续迁移到 openmo.dev 验证过的 HTTPS 回调，配 AASA 与 assetlinks.json、正确 Team ID 及 Android 发布证书指纹。拒绝非授权回调、跨域重定向、明文或意外中继地址。
- 对照 heiyuan0801/sub2api-us#18 确认网站授权范围。拟用系统浏览器、一次性授权码、PKCE 和 state，客户端单独注册，后端提供跨端一致的稳定用户 ID、刷新轮换、撤销、设备解绑和账户删除。先确定登录域与本地数据归属映射，不能让模型授权自动获得远控权限。退出、注销和切账号时关闭 WS、注销推送、清理安全存储与缓存，撤销中继设备。后台无法访问个人中继时应提示管理员处理，不能宣称已远程清除。
- OpenMo 跳过 scripts/shared/client-endpoint-build-env.cjs 的地区值注入，移动 config/env.ts 读取内嵌端点，Metro 不打入上游地区和镜像清单。账号、模型与计费指向 https://openmo.dev，Device Link 仅使用确认过的自建域。禁止把账号 Bearer 发给中继或把设备凭证发给官网。抓包覆盖首次启动、登录、邀请、媒体、后台、退出和网络错误，确认没有上游域名回退、统计、推送或更新流量。

### OpenMo 构建参数

在仓库根执行 `OPENMO_MOBILE=1 pnpm --filter mobile exec expo config --type public`。原生预构建和 Metro 打包必须使用同一组变量。未设置此开关时沿用原有三种地区逻辑。OpenMo 仅复用 global 的内部 realm 类型，启动使用内嵌配置，禁用跨区清单、镜像和远程刷新。应用内只信任构建指定的中继，不向未配对的中继发送网站令牌。

| 构建输入 | 默认行为及上线依赖 |
| --- | --- |
| OPENMO_MOBILE_VERSION、OPENMO_MOBILE_BUILD | 本地默认 app.json 版本和构建号 1。工作流使用输入版本或标签及 github.run_number。 |
| OPENMO_RELAY_ORIGIN | 默认 https://relay.openmo.dev。可设用户自己的专用 HTTPS origin，不能带路径、凭证、查询或片段。须与 Nginx、初始化和邀请一致。 |
| OPENMO_AGENT_NET | 默认 0。设 1 允许原生引擎；还需自建 v2 成员证书、用户偏好与双栈邀请，不对接上游公共 v2。 |
| OPENMO_PUSH、OPENMO_GOOGLE_SERVICES_FILE | 默认 0。启用时恢复通知桥，Android 指定自己的 Firebase 文件，iOS 核对签名。需另接 OpenMo 网关，v1 空响应不算已送达。 |
| OPENMO_VOICE、OPENMO_REMOTE_DESKTOP | 分别控制语音与远程画面调用，默认 0。语音 API 指向官网同源网关，远程画面需主机授权和配套 ICE。 |
| OPENMO_CHAT | 默认 0。仅在同源聊天服务与目录接口完成兼容后开启。未适配服务的界面仍可能提示不可用。 |

布尔开关使用 0 或 1。工作流只从 GitHub Variables 获取 OPENMO_RELAY_ORIGIN，默认保留首阶段能力。配置中的 origin、版本和能力均可从客户端读取，不得包含秘密。iOS 沿用 ONNX 原生依赖但不注入上游私有 Pod 镜像。首包使用桌面现有 OpenMo 标记，后续需校验商店高清图标和各尺寸截图。未经适配的原生配置、旧协议和法律文本须在上架前逐项验收。

## 3. 构建与分发

### Android APK

1. [独立工作流](../.github/workflows/openmo-mobile-android.yml) 仅接受 openmo-mobile-vX.Y.Z 标签或手动版本 X.Y.Z，不响应 PR 和桌面标签。仓库管理员应保护标签及签名环境。Linux runner 固定 Node、pnpm、JDK、Android SDK/NDK 和 Rust 工具链，安装 cargo-ndk 与所选 ABI 的 Rust targets。核对 packages/agent-net-native/build-android.mjs，首包建议包含 arm64-v8a 和模拟器测试 ABI。
2. 锁文件安装，执行 mobile typecheck、test、test:smoke 和中继 interop。干净工作区按专用配置执行 Expo prebuild Android，显式递增 versionCode，保持 versionName 与标签一致。通过 Gradle release signingConfig 引用临时 keystore，运行 `./gradlew :app:assembleRelease`。密钥、别名与密码只由受保护环境注入，长期备份同一签名密钥，构建后清理临时文件。
3. 用 apksigner 验签并匹配生产指纹，用 aapt 检查包名和版本。真机验证新装、覆盖升级、拒绝通知、无 Google 服务、附件和网络切换。工作流只给发布作业 contents:write，上传版本化 APK 与 SHA256SUMS。标签触发及手动默认均为 Draft Release，仅手动显式 draft=false 且正式签名时可公开。不要在完成真机验收前公开。失败时停止分发，以更高 versionCode 同签名发布修复。
4. 启用 FCM 时单独建立 OpenMo Firebase 项目，匹配包名并注入 google-services 配置，发送凭据只在通知后端。测试 Android 通知权限、频道、令牌更新和无 GMS 降级。

签名 Secrets 为 `OPENMO_ANDROID_KEYSTORE_BASE64`、`OPENMO_ANDROID_KEYSTORE_PASSWORD`、`OPENMO_ANDROID_KEY_ALIAS`、`OPENMO_ANDROID_KEY_PASSWORD`。全部为空时用 Expo 模板测试签名构建 release 变体，文件名含 test 且强制草稿，不用于生产或覆盖正式版。缺少部分字段直接失败。正式签名在打包后比对证书 SHA-256。工作流不覆盖已有 Release。

### iOS TestFlight 与 App Store

1. 确认 Apple Developer 团队、App Store Connect 应用、显式 App ID 和可用的 Bundle ID。确定保留的 targets，逐一配置证书、描述文件、App Groups、Associated Domains 和能力。开发用 Apple Development 与注册设备，分发用 Apple Distribution 和 App Store Connect 描述文件或受控自动签名。按实际能力清理 app.json 现有 usesAppleSignIn、aps-environment 等默认值。
2. 在 macOS 固定 Xcode、CocoaPods、Node 和 Rust iOS targets。专用配置 prebuild iOS，检查 with-agent-net-native、build-ios.mjs、Pods 与 React Native 源码构建，打开生成的 xcworkspace。真机调试后以 Release、通用 iOS 设备 Archive，在 Organizer 校验并上传。CI 可用受保护 macOS runner、临时 keychain 导入证书及私钥、安装各 target 描述文件，按实际 scheme 执行 xcodebuild archive、-exportArchive，再用 App Store Connect API Key 上传；结束清理。营销版本与递增 build number 分开管理。
3. 如启用 Sign in with Apple，开通对应能力，Web 流程另配 Services ID 与回调。服务端校验 Apple 身份、nonce、受众、签发方和有效期，按稳定标识绑定 OpenMo，处理隐藏邮箱与重复绑定。第三方登录上线前核对 [Apple 4.8](https://developer.apple.com/app-store/review/guidelines/)。设置里提供删除账号入口、二次确认、处理状态和留存说明，后端删除关联数据并撤销 Apple 授权，双端均验证旧会话失效。参考 [Apple 账号删除说明](https://developer.apple.com/support/offering-account-deletion-in-your-app/)。
4. 开启推送时更新 App ID、描述文件及 entitlements，验证开发沙盒和 TestFlight 生产环境。APNs 签名密钥仅存服务端，以 Team ID、Key ID 和正确 topic 发送。测试拒权、轮换、失效、注销、冷启动和通知跳转。关闭推送时移除无用后台模式。
5. 先 TestFlight 内测，再提交外部 Beta 审核、收集崩溃和网络证据。上架前准备 iPhone/iPad 截图、隐私政策与支持页、数据收集及 SDK 隐私清单、年龄分级、加密出口问题、审核账号、常在线隔离电脑和配对演示。按 [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) 核对 2.5.2 动态代码、3.1 数字购买、4.2 独立价值、4.2.7 特定软件镜像的局域网限制及 5.1 隐私。首版采用原生任务界面，暂不开放跨网软件镜像或站外充值入口。提交前复核目标地区规则，审核通过后分阶段发布。

## 4. 网站 PR 契约草案

以下为 heiyuan0801/sub2api-us 的待实现接口，基址为 `https://openmo.dev`。保留桌面 #18 既有授权与模型范围，不赋予移动端桌面模型密钥。OpenMo 模式已通过 AuthContext 接入下述授权码、刷新、撤销和资料查询契约。移动端不采集密码。桌面现有 /api/v1/auth/desktop/{start,exchange,me,logout} 与网站窗口 /api/v1/auth/me 并非移动 OAuth 接口，网站 PR 合并后还要真机联调。

### 统一身份与授权码

- 注册两个公共客户端 openmo-ios、openmo-android，回调精确匹配 `openmo://auth`。生产优先迁移已验证域名的回调，单独登记并同步客户端。禁止通配、二次跳转和客户端内置 secret。系统浏览器打开授权页，移动端保存随机 state 和 PKCE verifier，按一次登录事务隔离，只保存在内存，五分钟超时，取消或重启后重新授权。
- `GET /oauth/authorize` 传 response_type=code、client_id、redirect_uri、state、code_challenge_method=S256、code_challenge 和 scope。建议仅请求 profile、offline_access、devices 与 billing:read。网站完成登录与确认后回调 code、state，拒绝时返回 error=access_denied、state。校验失败的回调地址不跳转。应用先校验回调和 state，再换票。授权码建议 60 秒有效、一次使用，绑定客户端、回调、用户与 challenge。
- `POST /oauth/token` 使用 application/x-www-form-urlencoded。换票传 grant_type=authorization_code、code、code_verifier、client_id、redirect_uri 和安装级 device_id。成功返回 JSON，字段为 token_type=Bearer、access_token、expires_in（建议 900 秒）、refresh_token、refresh_expires_in、scope、session_id 与 user。设置 Cache-Control: no-store，不在 URL 或日志记录票据。
- `GET /api/v1/mobile/me` 使用 Bearer，返回 JSON 顶层字段 user，含 id、sub、username、email（可空）、balance（可空）、currency 和 account_status。id 与 sub 必须相同，取自网站永久账号主键，按无前导零十进制字符串输出，符合桌面 openMoProfile 的 1–20 位正整数约束。不得转换成 JS number。登录和刷新都返回相同结构的 user，account_status 必须为 active，username 与 email 至少一项非空。映射到 auth.user.id、桌面中继账号、ownerUserId 与 v2 subject。Apple 邮件别名、邮箱更改、设备重装不改变该 ID，不复用注销 ID。设备 ID 单独生成，不能作为用户凭据。
- `GET /api/v1/mobile/billing/summary` 仅限 billing:read，返回 balance、currency 和 updated_at，明确金额单位与精度。账户余额与模型代理授权分开校验。无充值、购买或自动签发模型 Key 的副作用。

### 生命周期、Apple 与注销

| 请求 | 行为与验收 |
| --- | --- |
| POST /oauth/token，grant_type=refresh_token | 提交 refresh_token、client_id 和 device_id。服务端事务内消费旧令牌并发新对，绑定原 subject 与会话族，不能扩权。客户端合并并发刷新，在设备安全存储只保存 refresh_token、到期时间、账号和设备 ID，访问令牌仅在内存中，账号切换后丢弃旧响应。重放旧令牌撤销该族并要求重新登录。 |
| POST /oauth/revoke | 表单传 token、token_type_hint=refresh_token、client_id，撤销对应设备会话族，未知或已撤销令牌同样 200。退出清理本机令牌、WS 和推送绑定。其他设备不受影响。 |
| POST /api/v1/mobile/apple/challenge | 登录或绑定前取得 challenge_id、一次性 nonce 和过期时间。绑定操作须先验证现有 OpenMo 会话及近期重新认证。 |
| POST /api/v1/mobile/apple/bind | Bearer + JSON 传 challenge_id、identity_token、authorization_code。服务端校验 Apple 签名、iss、aud、有效期、nonce 并换票，按 Apple 的 issuer 与 sub 唯一绑定。绑定冲突 409，禁止只凭邮箱合并。首次 Apple 登录可由网站授权页完成，统一回到 PKCE 流程。服务端保管 Apple 撤销所需材料。 |
| POST /api/v1/mobile/account/deletion | Bearer + Idempotency-Key，JSON 传短效一次性 reauth_ticket（网站重新认证签发，限定删除用途）和 confirm=true。返回 202、request_id、status、scheduled_at、retention_notice。受理即冻结新授权、撤销全设备会话与推送，清理托管数据，撤销 Apple 授权。独立服务器上的成员与备份须单独撤销和清理。 |
| GET /api/v1/mobile/account/deletion/{request_id} | 仅通过网站重新验证的删除状态专用授权查询 pending、completed 或 failed。不能拿旧访问令牌查状态。若采用冷静期，应另行定义取消接口并同步现有客户端提示。 |

OAuth 错误用标准 error 字段，业务错误用 error.code、request_id；401 过期或失效，403 范围不足，409 冲突，429 带 Retry-After。测试覆盖错误 state、错误 verifier、跨客户端换票、授权码重放、双刷新竞争、退出后重试、Apple 冲突、注销幂等及跨设备失效。网站撤销不会直接作废独立 v1 设备凭证，客户端注销前尽力退出中继，离线时提供管理员撤销步骤。

## 5. 完整部署与里程碑

首台主机按服务分进程或容器。TLS 入口按路径把 /api/device-link/ 与 /api/agent-net/ 转到各自的回环监听器。TURN 需要独立媒体入口与防火墙规则，或使用仓库已有配套 ingress；不能把普通 HTTP location 当作 TURN。推送网关只接受鉴权的投递事件，APNs 和 FCM 密钥只在服务端，失败限次重试并清理失效令牌。语音网关鉴权、限额、签发短期会话，隔离音频与诊断日志。扩容优先拆出 TURN、语音与推送，按租户路由有状态中继，v1 不共享状态文件多写。v2 扩容前验证集群路由、撤销传播、离线重连和流量预算。

| 阶段 | 开启条件与退出标准 |
| --- | --- |
| Phase 1 独立构建和 v1 | 部署[单机包](../deploy/openmo-relay/README.md)，按上文网站契约完成两端身份接入和移动独立签名。验证 HTTPS、WSS 101、未授权 401、过期邀请、错账号、撤销、重启。Android APK 和 iOS 开发包分别与真实桌面完成 Wi-Fi 直连、蜂窝中转、前台恢复、任务、指令、审批及大于 1 MiB 的附件往返。自动化 interop 仅代表传输层。 |
| Phase 2 加密、多租户与推送 | 在独立数据目录启动 agent-net-relay，初始化私网和共享授权，v1 与 v2 邀请并行验证。测试旧设备兼容、强制加密、防跨租户访问、证书撤销。接入通知网关与两端系统推送，验证拒权、换号、冷启动、过期和通知隐私。进入 Android 正式签名内测及 iOS TestFlight。 |
| Phase 3 语音、远程桌面与正式分发 | 启用语音网关及 TURN，验证对称 NAT、移动网络切换、音频权限、弱网恢复、远程输入授权与停止。按审核地区核对镜像和计费规则，完成 iOS 上架及 Android 稳定版本分发。与 Cindy 的云目录、聊天、共享和更新能力逐项做接口与体验验收，未通过时独立关闭对应入口，不回退上游。 |
