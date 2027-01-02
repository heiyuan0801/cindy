# OpenMo 公开技能市场

桌面打包版从 `https://relay.openmo.dev/api/skills-hub/` 浏览技能、查版本和预览文件。选择安装位置后，客户端只接受同一站点的 `/skill-objects/<sha256>.zip`，拒绝重定向并核对大小和摘要。未登录官网时也可以安装到当前本地资料目录或选定的项目。账号或资料目录切换会取消进行中的安装。用户自行导入的技能、组织目录、组织自动安装均不走此公开目录。个人投稿为单独的可选能力，默认关闭。

## 添加自有技能

官方入口只收 OpenMo 自有的 Apache-2.0 文本技能。首次发布前人工核对内容、来源与授权，按以下步骤入库。

1. 在 `skills/openmo-<英文短名>/SKILL.md` 写入名称、说明和许可证。名称与目录名一致，需要补充材料时放入 `references/<英文短名>.md`。
2. 在 [发布清单](intake/catalog.json) 写明标识、展示名、分类、三段版本号、授权和来源。同名更新要提高版本号。不同内容不能重复使用同一版本。
3. 在仓库根运行以下命令。输出文件使用新名字，避免覆盖旧的审核记录。

```sh
mkdir -p artifacts/openmo
pnpm exec tsx --test deploy/openmo-skillhub/server.test.mts
pnpm exec tsx deploy/openmo-skillhub/intake/pack.mts artifacts/openmo/reviewed-skills.json
node deploy/openmo-skillhub/build.mjs
```

收录工具只接受普通文件，拒绝链接。每份技能限 34 个文件、单文件 64 KiB、总计 256 KiB。入库服务根据审过的文本重新生成 ZIP 并比对摘要，不接收任意 ZIP。启动时也会校验所有在架版本。

## 部署与管理

- 运行环境为 Linux、Node.js 20.10 或更新版本。使用无登录权限的独立系统账号和同名组 `openmo-skillhub`。代码、配置和令牌目录分别由管理员维护。数据仅写入 `/var/lib/openmo-skillhub`，权限 0700。
- 按 `dist/SHA256SUMS` 复制本次构建的模块与校验单到 `/opt/openmo-skillhub/versions/<版本>`。确认 `sha256sum -c SHA256SUMS` 通过后，切换 `/opt/openmo-skillhub/current` 软链接。每版保留独立目录。
- 首次安装时在服务器生成 32 个随机字节并用十六进制保存为 `/etc/openmo-skillhub/publish-token`。文件归服务账号所有，权限 0600。管理令牌只在本机使用，禁止写进仓库、命令参数和日志。安装服务单元后执行 `systemctl daemon-reload` 和 `systemctl enable --now openmo-skillhub`。
- 将审核后的 JSON 上传到服务器私有暂存目录。在该目录内运行下方命令。逐项核对返回的版本与摘要。重跑相同版本内容不会增加记录。

```sh
export OPENMO_SKILLHUB_PUBLISH_TOKEN_FILE=/etc/openmo-skillhub/publish-token
node /opt/openmo-skillhub/current/admin.mjs publish reviewed-skills.json
curl -fsS http://127.0.0.1:47832/api/skills-hub/health
```

