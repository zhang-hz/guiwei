# 开发环境基础设施（infra/dev）

本目录只负责 **开发期** 的 `192.0.2.51` 主机资源：一个仅监听回环地址的 PostgreSQL 17 开发库。
产品部署栈（api、worker、部署库）使用独立 Compose 与独立数据目录，二者互不覆盖；入口 Caddy 由服务器 ops 在宿主运行，不在本仓库交付。

## 文件

| 文件 | 作用 |
|------|------|
| `docker-compose.dev.yml` | dev PostgreSQL 17 服务定义（镜像 `pgvector/pgvector:pg17-trixie`，预装 pgvector）；密码经 `env_file` 注入，本文件不含凭据 |
| `initdb/01-test-database.sql` | 首次初始化时创建测试库 `guiwei_test`（与开发库隔离） |
| `README.md` | 本文件：部署、操作与故障处理 |

## 镜像选型

dev 库使用 `pgvector/pgvector:pg17-trixie`：它是官方 `postgres:17`（Debian 13 / glibc 2.41）的同主版本
构建并预装 `pgvector` 扩展。必须选 `trixie` 变体：默认 `pg17` tag 基于 Debian 12（glibc 2.36），与既有
数据目录的 collation 版本不兼容，混用会出现 database collation version mismatch 并导致建库失败。

语义检索默认关闭（`EMBEDDING_ENABLED=false`），默认部署不安装 `vector` 扩展；只有 embedding=on 的
条件迁移（`0011_search_embedding.sql`）在显式开启时才执行 `CREATE EXTENSION vector`。若需回滚到官方镜像：
把 `docker-compose.dev.yml` 的 `image` 改回 `postgres:17` 并 `up -d`，数据卷与 PG 主版本不变。

## 前置条件

- 主机 `192.0.2.51`（`jump-host`，Ubuntu 26.04.1 LTS，Docker 29.7.2 + Compose v5.5.0），
  用户 `gmw` 在 `docker` 组，Docker 操作不需要 `sudo`。
- 主机目录 `/srv/example/{data,files,backups,secrets}` 已存在（属主 `gmw`，`secrets` 为 700）。
- 仓库外 secrets 文件已就位：主机 `/srv/example/secrets/dev-db.env`（0600）与开发机
  `C:\Data\Code\secrets\db.env`；两者含同一随机密码，**均不进入 git**。
- 开发机经 `scripts/dev/db-tunnel.ps1` 建立隧道后访问 `127.0.0.1:5432`。

## 首次部署（在主机上执行）

```bash
# 1) 同步本目录到主机（在开发机仓库根目录执行；用项目级 known_hosts 校验主机密钥）
#    scp -r infra/dev user@192.0.2.51:/srv/example/infra/

# 2) 确认 secrets 就位且权限收紧（内容不打印）
test -s /srv/example/secrets/dev-db.env && stat -c '%a %U:%G %n' /srv/example/secrets/dev-db.env

# 3) 创建数据目录并启动
mkdir -p /srv/example/data/dev-pg
docker compose -f /srv/example/infra/dev/docker-compose.dev.yml up -d

# 4) 等待健康并验证
docker inspect --format '{{.State.Health.Status}}' guiwei-dev-postgres
docker exec guiwei-dev-postgres pg_isready -h 127.0.0.1
```

`dev-db.env` 只包含三类键：`POSTGRES_USER`、`POSTGRES_DB`、`POSTGRES_PASSWORD`；
密码由 `openssl rand -hex 32` 在主机生成后直接写入文件（不经过命令行参数与日志）。

## 日常操作（在主机上执行）

```bash
DC="docker compose -f /srv/example/infra/dev/docker-compose.dev.yml"

$DC ps                                  # 容器状态与健康
$DC logs --tail=100 postgres            # 日志（json-file 轮转 10m × 3）
$DC restart postgres                    # 重启（数据在命名卷中，重启不丢）
$DC down                                # 停止并移除容器；卷保留
$DC down -v                             # 危险：连同 example-dev-pgdata 卷一起删除开发库数据
```

- 容器 `restart: unless-stopped`：主机重启或 Docker 重启后自动恢复。
- 数据库端口只发布到 `127.0.0.1:5432`，局域网设备无法直连；开发机只能经 SSH 隧道访问。
- 数据实际路径 `/srv/example/data/dev-pg`（命名卷 `example-dev-pgdata` 的 bind 落点）。
- 容器内时区为 UTC（`TZ=UTC` 由服务默认继承主机设置）；开发机与数据库的比较统一用 UTC 时间。

## 开发机隧道

```powershell
# 建立（默认动作）；成功后开发机 127.0.0.1:5432 即为主机 dev PostgreSQL
pwsh -File scripts/dev/db-tunnel.ps1
pwsh -File scripts/dev/db-tunnel.ps1 -Action Status   # 检查隧道与端口
pwsh -File scripts/dev/db-tunnel.ps1 -Action Stop     # 停止隧道
```

隧道使用 `C:\Data\Code\secrets\host.env` 中的主机地址与用户，主机密钥校验使用
`GUIWEI_SSH_KNOWN_HOSTS` 指定的项目级 `known_hosts`，不读写全局 `known_hosts`。
连接串从仓库外 `C:\Data\Code\secrets\db.env` 读取（`DATABASE_URL`），本仓库不保存密码。

## 边界与故障处理

- 本目录不启动 Caddy 容器、不修改防火墙、不部署 api/worker；80/443、TLS 与证书由服务器 ops 的宿主 Caddy 承载。
- 若 `docker compose up` 报 `env file ... not found`：说明 secrets 尚未写入主机，先补齐再启动。
- 若健康检查长期 `starting`：`docker logs guiwei-dev-postgres` 查看初始化错误；
  数据目录非空但缺 `PG_VERSION` 时需人工确认，不要直接执行 `down -v`。
- 若隧道端口被占用：先确认本机没有运行其它 PostgreSQL 服务占用 5432，再执行 `-Action Status`。
