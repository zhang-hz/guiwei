# 归位 GUIWEI 主机运维脚本

主机侧运维脚本（备份、恢复、外部探测）与 systemd timer 单元骨架。**本阶段只做 dry-run/静态验证，
不启动产品栈、不安装 systemd 单元**；正式启用属 P8（安装单元需要 sudo，先由 Lead/用户确认）。

| 文件 | 作用 |
|------|------|
| `backup.sh` | 每日备份：`pg_dump -Fc` + MediaStore 归档 + 配置/CA 快照 + SHA256 校验 + 保留策略；失败非 0 |
| `restore.sh` | 空环境恢复与演练：转储/媒体校验、空库检查、`pg_restore`、表数/schema_migrations/随机抽样校验、RTO 记录 |
| `probe-health.sh` | 外部探测：curl `/healthz`、`/readyz`，失败非 0；内部 CA 用 `--ca-cert` 显式信任 |
| `notify.sh` | 告警通知骨架：读 600 环境文件的 webhook，支持 generic/企业微信/飞书/ntfy；`--dry-run` 只打印 payload |
| `build-images.sh` | 镜像构建脚本：`--check` 静态校验（允许）、`--build` 本地构建、`--push` 推送（P8 用） |
| `systemd/example-backup.{service,timer}` | 每日备份定时器（主机 UTC 19:30 ≈ Asia/Shanghai 03:30 低峰） |
| `systemd/guiwei-probe.{service,timer}` | 每 5 分钟外部探测 |
| `systemd/guiwei-alert@.service` | 失败告警模板单元（由备份/探测单元的 `OnFailure=` 触发） |

## 演练（不触碰正式备份）

在 `.51` 上针对 **dev** 栈做备份/恢复 dry-run（不写入 `/srv/example/backups/prod`）：

```bash
# 备份 dry-run：写临时目录、跳过保留策略清理
bash /srv/example/infra/scripts/backup.sh --dry-run \
  --compose-file /srv/example/infra/dev/docker-compose.dev.yml \
  --db-env-file /srv/example/secrets/dev-db.env \
  --media-root /srv/example/data/files \
  --config-dir /srv/example/infra \
  --db-user guiwei --db-name guiwei_dev

# 恢复 dry-run：只校验转储与媒体归档可读、目标在线，不写数据
bash /srv/example/infra/scripts/restore.sh --dry-run \
  --compose-file /srv/example/infra/dev/docker-compose.dev.yml \
  --db-env-file /srv/example/secrets/dev-db.env \
  --db-user guiwei --db-name guiwei_dev \
  --dump <上一步临时目录>/db-guiwei_dev-*.dump
```

正式备份由 systemd timer 调用 `backup.sh`（默认 `--compose-file .../prod/docker-compose.yml`，
读取 `/srv/example/secrets/prod-db.env` 的键名，写 `/srv/example/backups/prod`）。

## 正式启用（P8，需要 sudo 确认）

```bash
# 复制单元并启用（需 Lead/用户确认 sudo 操作后执行）
sudo install -m 644 /srv/example/infra/scripts/systemd/*.service /etc/systemd/system/
sudo install -m 644 /srv/example/infra/scripts/systemd/*.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now example-backup.timer guiwei-probe.timer
systemctl list-timers 'guiwei-*'
```

## 告警通知（P8 启用）

- 通道最小实现：`notify.sh` + systemd `OnFailure=guiwei-alert@%n.service`（备份/探测单元已包含），
  不引入额外常驻服务；webhook 地址与类型只放 `/srv/example/secrets/alert.env`（600）。
- 干跑校验（不发送、不打印地址）：`bash notify.sh --dry-run --subject test --message "演练"`；
  配置缺失或发送失败均以非 0 退出，可被 systemd/上层脚本识别。
- 方案对比与推荐见 deploy-prep §告警通道（私有进度记录）。

## 纪律

- **禁止 `docker compose down -v`**：会删除数据库、内部 CA 与业务数据卷；备份与轮换都不使用它。
- 备份脚本不打印任何凭据；`prod-db.env` / `prod-api.env` 只在主机 0600 文件中。
- 恢复演练先 `--dry-run`，再在**隔离环境**执行 `--confirm`；禁止对在线生产库直接执行 `--force-nonempty`。
- 失败路径：脚本以非 0 退出并由 systemd 记录；告警通道与异地备份目标（OQ-08）待 P8 确定，见
  deploy-prep.md（私有进度记录）。
