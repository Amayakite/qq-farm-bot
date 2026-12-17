# 腾讯云实例自动发布

在 `Amayakite/qq-farm-bot` 的 `master` 上提交后，执行 `git push origin master` 即可。只保存在本地的提交不会上线。不要求开发机保持在线，也不用安装 Git 钩子。

## 从推送到上线

1. GitHub 用带 HMAC 签名的 `push` 通知把完整提交哈希发给现有 HTTPS 站点。[构建工作流](../../.github/workflows/farm-release.yml) 同时在 GitHub 托管的 Linux 机器上打包镜像和网页，成功后发布名为 `farm-<完整 SHA>` 的预发布版本。也可以在 Actions 中对 master 手动运行工作流。
2. 服务器的 `qq-farm-hook` 校验签名并记录提交。收到 `workflow_run.completed` 时，部署服务按通知中的运行编号和提交哈希核对结果，避开推送瞬间可能过期的分支或构建列表缓存。丢失通知、网络中断或主机重启时，systemd 定时器会独立补查，通常间隔约 4 分钟。
3. 部署服务直连 GitHub API，核对当前 master、指定工作流在这个 SHA 上的最新结果、快进关系、发布者和文件摘要。只有公开的文件内容会经过下载代理。下载支持分段续传，校验完成才能使用。临近切换时再次核对 master 和运行结果，跳过已被新推送取代的提交。
4. 后端输入与已部署版本一致时只换网页，活动图片按摘要复用。其他情况先导入 Linux amd64 镜像，检查内置页面和会话协议，避开正在进行的 QQ 登录，备份数据与日志，再仅替换业务容器。服务器不编译，也不自动升级会话宿主、NapCat 或 QQ 授权服务。
5. 检查 Docker 健康状态、HTTPS 页面版本、公开配置和入口脚本，全部通过后才更新 `deployed-commit`。若检查失败，自动恢复之前的网页指针或 Compose 配置和镜像。中断后下次运行会先恢复。回退保留当前账号数据，涉及数据迁移的变更需要单独评估兼容性。

## 查看进度

在面板地址后加 `/deploy` 即可查看只读状态页。发布中每 4 秒刷新，空闲时每 15 秒刷新。页面由独立接收器提供，只读服务器上的发布摘要，刷新不会消耗 GitHub API 额度，也不会触发更新。

GitHub 的绿色勾表示构建发布完成。线上实际运行的提交以服务器的 `deployed-commit` 为准，网页热更新后镜像标签可早于该提交。

```bash
cd /opt/services/qq-farm-classic
journalctl -u qq-farm-hook.service -u qq-farm-release.service --since '30 min ago' --no-pager
systemctl list-timers qq-farm-release.timer
cat deployed-commit ci-current.json
docker compose ps
```

| 情况 | 处理方式 |
| --- | --- |
| Actions 失败或取消 | 当前服务继续运行。修复后推送，或在 GitHub 上重新执行该构建。 |
| 下载或 API 暂时不可用 | 定时器会重试。可用 `./update.sh` 提前检查一次。 |
| GitHub 频率限制 | 服务使用公开仓库的匿名 API 额度。密集发布遇到限流时，旧版继续运行，额度恢复后由定时器补查最新的 master。避免连续手动重试。 |
| 希望提前验证镜像和网页 | `./update.sh --verify` 下载并校验产物、导入镜像，不切换应用。 |
| 切换失败并回退 | 查看 `ci-failed.json` 和对应的 `backups/ci-*/`。同一提交不会反复重启业务。修复后推新提交，或核对原因后执行 `./update.sh --retry`。 |
| 需要暂停发布 | 在部署目录执行 `touch ci-paused`。已开始的切换仍会完成。恢复时执行 `unlink ci-paused` 和 `./update.sh`。 |
| 会话协议不兼容或 master 历史被改写 | 保留旧版本，人工检查宿主兼容性或 Git 历史。常规代码回退可以用 `git revert` 后正常推送。 |

部署服务使用独占锁。下载缓存按文件名复用，自动清理只涉及本服务管理的旧静态目录，保留最近五份以及仍在使用的入口和回退目录。磁盘余量不足 2 GiB 时暂停新部署。定期检查旧镜像与备份的占用，备份可能含账号信息。

## 一次性安装或升级部署工具

这套脚本针对已有的 `/opt/services/qq-farm-classic`、Docker 命名卷、独立会话宿主及 Caddy 配置。路径、架构与服务名需要与脚本一致。首次接入还需保留 `source-multitenant` 中当前已部署提交的 Git 对象，以确定后端输入。普通应用发布不更新这些有主机权限的部署脚本。升级它们时，先审查代码，再从可信副本在服务器执行安装。

将 GitHub 仓库 Webhook 的随机密钥按原始字节保存在部署目录的 `github-webhook.key`，文件归 root 所有、权限为 `0600`，不要附加换行。Webhook 发送 JSON 到现有 HTTPS 入口的 `/_farm/github`，启用 TLS 验证，订阅 Pushes 和 Workflow runs。密钥不进入仓库、Actions 或代理。若只使用定时补查，可省略密钥和接收器，单独启用 timer。

```bash
# 在已审查的工具目录执行，将示例地址换成实际面板入口
bash install-hook.sh
bash install.sh https://panel.example.com:8996
/opt/services/qq-farm-classic/update.sh --verify
systemctl enable --now qq-farm-release.path qq-farm-release.timer
```

安装脚本先备份已有配置。接收器通过 Caddy 和 Unix 套接字工作，无需新增公网端口，也不需要给 GitHub 提供服务器的 SSH 密钥。仓库与发布产物当前为公开可读，改为私有前需要另行设计直连鉴权。应限制 master 写权限，并审查工作流、镜像和依赖的变更。
