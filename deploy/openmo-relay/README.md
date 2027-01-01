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

新版官方中转与自定义 v1 中转都能按平台启用推送。默认不开启。电脑需要在线并允许远控，手机须安装启用 OPENMO_PUSH 的版本并同意接收通知。请先在隔离环境按[移动端清单](../../docs/OPENMO-MOBILE-PLAN.md#后台任务通知与验收)验收。

| 服务 | 中转进程配置 | 对应客户端 |
| --- | --- | --- |
| [Apple APNs](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns) | OPENMO_APNS_TEAM_ID、OPENMO_APNS_KEY_ID、OPENMO_APNS_PRIVATE_KEY_P8_FILE。OPENMO_APNS_TOPIC 固定为 dev.openmo.mobile | 支持开发沙盒与生产环境，按实际签名选择。TestFlight 使用生产环境。 |
| [Firebase HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api) | OPENMO_FCM_PROJECT_ID、OPENMO_FCM_SERVICE_ACCOUNT_JSON_FILE。服务账号需要有对应项目的发送权限 | Android 包使用同一 Firebase 项目的 google-services.json。 |

仅向中转服务用户提供所需文件的只读权限。官方服务通过服务管理器注入环境变量。自定义 Compose 使用单独的覆盖文件配置 `services.relay.environment` 与只读卷，填入容器内路径。基础模板不挂载发送凭据。不要向第三方中转分发官方发送密钥。自定义中转需使用与自有应用签名和项目匹配的发送凭据。文件不能放进镜像、代码库、客户端、错误日志或备份清单。允许服务出站访问所需的 Apple 推送、Google OAuth 和 FCM 域名。

官方中转如需在官网账号注销后清理所有设备，在官网和官方中转分别安全注入相同的 OPENMO_RELAY_INTERNAL_TOKEN。使用独立的随机值，32 至 256 个字符，可用字母、数字、点、下划线、波浪线与短横线。仅官网设置 `OPENMO_RELAY_PUSH_CLEANUP_URL=https://relay.openmo.dev`。请限制内部清理路径的来源，禁记请求头。官网在注销事务提交后调用 `DELETE /api/device-link/openmo/push-tokens/{accountId}`，限时 5 秒。成功时断开该账号的官方设备并移除其推送注册。清理失败不会撤销注销操作。自定义中转由自己的管理员管理，不接收该密钥。

### 运行和排障

- `GET /api/device-link/relay/info` 中的 capabilities.push 表示至少配置了一个平台。手机以当前中转设备凭证调用 `PUT /api/device-link/push-token`，只有 accepted 和 deliveryConfigured 均为 true 才算完成该平台注册。该结果无法证明通知已经送达。旧版空响应和未配置平台均按不可用处理。
- 在线设备通过原连接同步。中转只给同一账号、同一线路的离线设备发送通用状态、任务定位标识和通知归属标识。每个账号每分钟最多接受 30 个事件，网络和服务临时错误最多重试两次。参考 [FCM 错误码](https://firebase.google.com/docs/cloud-messaging/error-codes) 排查失效令牌与发送配置。排障时不输出原始令牌、请求正文或供应商原始响应。
- 注册保存在数据目录内的 `push-tokens.json`，以中转状态中的秘密派生密钥加密，权限 0600。有效期 30 天，随注册更新。官方设备的五分钟在线凭证过期不会删除注册。退出、切换线路、管理员撤销或供应商判定令牌失效时清理相应注册。离线退出可能未能通知远端。
- 将推送文件和 `relay-state.json` 作为一组保护，使用受限的加密备份。恢复旧状态前核对注销与撤销记录，避免恢复过期的授权。单实例写入，禁止不同中转共用数据目录。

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
