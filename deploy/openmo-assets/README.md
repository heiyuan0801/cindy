# OpenMo 桌面资源

`https://relay.openmo.dev/cdn/` 提供静态文件。Nginx 只读本机目录，没有应用进程、用户会话或上游回源。目录索引关闭。语音模型、壁纸和版本化引擎包使用长缓存，清单和声明每次重新验证。只在原路径下提供字节完全相同的资源。

| 内容 | 来源和校验 |
| --- | --- |
| SenseVoice、Silero VAD、3D-Speaker | 桌面语音和 voice-input-core 的四个字节数及 SHA-256 |
| 八张静态壁纸 | 比对仓库 WebP 和资源清单。排除停用的角色素材 |
| Codex、Codex Package、Pi | 包内锁定四个平台的归档。Codex Package 还逐项核对文件名、长度、可执行权限和 SHA-256。Windows x64 和 Linux x64 使用工具清单固定的 OpenAI 原始包 |
| Claude Code | 清单只提供厂商直链，客户端校验平台、版本、长度和 SHA-256。服务器不分发此文件 |

## 生成和校验

在仓库根目录生成受信清单。更新资源前先核对上游许可、摘要和第三方声明。构建时从公开源取得已核准的文件，客户端不需要向这些源提交账号信息。

```sh
mkdir -p artifacts/openmo
pnpm exec tsx deploy/openmo-assets/plan.mts > artifacts/openmo/assets-plan.json
```

将清单与本目录脚本传至服务器的私有工作目录。选择一个全新版本目录。首次准备可以使用下面的引导源，复制已上线版本时改用 `https://relay.openmo.dev/cdn`。脚本仅允许这两个基础地址和清单指定的 OpenAI 发布文件。校验全部通过才可切换。首次失败后可在相同的未上线目录重试。

```sh
version=/var/lib/openmo-assets/versions/"$(date -u +%Y%m%dT%H%M%SZ)"
python3 -B sync.py assets-plan.json "$version" --origin https://hotfix.cindy.app/cindy
(cd "$version" && sha256sum -c SHA256SUMS.txt)
```

记录脚本最后打印的清单摘要。校验时使用独立记录的摘要。不得直接从待验站点读取期望值。脚本不会执行包内文件。

## 上线和回滚

将 `nginx-cdn-location.conf` 安装到 `/opt/openmo-assets/`，在 `relay.openmo.dev` 的 HTTPS server 块内加入 `include /opt/openmo-assets/nginx-cdn-location.conf;`。备份原配置，保留上个版本目录。确保 Nginx 对版本目录有读权限且无写入权限。换版时保留旧客户端所需的版本化文件，先用旧客户端的清单逐项验证兼容性。

```sh
base=/var/lib/openmo-assets
previous=$(readlink "$base/current" || true)
ln -s "$version" "$base/next" && mv -T "$base/next" "$base/current"
nginx -t && systemctl reload nginx
python3 -B verify.py assets-plan.json "$EXPECTED_SUMS_SHA256"
```

验证程序通过 HTTPS 下载每个文件，核对无重定向、大小、摘要、缓存策略、分段请求与目录访问限制。另行检查 `/api/device-link/relay/info` 和 `/api/plugins/health` 返回 200，`GET /api/crashes/v1` 返回 405。无需重启这三个服务。

如有异常，已有旧版本时执行 `ln -s "$previous" "$base/rollback" && mv -T "$base/rollback" "$base/current"`。首次部署则撤销新增 include 并执行 `nginx -t && systemctl reload nginx`。回滚后重复健康检查。
