# OpenMo 插件市场服务

面向 OpenMo 客户端的自托管插件市场服务，兼容 `@cindy/plugin-protocol` schemaVersion 2。

## Cindy 公开社区目录

设置 `OPENMO_PLUGIN_MARKET_CINDY_COMMUNITY=1` 后，服务在启动时和每 3 分钟用匿名请求拉取 Cindy 公开目录。默认访问 `plugin.cindy.com.cn`，访问失败时尝试 `plugin.cindy.app`。每次只接入 `scope=public`、`publisherKind=personal` 且没有组织和命名空间的条目。OpenMo 自有插件和已有清理记录优先，社区条目保留原 ID、作者和版本，不进入默认安装或官方引擎列表。

目录按整批更新。遇到分页不完整、重复 ID、总数不符或空社区目录时保留最近一次有效结果。成功刷新后，上游已撤下的条目退出目录，不发出删除用户本地数据的指令。服务在数据目录的 `community-index.v1.json` 中保留最多 24 小时可用的索引，临时图标地址只在内存中使用。索引超过有效期后只展示本地条目，直至恢复同步。

下载时由原站签发限时链接，客户端直连原站存储。市场核对插件和发布 ID、版本、文件大小及 SHA-256，不复制或重签社区包，不把客户端的登录信息发给源站。原站无签名的包维持未验证状态。此集成不绕过第三方账号授权，也不改变原发布者的许可条款。

检查 `GET /api/plugins/health` 中的 `pluginCount`、`community.count`、`community.state` 和 `community.updatedAt`。顶层 `updatedAt` 仍是本地目录写入时间。关闭开关并重启市场即可恢复仅展示自有目录，原有包和本地数据保留。

## 外部插件的本地审查

[转换与验收流程](intake/README.md)使用锁定版本的公开源码准备 OpenAI 技能包和 Cindy 社区候选。验收服务只监听回环地址，不接触线上发布凭据或用户的插件目录。

## 构建与本地测试

```sh
node --import tsx --test deploy/openmo-plugin-market/server.test.mts deploy/openmo-plugin-market/community.test.mts deploy/openmo-plugin-market/intake/import.test.mts
node deploy/openmo-plugin-market/build.mjs
```

打包产物位于 `deploy/openmo-plugin-market/dist/serve.mjs`，无外部 `node_modules` 依赖。

## 环境变量

- `OPENMO_PLUGIN_MARKET_HOST`：监听地址，默认 `127.0.0.1`
- `OPENMO_PLUGIN_MARKET_PORT`：监听端口，默认 `47830`
- `OPENMO_PLUGIN_MARKET_PUBLIC_ORIGIN`：对外 HTTPS 源站，如 `https://relay.openmo.dev`
- `OPENMO_PLUGIN_MARKET_DATA_DIR`：对象与目录数据目录，默认 `/var/lib/openmo-plugin-market`
- `OPENMO_PLUGIN_MARKET_PUBLISH_TOKEN_FILE`：发布密钥文件路径（权限 `0600`）
- `OPENMO_PLUGIN_MARKET_CINDY_COMMUNITY`：设为 `1` 启用 Cindy 社区索引，默认关闭

## 路由

- 公开只读：`GET /api/plugins/health`、`GET /api/plugins/catalog`、`GET /api/plugins/recommendations`、`GET /api/plugins/defaults`、`POST /api/plugins/resolve`、`GET /api/plugins`、`GET /api/plugins/:id`、`GET /api/plugins/:id/releases/:releaseId/download`、`GET /api/plugins/:id/reviews`、`GET /plugin-objects/:sha256`
- 受控发布：`POST /api/plugins/internal/publish`、`DELETE /api/plugins/internal/plugins/:ghostId`（要求 `Authorization: Bearer <token>`）
