# OpenMo 插件转换与本地验收

离线转换器使用经过筛选的公开源码。它不安装插件、不启动第三方脚本、不使用签名密钥，也不向线上市场写入。输出统一列为社区候选，默认不安装。请在隔离目录完成审查后再决定哪些版本可以分发。

## 输入

在仓库根目录执行下文命令。当前工作区的输入目录是 `deploy/openmo-plugin-market/artifacts/`，受 Git 忽略。可用相同结构准备独立的输入目录。

- `upstream/<owner>/<repo>/` 存放 [lock.json](lock.json) 中各仓库对应提交的公开原文件。按清单中的相对路径保留原始字节，包括换行符。多个包可以共用同一提交。不要从已安装的插件目录、账号缓存或授权目录取材。
- `catalog/openmo.json` 和 `catalog/cindy.json` 分别是 OpenMo 与 Cindy 的公开目录快照。两份文件均为 `{"all":[{"ghostId":"example","version":"1.0.0","publisherKind":"personal"}]}` 结构。OpenMo 快照用于防止同名覆盖，Cindy 快照用于匹配公开社区版本。
- 刷新快照时，分别从 `https://relay.openmo.dev` 和 `https://plugin.cindy.app` 读取 `/api/plugins/catalog?scope=public&limit=100&counts=true&usage=none&organizationAdopted=include&usageMetric=calls-v3`。发送目标客户端版本头 `x-cindy-version` 和迁移头 `x-cindy-plugin-migrations: simulator-id-v1`。用 `parsePluginCatalogPage` 校验每页，按 `nextCursor` 传入下一页的 `cursor`，直到为空。将 `currentRelease.version` 映射到 `version`，确认唯一 ID 数等于 `counts.public`。
- 锁文件仅列入已核对根许可的 MIT 版本。摘要为按文件清单顺序依次拼接 UTF-8 编码的 `JSON.stringify([相对路径, 字节数])` 和文件原始字节后计算的 SHA-256。版本漂移、文件变化和符号链接会阻止转换。更新锁文件前需复核来源、第三方条款、图标使用范围和权限。

## 生成与验证

```sh
base=deploy/openmo-plugin-market
node --import tsx "$base/intake/convert.mts" "$base/artifacts" "$base/artifacts/next"
node --import tsx --test "$base/server.test.mts" "$base/intake/import.test.mts"
```

转换器要求新的输出目录。在每个 `next/community/<id>/` 独立作者目录运行 Cindy Forge 的源码预检和普通打包。将生成的 `<id>-<version>.cindy` 集中到单独的包目录。保留 `THIRD-PARTY-LICENSES.txt` 和 `OPENMO-SOURCE.json`。本批已经打好的包位于 `artifacts/preview/packages/`。

```sh
base=deploy/openmo-plugin-market
node --import tsx "$base/intake/verify.mts" "$base/artifacts" "$base/artifacts/preview/packages"
```

验收重新载入锁定输入，按文件比对包内容，包括 Forge 规范化的导航图标。以中文和英文执行桌面端安装前检查，然后在临时目录启动只监听 127.0.0.1 的市场，入库后重启，验证目录、搜索、解析、说明、下载校验值和默认安装策略。临时服务退出时清理测试数据。该流程不验证真实账号、外部 CLI、远程连接和后台任务。

## 本批适配范围

- [OpenAI 插件仓](https://github.com/openai/plugins) 的 Superpowers 取 4 项技能，Expo 取 11 项并拆成 3 包，Supabase 取 1 项 Postgres 技能。保留关联参考文档，移除对上游命令前缀和批量测试脚本的依赖。构建只接受列入清单的内容，不会迁移账号、托管应用、MCP 连接或钩子。
- Cindy 社区保留原有插件 ID、版本及作者信息。fx 依赖本机 CLI。Magpie Usage 面向 macOS 的 OpenMo 默认目录，需审核跨账号的数据库读取。Remote CLI Bridge 附公开示例配置，需审核 SSH 和本地进程权限。AGY Scout 移除了独立更新源，仍须评估常驻扫描与用量上报。TickTick 使用默认图标，需核实 OAuth 授权和服务条款。
- 公开仓库的授权范围需逐包核查。生产仓的主分支会触发自动签名和上架。未经审查不应合入，避免把本地试包、原始下载回执或自动签名当作审核凭证。
