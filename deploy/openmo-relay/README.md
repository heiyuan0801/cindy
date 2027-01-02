# OpenMo 中转部署

## 官方账号中转

官方地址固定为 `https://relay.openmo.dev`。官网需要提供单次票据签发和兑换接口，见[接入流程及联调清单](../../docs/OPENMO-MOBILE-PLAN.md)。旧版邀请配对与官方账号目录隔离。保留既有状态和管理员密钥，不要在已有服务上重新初始化。

从仓库根目录执行 `pnpm --filter @cindy/device-link-relay bundle` 和 `node deploy/openmo-relay/build.mjs`。官方服务使用同版本的 `packages/device-link-relay/dist/core.mjs`、`packages/device-link-relay/dist/relay.mjs` 和 `deploy/openmo-relay/serve.mjs`。入口为 `node serve.mjs`，运行前确认数据目录、回环端口、反向代理、TURN 套接字和服务用户权限。升级前备份程序与状态并确认当前连接，回滚时避免用历史快照覆盖新配对。官方模式的 `/api/device-link/relay/info` 会声明 `openmo-account-v1`。该标记只反映中转能力，官网和客户端须同步支持。

## OpenMo 跨账号模型分享

两端桌面客户端都要支持 OpenMo 模型分享，并登录各自的官网账号，选择 OpenMo 官方中转。分享方在「远程连接」开启允许同账号设备控制本机，再到「模型供应商」选择供应商，打开「允许被远程调用」，进入「远程与分享」生成链接。主机须保持在线，调用使用分享方的模型额度。接收方从网页打开 OpenMo，在客户端核对来源后确认。链接在 24 小时内仅可领取一次，未用时可撤销，已加入成员可暂停或移除。

中转沿用官网兑换的短期设备凭据。分享操作凭据只对当前账号、设备、用途和请求有效，60 秒内单次使用。自定义 v1 中转不提供跨账号模型分享。OpenMo 官方中转是受信任的转发方，能接触转发内容。仅允许加密连接的设置仍然生效。

反向代理需要转发 `/api/device-link/` 及精确路径 `/provider-share/join`，参见 `nginx.conf.example`。邀请口令放在网址片段中，页面不会自动领取。请勿在日志、监控、工单中记录邀请地址、请求正文或认证头。跨账号通道使用单独的 `/api/device-link/provider-shares/ws`，按分享记录逐帧确认双方身份和成员状态。同账号设备目录与原签名连接保持隔离。

分享状态位于单实例数据目录的 `openmo-provider-shares.json`，文件权限为 0600。保护好成员关系和供应商显示名，备份时与其他状态一同加密。恢复前核对已撤销链接和已移除成员，避免恢复旧授权。官网账号注销清理回调同时清理对应分享记录。

先验证 `pnpm --filter @cindy/device-link-relay test` 和 `pnpm --filter @cindy/device-link-relay run interop`。更新前备份服务文件、校验清单和代理配置。启用启动校验的服务器须同步更新 `SHA256SUMS` 并核对全部条目。重启后检查 `/api/device-link/relay/info` 是否包含 `openmo-provider-share-v1`，邀请页应返回 200，未认证的创建请求应返回 401。确认新旧客户端的同账号连接都正常，再分发新版客户端。

## 可选的后台任务通知