- Nginx 的 http 块加载 `nginx-zone.conf`，在 `relay.openmo.dev` 的 HTTPS server 块中加载 `nginx-location.conf`。配置测试通过后重载 Nginx。默认只开放公开读取和按清单查询两个 POST 请求。管理路径返回 404，组织和个人写操作返回 403。用户身份请求头在入口剥离。
- 验收时核对 [健康状态](https://relay.openmo.dev/api/skills-hub/health)、[公开清单](https://relay.openmo.dev/api/skills-hub/skills)、文件预览及下载 ZIP 的 SHA-256。另查中转、插件市场、崩溃接收及资源镜像的原路径。
- 下架使用 `node /opt/openmo-skillhub/current/admin.mjs withdraw <标识>`。该操作撤销此技能所有版本的公开索引，保留归档。已下载文件和已缓存的公开副本无法远程收回。再次上架从留存的审核记录恢复。更换程序前备份索引和对象目录，回滚时还原与旧程序兼容的索引并切回旧版本再重启该服务。首次开通遇到故障可移除上述两个 Nginx 引用，通过 `nginx -t` 后重载并停用该独立服务。

## 个人投稿与人工审核

默认不开启投稿。匿名浏览、安装和更新无需登录。官网 [PR #27](https://github.com/heiyuan0801/sub2api-us/pull/27) 由官网维护者合并和部署，完成下列验收后才启用写入。测试流程使用模拟账号，勿在终端、支持工单或日志中记录凭证及投稿正文。

- 桌面端登录后，技能页先匿名读取健康状态。只有声明支持 `community-publish-v1` 时才显示「我的投稿」。用户打开此入口才会向官网申请一次性票据。官网返回 404 时隐藏入口，直到账号变化或下次启动。官网接口缺失时请保留服务端关闭状态。
- `POST https://openmo.dev/api/v1/skillhub/ticket` 使用桌面登录会话。中转只接收单次票据和短期写凭证。中转使用 `POST https://openmo.dev/api/v1/skillhub/redeem` 兑换票据，不跟随重定向，超时 5 秒。双方校验受众 `https://relay.openmo.dev/skills-hub` 和范围 `skillhub:write`。写凭证保存在内存，5 分钟后失效，服务重启即失效。退出或切号会取消本机请求并尽力撤销旧凭证，离线时旧凭证最长可存活至到期。
- 投稿只收表单填写的名称、标识、版本、类别、说明、正文和明确许可。正文限制 60,000 个 UTF-8 字节。提交者确认有权以 Apache-2.0 公开，服务端重建 SKILL.md 和 LICENSE.txt。不会扫描或上传本地技能文件夹。社区标识为 `community-<短名>`，禁止占用官方保留前缀。首次提交即绑定账号。新版本必须高于同标识的全部历史稿件，包括驳回或撤回的版本。
- 仅本人可以列出和撤回稿件。每账号每小时最多 10 次提交，同时待审最多 5 条，全站同时待审最多 100 条。待审和归属记录位于数据目录下的 `submissions/ledger.json`，目录权限 0700，文件权限 0600，不放入公开静态目录。删除操作移除列表记录和正文，保留归属、标识、版本和摘要以防他人重新占用。单实例运行，接近 10,000 条历史记录或 32 MiB 时须先规划归档。
- 审核期间，其他用户只能看到上次通过的版本。只有管理员在本机看完稿件并确认同一摘要后才会生成公开发布记录。首次批准前，匿名下载和预览均不可用。撤回已上架技能会下架该技能的所有版本，不能收回已下载或已缓存的副本。

### 运营操作

在仅管理员可见的终端中运行。检查署名、许可、指令内容、敏感数据和可能引导执行的外部操作，不执行待审指令。审核界面的内容来自投稿人。把下方尖括号占位符换成列表中显示的实际值。

```sh
cd /opt/openmo-skillhub/current
export OPENMO_SKILLHUB_PUBLISH_TOKEN_FILE=/etc/openmo-skillhub/publish-token
node admin.mjs list-submissions
node admin.mjs show '<投稿 ID>'
node admin.mjs approve '<投稿 ID>' --sha256 '<核对过的 ZIP SHA-256>'
node admin.mjs reject '<另一条待审投稿 ID>' --reason '请先移除不应公开的个人信息'
node admin.mjs withdraw 'community-<短名>'
```

### 上线和回退

1. 确认官网支持签发、限时兑换与账号撤销。备份 `index.json`、`objects/`、`submissions/` 和服务配置。使用同一套打包产物，按 SHA256SUMS 核验全部文件，包含 LICENSE.txt。
2. 保留 systemd 的默认拒绝网络策略。仅在需要启用投稿的环境，以单元覆盖配置为官网解析出的可信地址增加精确的 `IPAddressAllow=` 条目。若主机的 DNS 解析器不在回环地址，另行限制到所需解析器。确认 DNS 或 CDN 地址变化后能同步调整。无须将数据目录或服务端口对公网开放。
3. 同步更新 Nginx 的 http 层和 server 层两个配置文件，先执行 `nginx -t`，通过后再重载。确认外部管理路径始终返回 404，普通登录凭证在市场入口返回 401，公开读取与下载不传递身份头。禁止在访问日志记录认证头与提交内容。
4. 联调时仅对隔离实例设置 `Environment=OPENMO_SKILLHUB_COMMUNITY=1`，重载单元并重启该实例。用两个测试账号验证待审不可见、人工批准、版本更新、撤销与下架，验收后再决定是否对正式服务启用。发布功能关闭时，写路由始终拒绝，已上架的公开技能仍可读取。
5. 回退时去掉启用变量并重启以清除会话，先保留可读取社区归档的服务版本。更早的只读程序不认识社区条目，如需降级，配套恢复备份并保留新增的归属与审核台账。
