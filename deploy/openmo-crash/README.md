# OpenMo 崩溃摘要

桌面和手机共用 `POST https://relay.openmo.dev/api/crashes/v1`。仅此路径对外开放。客户端在「设置 → 关于 → 自动发送崩溃摘要」中单独征求授权，默认关闭。此选择只对本机当前账号有效。关闭或退出账号会中止发送，清除待发送队列。重新开启时从新的授权时间开始。

## 数据范围

每次请求提交一条摘要。包括随机事件编号、UTC 小时、客户端版本、平台、系统主版本、处理器架构、固定的错误分类和可用的代码行列号。只传入预设的错误类型，未知值显示为 unknown。设备信息只能区分平台和架构。行列号为 0 表示未知。客户端不传账号、设备编号、对话、文件、路径、密钥、原始错误消息、堆栈和崩溃转储。

- 桌面端在下次启动时读取已有的退出标记。abnormal_exit 表示异常结束，可能包含外部强制终止。系统休眠、正常退出和不完整标记不会计为已确认的崩溃。
- Android 复用已有的 Java 异常和系统进程退出记录。iOS 使用 MetricKit 提供的诊断，排除开始时间早于授权的报告区间。系统可能延迟交付，也可能没有可用报告。
- 前台运行时也能接收界面和脚本异常。发送失败后会退避重试，网络恢复或客户端再次进入前台时尝试补发。只保留最近 7 天内、开启授权之后的待发摘要，最多 24 条。同一事件重试使用相同的编号。
- 接口是匿名写入，不能证明来源。请把次数用作排查线索。服务端按编号去重，不保存 IP、请求头和原始请求，最多 10 万条，每小时清理已接收满 30 天的记录。达到容量上限后返回 503。0.0.0 保留给测试探针，不计入正式统计。

## 查看后台

使用已有的管理权限登录中转服务器。以下命令分别查看最近 7 天的统计和导出近 30 天的只读页面。页面无需联网即可打开。下载后在本机查看，不要放进公共站点。统计按发生次数列出前 200 组。

```sh
sudo python3 /opt/openmo-crash/server.py report --days 7
umask 077
sudo python3 /opt/openmo-crash/server.py html --days 30 > openmo-crashes.html
```

## 部署和复核

需要 Python 3.10 或以上以及 systemd。仅使用标准库。使用独立服务与状态目录，不读写中转或插件市场的数据。从仓库根目录执行测试。

```sh
python3 -B -m unittest discover -s deploy/openmo-crash -v
```

在服务器上从已核对的部署目录安装文件。先备份旧文件和站点配置。启动前会校验服务脚本的摘要。

```sh
install -d -m 755 /opt/openmo-crash
install -m 644 server.py nginx-location.conf /opt/openmo-crash/
(cd /opt/openmo-crash && sha256sum server.py > SHA256SUMS)
install -m 644 openmo-crash.service /etc/systemd/system/openmo-crash.service
systemctl daemon-reload
systemctl enable --now openmo-crash
systemctl is-active openmo-crash
```

在 Nginx 的 http 层添加一次请求速率配置，在 relay.openmo.dev 的 HTTPS server 块内引用路径配置。

```nginx
limit_req_zone $binary_remote_addr zone=openmo_crash:1m rate=2r/s;
```

```nginx
include /opt/openmo-crash/nginx-location.conf;
```

运行 `nginx -t`，通过后运行 `systemctl reload nginx`。服务只监听 127.0.0.1 的 47831 端口，数据留在 /var/lib/openmo-crash。对提交路径发 GET 应返回 405，POST 空 JSON 对象应返回 400，合法报告应返回 204。回退时只移除此处的 Nginx 引用和限速区，检查配置、重载再停用独立服务。保留数据目录。
