# OpenMo 单机中继

适用于一个账号的可信 Linux 主机。宿主 Nginx 终止 TLS，Docker Compose 只运行 Device Link v1。桌面和手机都作为成员加入，管理员工具保留在可信工作站。服务端看得到中转数据，适合受控内测。需要 Agent-Net 端到端加密、多人租户或 TURN 时请先看[移动规划](../../docs/OPENMO-MOBILE-PLAN.md)，不要降低已有加密要求。

**限制**　当前 OpenMo 桌面网站授权只连接账号和模型。两个客户端必须已经支持同一套 Device Link 登录，且实际用户 ID 一致。现有 OpenMo 桌面发行包与上游手机包不满足这个条件。没有兼容账号时可先跑本地 interop，不要拿邮箱、API Key 或虚构 ID 初始化生产实例。此部署与桌面内置 SSH 安装器二选一，不要让两者管理同一域名或数据目录。

## 1. 可信工作站

使用 macOS 或 Linux、Node 24 和仓库指定的 pnpm，在仓库根目录运行。假定账户系统已提供稳定的非秘密用户 ID，示例变量须先赋值。仅在受信任且未录屏、未记录输入的环境操作。

```sh
pnpm install --frozen-lockfile
pnpm --filter @cindy/device-link-relay bundle
pnpm --filter @cindy/device-link-relay interop
pnpm exec tsx deploy/openmo-relay/owner.mts init https://relay.openmo.dev "${ACCOUNT_USER_ID:?set ACCOUNT_USER_ID}"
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