新版官方中转与自定义 v1 中转都支持任务提醒。电脑需要在线并允许远控，用户须在手机设置中打开通知并授予系统权限。Android 直连通知可以独立运行。使用 APNs 或 FCM 需要在对应客户端构建时设置 OPENMO_PUSH=1，并配置中转的发送凭据。请先在隔离环境按[移动端清单](../../docs/OPENMO-MOBILE-PLAN.md#后台任务通知与验收)验收。

| 服务 | 中转进程配置 | 对应客户端 |
| --- | --- | --- |
| [Apple APNs](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns) | OPENMO_APNS_TEAM_ID、OPENMO_APNS_KEY_ID、OPENMO_APNS_PRIVATE_KEY_P8_FILE。OPENMO_APNS_TOPIC 固定为 dev.openmo.mobile | 单环境密钥需指定 OPENMO_APNS_ENVIRONMENT 为 production 或 sandbox，其他环境的注册会被拒绝。双环境密钥可省略。TestFlight 使用 production。 |
| [Firebase HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api) | OPENMO_FCM_PROJECT_ID、OPENMO_FCM_SERVICE_ACCOUNT_JSON_FILE。服务账号需要有对应项目的发送权限 | Android 包使用同一 Firebase 项目的 google-services.json。 |

仅向中转服务用户提供所需文件的只读权限。官方服务通过服务管理器注入环境变量。自定义 Compose 使用单独的覆盖文件配置 `services.relay.environment` 与只读卷，填入容器内路径。基础模板不挂载发送凭据。不要向第三方中转分发官方发送密钥。自定义中转需使用与自有应用签名和项目匹配的发送凭据。文件不能放进镜像、代码库、客户端、错误日志或备份清单。允许服务出站访问所需的 Apple 推送、Google OAuth 和 FCM 域名。

官方中转如需在官网账号注销后清理所有设备，在官网和官方中转分别安全注入相同的 OPENMO_RELAY_INTERNAL_TOKEN。使用独立的随机值，32 至 256 个字符，可用字母、数字、点、下划线、波浪线与短横线。仅官网设置 `OPENMO_RELAY_PUSH_CLEANUP_URL=https://relay.openmo.dev`。请限制内部清理路径的来源，禁记请求头。官网在注销事务提交后调用 `DELETE /api/device-link/openmo/push-tokens/{accountId}`，限时 5 秒。成功时断开该账号的官方设备并移除其推送注册。清理失败不会撤销注销操作。自定义中转由自己的管理员管理，不接收该密钥。

### Android 直连通知

- 先升级中转，再安装带有新原生模块的 Android 包。检查 `GET /api/device-link/relay/info` 的 `capabilities.pushStream`。该位表示支持通知流，`capabilities.push` 仍单独表示是否配置系统推送。旧中转不会签发通知凭证。
- 在手机「设置 → 通知」打开任务提醒。「后台通知」选「自动」时优先使用 FCM。未配置或无法使用 FCM 时，手机在前台启动连接并显示常驻通知。选择「开启」可强制直连，选择「关闭」可停用直连而保留可用的系统推送。停掉常驻通知后需在应用内重新选择自动或开启。系统省电限制、强行停止应用、重启手机都可能中断直连，重新打开应用可恢复。请参考 Android 的[前台服务启动限制](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start)和[服务类型与 specialUse 声明](https://developer.android.com/develop/background-work/services/fgs/service-types#special-use)。
- 手机使用所选中转的设备凭证调用 `POST /api/device-link/push-stream/token`，凭证只在手机内存里使用。中转在单独加密的 `push-streams.json` 中保留摘要与绑定。期限 7 天，回前台时检查是否已满 24 小时并轮换。官网登录令牌只可用于官网。Nginx 示例在设备路径过滤官网登录凭证，保留一次性入网票据与中转专用授权头。
- `GET /api/device-link/push-stream` 只接受 `CindyPush` 认证，使用 SSE，每 25 秒保活。每台设备保留一个连接，每账号至多 4 条，全局至多 2048 条。每台设备只在内存保留最近 5 分钟内最多 16 条任务提醒，重连可携带 `after` 游标。保持代理缓冲关闭，读取超时应超过保活周期。更换并注销设备时通过 `DELETE /api/device-link/push-stream/token` 清理，设备凭证和通知流自身凭证均可注销对应登记。过期或拒绝授权时停止服务，等下次回前台重新申请。
- 验收时用隔离账号测试前后台切换、切号、手机重启、断网、5 分钟在线凭证到期和 7 天通知凭证到期。只收到在线状态或模拟测试通过均不能证明锁屏投递已完成。回退时先关闭直连并注销登记，再恢复之前的中转版本和代理配置。保留现有数据目录和系统推送登记。

### 运行和排障

- `GET /api/device-link/relay/info` 中的 capabilities.push 表示至少配置了一个平台。手机以当前中转设备凭证调用 `PUT /api/device-link/push-token`，只有 accepted 和 deliveryConfigured 均为 true 才算完成该平台注册。该结果无法证明通知已经送达。旧版空响应和未配置平台均按不可用处理。
- 在线设备通过原连接同步。中转只给同一账号、同一线路的离线设备发送通用状态、任务定位标识和通知归属标识。同一账号、来源电脑、接收设备、任务和提醒类型在 30 秒内去重。每个账号每分钟最多接受 30 个事件，网络和服务临时错误最多重试两次。参考 [FCM 错误码](https://firebase.google.com/docs/cloud-messaging/error-codes) 排查失效令牌与发送配置。排障时不输出原始令牌、请求正文或供应商原始响应。
- 注册保存在数据目录内的 `push-tokens.json`，以中转状态中的秘密派生密钥加密，权限 0600。有效期 30 天，随注册更新。官方设备的五分钟在线凭证过期不会删除注册。退出、切换线路、管理员撤销或供应商判定令牌失效时清理相应注册。离线退出可能未能通知远端。
- 将推送文件和 `relay-state.json` 作为一组保护，使用受限的加密备份。恢复旧状态前核对注销与撤销记录，避免恢复过期的授权。单实例写入，禁止不同中转共用数据目录。

## 可选的远程桌面视频转发

**以下是运维模板，默认未启用。** 先获得 DNS、TLS、防火墙、出口带宽预算和服务变更授权，再在隔离环境验收。没有配置 TURN 时，同一局域网和可直连的网络仍可尝试视频直连。严格的企业网络和部分蜂窝网络可能无法直连。用户仍需在电脑端主动开启远程控制与远程桌面并授予系统权限。视频转发不授予控制权。

### 入口和资源限制

- `OPENMO_RELAY_TURN_URL` 留空即关闭。启用示例为 `turns:turn.openmo.dev:5349?transport=tcp`，只接受完整 DNS 主机名、明确端口和 TCP。禁止加入用户名、密码、其他参数或片段。启用时地址和套接字格式有误会在启动前报错。
- `OPENMO_RELAY_TURN_SOCKET` 默认是 `/run/openmo-relay-turn.sock`，仅支持 `/run/openmo-*.sock` 形式的专用套接字。若更名，同步更新 socket 单元和 Nginx stream 目标。中转对本机套接字发起最长 2 秒的就绪探测。已授权的设备请求 `GET /api/device-link/ice-servers?peerDeviceId=...` 时，未配置或探测失败返回 404，探测成功才返回带临时凭证的 ICE 配置。未授权访问返回 401。不要记录请求头和 ICE 响应。
- 配置生成器读取 `OPENMO_RELAY_TURN_MAX_BPS`，默认将 eturnal 的 `max_bps` 设为 1500000，允许 1 至 4194304 的十进制整数。根据目标版本和实测吞吐量设定每个分配的带宽上限。每个分配最多 8 个权限，回环端口范围为 52000 至 52063。Nginx 示例限制每个来源 IP 16 条连接、该入口共 90 条，内部代理最多 96 条。连接数不等于会话数，这些限制也不构成费用封顶。跨网转发会消耗服务器出站流量，应单独设置带宽和费用告警。
- eturnal 与套接字代理共用独立网络命名空间。启动前会核对与宿主不同的网络命名空间编号以及仅有回环接口 `lo`。媒体服务只监听 `127.0.0.1:3478`，使用 `127.0.0.2` 分配中继地址，仅允许同一隔离环境中的配对分配。保留全网段拒绝规则、回环白名单和严格过期检查。禁止把 3478、分配端口或 Node 端口开放到公网。

### 独立部署与验收

1. 用 `pnpm exec tsx --test deploy/openmo-relay/turn.test.mts` 和 `node deploy/openmo-relay/build.mjs` 检查部署组件。下列模板假定 Linux 配有 systemd、`systemd-socket-proxyd`、带 stream/TLS/limit_conn 模块的 Nginx、`/usr/bin/node` 和独立服务用户 `openmo-relay`。将同版本 `serve.mjs` 与 `core.mjs` 置于 `/opt/openmo-relay/`。从可信渠道取得已校验的 eturnal 运行时，放在 `/opt/openmo-relay/eturnal/`。确认 `bin/eturnalctl foreground` 支持 systemd 就绪通知、运行库齐全。模板中的程序和代码目录由 root 管理，隔离服务用户只需读和执行权限。
2. 核对 `/var/lib/openmo-relay` 是现有官方中转的数据目录。为 Nginx 工作进程配置专用组 `openmo-turn-ingress`，仅授予它访问本地 TURN 套接字的权限。首次生成配置时，root 只负责创建权限受限的文件，现有服务用户读取中转状态并向空白普通文件描述符 3 写入派生配置。下面命令不覆盖已有配置。不要将输出改为终端、管道、日志或版本库。

```sh
sudo install -d -m 0700 /etc/openmo-relay
sudo /bin/sh -eu <<'SH'
umask 077
out=$(mktemp /etc/openmo-relay/paired-turn.XXXXXX)
trap 'rm -f "$out"' EXIT
runuser -u openmo-relay -- env OPENMO_RELAY_TURN_MAX_BPS=1500000 /usr/bin/node /opt/openmo-relay/serve.mjs turn-config 3>"$out"
test -s "$out"
ln -T "$out" /etc/openmo-relay/paired-turn.yml
SH
```

3. 核对并安装 [媒体服务](turn/openmo-relay-turn.service)、[隔离代理](turn/openmo-relay-turn-proxy.service) 和 [本地套接字](turn/openmo-relay-turn-proxy.socket)。先用 `systemd-analyze verify` 检查单元，再执行 `systemctl daemon-reload` 和 `systemctl enable --now openmo-relay-turn-proxy.socket`。仅启动套接字，代理和媒体服务按需激活。以中转用户执行下列本地检查。首次冷启动如超时，应先确认两个服务正常运行再复测。

```sh
sudo -u openmo-relay env OPENMO_RELAY_TURN_URL='turns:turn.openmo.dev:5349?transport=tcp' /usr/bin/node /opt/openmo-relay/serve.mjs turn-check
```

4. 本地探测通过后，再按授权为 `turn.openmo.dev` 配置 DNS、证书和专用 TCP 5349 入口。把 [TLS 转发模板](turn/nginx-stream.conf.example) 放入 Nginx 的 `stream {}` 上下文，独立于现有 HTTP 站点。先检查 `nginx -t` 并核对工作进程对套接字的访问权限，再按维护窗口重载。确认外部证书链、主机名和端口均正常。仅本地探活不能证明公网转发可用。
5. 最后将 [启用配置](turn/openmo-relay.conf.example) 作为 `openmo-relay.service` 的独立 drop-in，重新加载单元并在授权窗口重启主中转。联调两个已配对的测试设备，分别验证同一 Wi-Fi 直连、不同网络中转、权限撤销、未授权设备拒绝与弱网恢复。核对连接路径和流量，不保存画面、凭据或剪贴板内容。

### 停用与回滚

先撤回本次新增的主中转 drop-in 或清空 `OPENMO_RELAY_TURN_URL`，重载单元并重启主中转，确认授权 ICE 请求返回 404。等待在用视频连接结束，撤回独立的 Nginx stream 入口并检查、重载 Nginx，然后停用 `openmo-relay-turn-proxy.socket` 并停止代理及媒体服务。按变更单收回 5349/TCP 放行、DNS 和派生配置。不要重置主中转、覆盖配对状态或撤销其他站点共用的证书。修改带宽参数或更换中转身份后，需要受控地重新生成派生配置并重启媒体服务。

## 自定义单账号中转

以下 Compose 模板用于独立的自定义 HTTPS 域名，不启用官网自动入网。桌面和手机使用同一个官网用户 ID，由管理员工作站确认邀请和签发证书。不要把邮箱、模型 API Key 或虚构 ID 作为生产账号。该方式和桌面 SSH 安装器应使用独立的域名及数据目录。可信 v1 中转可以接触转发内容。

## 1. 可信工作站

使用 macOS 或 Linux、Node 24 和仓库指定的 pnpm，在仓库根目录运行。将示例和 .env 中的 relay.example.org 换成同一个自有域名，使用官网分配的稳定用户 ID。仅在受信任且未录屏、未记录输入的环境操作。

```sh
pnpm install --frozen-lockfile
pnpm --filter @cindy/device-link-relay bundle
pnpm --filter @cindy/device-link-relay interop
pnpm exec tsx deploy/openmo-relay/owner.mts init https://relay.example.org "${ACCOUNT_USER_ID:?set ACCOUNT_USER_ID}"
```

工具通过 CLI 的同一套 `initializeRelay` 生成管理员设备、凭证、Ed25519 密钥及自签设备证书。独占创建仓库之外的 `~/.openmo-relay/`，已存在时拒绝覆盖。加密备份 `owner.json`，它能批准新设备，绝不上传服务器。仅将 `initial/relay-state.json` 通过核对主机指纹的 SSH 传至服务器专用管理员的私有目录，文件含媒体签名密钥，传输后保持 0600。它仅供首次启动，不能恢复后续设备变更。工具每个 Unix 用户管理一个实例。

将 `deploy/openmo-relay/` 下的部署模板及刚生成的 `packages/device-link-relay/dist/relay.mjs` 按相同相对路径复制到 Linux，例如以 `/srv/openmo` 为根。不要把凭据放入构建上下文。可用两端 SHA-256 校验 bundle，镜像构建无需 pnpm 或源码。

## 2. Linux 服务

使用专用 Linux 主机、常规 rootful Docker Engine、Compose v2、宿主 Nginx、envsubst 与 curl。确认 47820 空闲，公网只开放 TCP 443 和受限运维入口。将独立域名 A 记录指向该机；示例仅监听 IPv4。提前用 DNS 验证等方式取得公信证书并安排自动续期、续期后检查并重载 Nginx。示例按 Let's Encrypt 目录布局。仅把可信的裸域名和绝对目录写入 .env，禁止端口、路径后缀或 shell 表达式。两个变量只供 Compose 和模板展开，relay CLI 不读它们。

```sh
cd /srv/openmo/deploy/openmo-relay
cp -n .env.example .env
```

按实际值编辑后，以下首次安装示例假设上传文件位于当前管理员的 `~/relay-state.json`。使用有 Docker 权限的管理员。勿复用已有目录。容器 node 用户的 UID/GID 应是 1000:1000，先核对镜像与宿主账号权限。

```sh
set -eu
. ./.env
export RELAY_DOMAIN RELAY_DATA
docker compose config -q
docker compose build --pull
sudo mkdir -m 0700 "$RELAY_DATA"
docker compose run --rm --no-deps --entrypoint id relay
```

核对后在同一终端继续。独立目录必须可供该 UID 写入，启用 SELinux 的主机需单独配置卷标签。

```sh
sudo install -o 1000 -g 1000 -m 0600 "$HOME/relay-state.json" "$RELAY_DATA/relay-state.json"
sudo chown 1000:1000 "$RELAY_DATA"
docker compose up -d --wait
curl -fsS http://127.0.0.1:47820/api/device-link/relay/info
```

容器使用 host 网络和 127.0.0.1，避免 Docker 网桥把客户端地址合并。服务仅当代理连接来自回环地址时才信任单个转发 IP。不要允许不可信本地用户或其他代理访问该端口。Nginx 须直接面对客户端，若另有负载均衡器先配置可信来源和真实 IP。限制配对频率为每来源 10 分钟 20 次提交。

同机运行 [OpenMo 崩溃接收服务](../openmo-crash/README.md) 时，保留该服务的限速区和 `/api/crashes/v1` 精确路径配置。它使用独立进程，管理统计只通过服务器本地命令查看。

在 Nginx 的 http 块内引入以下文件，确认没有同名站点或同名 map。只替换域名变量，保留 Nginx 变量。不要记录签名 URL、请求头、二维码或完整错误请求。

```sh
site=/etc/nginx/conf.d/openmo-relay.conf
sudo test ! -e "$site"
envsubst '${RELAY_DOMAIN}' < nginx.conf.example | sudo tee "$site" >/dev/null
sudo nginx -t && sudo systemctl reload nginx
curl -fsS "https://$RELAY_DOMAIN/api/device-link/relay/info"
curl -sS -o /dev/null -w '%{http_code}\n' -H 'Connection: Upgrade' -H 'Upgrade: websocket' --http1.1 "https://$RELAY_DOMAIN/api/device-link/ws"
```

内外 info 应为 200、同一 relayId、protocolVersion 1、包含 pairing-v1 和 device-signatures-v1。无凭证升级应为 401，已配对客户端应为 101。没有 /health。若外网 502 查回环端口，404 查路径是否被去前缀，413 查所有代理的上传限制。不要用跳过 TLS 校验的方式排障。

## 3. 分别加入两台设备

在原工作站仓库根目录，每台设备单独执行一次。末尾参数与当前客户端注册的 scheme 匹配，全球版 cindy、国内版 cindycn、开发版 cindydev。OpenMo 独立包用 openmo。

```sh
pnpm exec tsx deploy/openmo-relay/owner.mts invite openmo
```

1. 保持命令运行。桌面在远程控制的中继加入表单粘贴本地私密文件 `~/.openmo-relay/invite.txt` 的内容。手机可在另一终端用离线工具 `qrencode -o "$HOME/.openmo-relay/join.png" < "$HOME/.openmo-relay/invite.txt"` 生成二维码并本地扫码打开。不要使用在线二维码服务、云同步剪贴板或聊天转发。
2. 检查目标设备显示的中继地址，在审批终端输入目标设备显示的四位码。工具只签发与本次邀请证明匹配的唯一新设备。等客户端确认加入再继续，私下记录输出的设备 ID 供撤销。管理员虚拟设备可保持离线。
3. 邀请单次有效 10 分钟。正常完成后工具清理 invite.txt，及时清理二维码、剪贴板和意外中断残留的邀请文件。失败时等旧邀请或待审批请求失效后重发。工具拒绝覆盖已有设备，确认需要重新加入时先撤销旧 ID。
4. 在桌面允许远程控制，手机用蜂窝网读取测试会话、发送请求、检查返回和附件，Wi-Fi 下再测直连、断线恢复。撤销命令会立即断开指定成员，执行前核对 ID。

```sh
pnpm exec tsx deploy/openmo-relay/owner.mts revoke "${DEVICE_ID:?set DEVICE_ID}"
```

## 4. 维护和回滚

- 每台服务器只运行一个写实例。容器 /data 映射 RELAY_DATA，包含 relay-state.json 和 media/。预签名 URL 有效 1 小时，单文件上限 2 GiB，总量 10 GiB，媒体 TTL 24 小时，另留临时空间并监测磁盘、证书期限、容器健康及公网探测。健康检查失败不会自动重启仍在运行的进程。
- 变更前在维护窗口 `docker compose stop`，对数据目录做保留权限的加密快照，保存旧镜像 ID、模板和 bundle。替换 bundle 后 `docker compose build --pull && docker compose up -d --wait`，重复内外探测及配对设备重连。重启会丢失内存里的邀请、待批请求和未完成上传预约。
- 异常时停新实例，用旧 bundle 和匹配配置重建或恢复旧镜像，必要时在独立目录恢复快照并切换 RELAY_DATA。核对快照后撤销过的设备，恢复撤销状态后再开放公网。管理员密钥丢失且无备份时需新建独立实例并重新配对，不可用初始化文件覆盖现网。
