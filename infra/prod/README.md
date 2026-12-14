# 生产级测试环境部署资产（infra/prod）

> 本目录是宿主 `ops` 与部署资产；同一套脚本与同一套无 Caddy 栈服务开发环境（开发主机）与生产级测试环境，目标环境由 `ops` 的环境身份（`--env`/`OPS_ENV`/`/etc/example/ops-env`）选择，不使用目录或主机名猜测。入口路由、TLS/ACME、CSP/安全响应头与其它宿主站点/宿主服务由各环境宿主的 systemd Caddy 承载，不在本仓库交付。
> 两套环境的目录、Compose 项目、secrets、证书与 CDN 配置相互独立，禁止混用；环境区分见 [AGENTS.md](../../AGENTS.md) §0 与[宿主控制面](../../docs/architecture/operations/control-plane-design.md) §2.2.1。
> 运维只通过 `ops` CLI；平台设计见 [devops-platform.md](../../docs/architecture/operations/devops-platform.md)，逐步操作见 [production-runbook.md](../../docs/architecture/operations/production-runbook.md)，备份/恢复见 [backup-restore.md](../../docs/architecture/operations/backup-restore.md)，静态版本与 CDN 见 [static-asset-versioning.md](../../docs/architecture/operations/static-asset-versioning.md)。
> 仓库只保留占位默认；真实主机、域名、生产路径与 ACME 邮箱由宿主环境文件提供，默认路径 `/etc/example/ops-env-values.sh`，可用 `GUIWEI_OPS_ENV_VALUES` 覆盖；示例见 `ops-env-values.sh.example`（CDN 启用时 16 个 / 禁用时 12 个 `OPS_ENV_*` 键，赋值行默认全部注释，复制为 0600 root:root 后取消注释并填写）。宿主文件缺失时 `ops` 使用占位默认，只允许本地/测试操作；生产写路径缺宿主 values 身份或 `OPS_ENV_OSS_ENABLED` 不为 `1` 时以退出码 3 拒绝（完整清单见下文“运维入口”）。

## 目录

| 路径 | 内容 |
|------|------|
| `docker-compose.yml` | 目标环境栈（api / worker / postgres；renderer 在 override）；通过 `--env-file /srv/example-prod/deploy.env` 注入目录、卷名与域名 |
| `docker-compose.renderer.yml` | Clay 渲染服务 override（renderer 内部网络 3210、worker 注入渲染配置；token 在 `secrets/renderer.env`，600） |
| `prod-vps.env.example` | `deploy.env` 模板（非密钥）：项目名、镜像 tag、站点域名、CDN 基址、宿主目录（服务器 ops 读取的站点/文档路径）、卷名、ops 目录 |
| `ops-env-values.sh.example` | 宿主身份 values 文件示例 → `/etc/example/ops-env-values.sh`（0600 root:root）：CDN 启用时 16 个 / 禁用时 12 个 `OPS_ENV_*` 键；赋值行默认全部注释，复制后取消注释并填写 |
| `backup-oss.env.example` | OSS 非敏感配置模板 → `/etc/example-prod/backup-oss.env`（600）：开关/bucket/endpoint/前缀/保留天数 |
| `ossutilconfig.example` | OSS 凭据模板 → `/srv/example-prod/secrets/ossutilconfig`（600；不入仓库/文档/日志） |
| `scripts/` | `ops` 入口、运维实现脚本、发布/CDN/恢复/健康检查脚本与公共库（见下） |
| `systemd/` | canonical systemd 单元模板（备份/校验/状态/操作队列/自检） |
| `ci/` | 自托管 CI：`install-ci.sh`（安装 bare 仓库 + post-receive hook）与 `post-receive` hook |

`scripts/` 组成：

- **公开入口**：`ops.sh`（安装为 `/usr/local/bin/ops`）。
- **运维子命令实现**：`ops-bootstrap.sh`、`ops-doctor.sh`、`ops-status.py`、`ops-backup.sh`、`ops-verify.sh`、`ops-drill.sh`、`ops-restore.sh`、`ops-gc.sh`、`ops-agent.sh`。`ops-cert-status.sh` 由 `ops status` 调用（只汇总 CDN 证书状态到 `ops/cert.json`）。
- **部署/发布/回滚实现**：`deploy.sh`、`_deploy_initial.sh`（空白主机首次基线的空白判定、空库启动、db-rebuild 与基线备份）、`rollback.sh`、`publish-site.sh`、`rollback-site.sh`、`site-gc.sh`、`site-manifest.py`；控制面安装/版本守卫为 `control-plane-install.py`、`control-plane-guard.py`；`build-images.sh` 为旧版构建脚本，发布入口不在本目录暴露。
- **CDN**：`cdn.sh`（状态/源站/缓存/CDN 证书/刷新；分发站点 `/assets/**` 与公开媒体/模型资产 `/api/v1/cdn/**`；ACME webroot 由服务器 ops 的宿主入口读取）。
- **恢复与健康检查**：`restore-check.sh`（隔离恢复演练）、`restore-db.sh`（受控数据库恢复）、`healthcheck.sh`。
- **公共库**：`_env.sh`（环境身份/选择/fail-closed 校验）、`_lib.sh`（环境派生路径/原子写/容器健康）、`_oss.sh`（OSS 上传/对账/保留/解冻/下载）。

> 上述实现脚本是 `ops` 的内部细节，不作为人工操作接口；生产操作只写 `ops` 命令。

## 主机目录布局

| 路径 | 内容 |
|------|------|
| `/srv/example-prod/app/infra/prod` | 控制面安装位置：`scripts/`、`systemd/`、compose 与 env 模板；由 `ops deploy`/`ops rollback --with-control-plane` 从 release bundle 的 `control-plane-<release-id>.tar.gz` 安装，不再手工同步 |
| `/srv/example-prod/site` | 站点版本：`releases/<version>/`、`releases.json`、`current`、`previous-*`；`acme-webroot/` 供 CDN 证书 HTTP-01（服务器 ops 的宿主入口读取） |
| `/srv/example-prod/ops` | 运维运行时：`status.json`、`backup.json`、`cert.json`、`deploy.json`、`deploy-history.json`、`queue/{requests,results,logs}`、`queue/history.jsonl`、`history/` |
| `/srv/example-prod/data` | `prod-pg`（数据库 bind 卷落点）与 `files`（媒体） |
| `/srv/example-prod/secrets` | 600 凭据：`prod-db.env`、`prod-api.env`、`ai.env`、`renderer.env`、`ossutilconfig` |
| `/etc/example-prod/backup-oss.env` | OSS 备份开关/地址/保留（600，非密钥） |
| 开发主机 `/srv/example/ci` | 自托管 CI：`guiwei.git`（bare）、`work/`、`logs/`、`artifacts/`、`status.json` |

## 运维入口（ops CLI）

`ops bootstrap` 会把 `app/infra/prod/scripts/ops.sh` 链接为 `/usr/local/bin/ops`（生产命令以 root 运行）。命令概览：

```text
ops [--env dev|production] <命令> [参数]

ops bootstrap [--check] [--pre-deploy]
                            初始化/校验主机（目录、环境标识、ops 链接、单元、队列；幂等）；
                            --pre-deploy 只做初始化，不要求运行面就绪
ops doctor [--json]         自检（docker/目录/权限/单元/timer/API 回环/磁盘/secrets/OSS）
ops status [--json]         汇总状态并原子写 ops/status.json（管理台数据源）
ops backup [--label L]      OSS-only 全量备份
ops verify                  校验最近一次 OSS 备份（远端对象对账）
ops drill ... --yes         从 OSS 解冻下载并做隔离库恢复演练（CLI）
ops restore --from-oss ...  恢复（CLI；生产覆盖需 --allow-production）
ops gc [--dry-run]          站点保留清理 + ops 历史/临时产物清理
ops deploy --release TAG [--dry-run] [--initial]
                            部署预检（--dry-run 只读）与单槽部署编排；--initial 用于空白主机
                            首次基线（bundle 含 control-plane+seed；无回滚点，失败保留现场）
ops rollback --release TAG [--with-control-plane]
                            回退镜像与站点版本（默认保留当前控制面；不回退数据库）
ops cdn ...                 CDN 状态/源站/缓存/CDN 证书/刷新（/assets 与 /api/v1/cdn）
ops ci ...                  构建兜底入口（构建链不可用时返回 4，不伪造成功）
ops agent run               处理管理台一键操作队列（systemd 触发，内部命令）

站点版本安装/切换（publish-site.sh、rollback-site.sh）是 deploy/rollback 的内部原语，不单独公开。
```

完整参数以 `ops --help` 与 [production-runbook.md](../../docs/architecture/operations/production-runbook.md) 为准。生产写路径（`bootstrap` 非 `--check`、`backup`、`deploy` 非 `--dry-run`、`rollback` 非 `--list`/`--dry-run`、`restore`、`release fetch`、`gc` 非 `--dry-run`、`maintenance pause|resume`、`cdn` 变更动作、`account`、`labels-backfill --apply`、`db-repair --apply`、`library export|import stage|import apply|profile cutover`、`agent run`、`drill`）在缺少宿主 values 身份或 `OPS_ENV_OSS_ENABLED` 不为 `1` 时以退出码 3 拒绝；只读命令（`status`、`doctor`、`_env-check`、`verify`、`backup lifecycle --status`、`maintenance status`、`cdn status|verify|cert-status`、`rollback --list`、`library status|import preview|profile preflight`、`--dry-run`）可使用占位默认。

## systemd 单元

| 单元 | 触发 | 动作 |
|------|------|------|
| `${UNIT_PREFIX}-backup.timer` → `.service` | 每日 03:30 | `ops backup --label scheduled` |
| `${UNIT_PREFIX}-backup-verify.timer` → `.service` | 每周日 04:30 | `ops verify` |
| `${UNIT_PREFIX}-ops-status.timer` → `.service` | 启动 90s 后、每 5 分钟 | `ops status`（写 `ops/status.json`） |
| `${UNIT_PREFIX}-ops-agent.path` → `.service` | `ops/queue/requests/*.json` 出现 | `ops agent run` |
| `${UNIT_PREFIX}-ops-doctor.timer` → `.service` | 每日 05:10 | `ops doctor`（结果进 journal） |

- 单元模板位于本目录 `systemd/guiwei-<后缀>`，由 `ops bootstrap` 按 `${UNIT_PREFIX}` 渲染安装；不要手工复制或改 unit 名。
- 备份/校验 timer 只在 OSS 备份链路可用的环境启用；dev 未启用 OSS 时安装但保持禁用。
- 重启主机后 timer/path 自动恢复；`ops doctor` 检查 active 状态与下次运行时间。

## 构建兜底与旧自托管 CI

发布产物由 GitHub Actions 或开发/构建机的 `ops ci` 构建；开发主机/生产主机只消费产物，不构建。

```bash
# 开发/构建机：构建本地 release bundle（不推送 registry、不部署）
bash infra/prod/scripts/ops.sh ci --allow-dirty
# 产物：.artifacts/releases/<release-id>/{app,renderer,site,migrations,control-plane}-<release-id>.tar.gz
#       SHA256SUMS、build-info.json、release.json、logs/
```

- `ops ci` 参数为 `[--release-id ID] [--allow-dirty] [--asset-base-url URL]`；旧 `--sha/--tag/--skip-build/--skip-deploy` 已移除。
- 部署消费 bundle 的流程见 `docs/architecture/operations/deployment-design.md` 与 `docs/architecture/implementation/host-ops.md`；主机只从 bundle 安装控制面（脚本、systemd 单元、compose 与 env 模板），不再手工 rsync；主机重建/引导按部署设计 §2.4 用同一归档做一次最小引导，空白主机随后执行 `ops deploy --release <release-id> --initial`，已有运行面主机执行普通 `ops deploy`。
- 控制面安装器默认 `--environment production`；dev 必须显式 `--environment dev`。省略 `--unit-prefix` 时从宿主 `/etc/example/ops-env-values.sh` 的 `OPS_ENV_UNIT_PREFIX` 读取（`GUIWEI_OPS_ENV_VALUES` 可覆盖路径）：显式参数优先，production 读不到即拒绝，dev 读不到回退 `guiwei`；values 未提供该键时才需显式传。
- 仓库不保存 registry 凭据。
- **权限/换行不变量**：脚本在 git 中必须 `100755`；Windows 手工打包必须 `git -c core.autocrlf=false -c core.eol=lf archive`，`ops bootstrap` 解包后会补 chmod。

## compose 与配置

```bash
# 目标环境栈（只读校验）
docker compose --env-file /srv/example-prod/deploy.env -p example-prod \
  -f /srv/example-prod/app/infra/prod/docker-compose.yml \
  -f /srv/example-prod/app/infra/prod/docker-compose.renderer.yml config -q
```

- `deploy.env` 由 `prod-vps.env.example` 复制并填写；`GUIWEI_CDN_BASE` 置为 CDN 基址后构建产物 `/assets/**` 走 CDN，入口/`sw.js`/manifest 留主站。
- CDN 分发站点 `/assets/**` 与公开媒体/模型资产 `/api/v1/cdn/**`；入口、`sw.js`、manifest 与私有媒体路由仍由主站提供。
- 凭据全部来自 `/srv/example-prod/secrets`（600）；仓库不含任何密码/密钥。
- 基础镜像只剩 postgres，按 digest 固定；更新流程见 [infra/docker/README.md](../docker/README.md)。
- OSS 备份配置模板与凭据模板见 `backup-oss.env.example`、`ossutilconfig.example`；凭据只存 VPS `secrets/ossutilconfig`。

### 宿主入口与静态目录契约（服务器 ops）

生产入口、TLS/ACME、HTTP→HTTPS、CSP/安全响应头与其它宿主站点/宿主服务由服务器 ops 的宿主入口承载，不在本仓库交付；guiwei 栈只提供可被反代的回环与静态目录：

| 契约 | 值 | 说明 |
|------|----|------|
| API 回环 | `127.0.0.1:3000` | compose 只发布宿主回环；宿主入口反代 `/api`、`/healthz`、`/readyz` 等 |
| 站点静态根 | `/srv/example-prod/site/current` | 服务器 ops 直接读取；版本切换仍只经 `ops deploy`/`rollback-site.sh` |
| 文档静态根 | `/srv/example-prod/docs` | 服务器 ops 直接读取；`ops deploy` 不写该目录 |
| CDN 源站 | `abcde.example.invalid` | 回源 HTTPS:443，由服务器 ops 的宿主入口终止 TLS |
| CDN 证书 | `cdn.abcde.example.invalid` | 由 `ops cdn cert-issue/cert-deploy` 管理，不是源站入口证书 |

开发环境（开发主机）使用同一契约：API 回环 `127.0.0.1:3000`，站点/文档目录为 `/srv/example/site`、`/srv/example/docs`，入口由开发主机的 systemd Caddy 读取与反代。

`ops deploy` 的预检与健康门禁直接探测 `127.0.0.1:3000`，终检公开校验站点/manifest；服务器 ops 的入口接管与静态目录读取必须先于首次部署就绪。从含入口容器的旧栈迁移时，先安装含新 compose 的控制面（或在维护窗口一次性更新 compose）使 api 发布回环端口，再执行 `ops deploy`。

## 铁律

1. **禁止 `docker compose down -v`**：会删除 `example-prod-pgdata`（数据不可恢复）。
2. 宿主入口证书、ACME 状态与其它宿主服务不属于 guiwei 栈；不得用本栈命令删除或重建它们。
3. 生产变更只经 `ops`；升级部署/恢复/演练/回滚仅 CLI，管理台只提供备份/校验/清理/证书续期一键操作。
4. 变更前保留回滚点：`ops deploy` 自带 OSS 备份点与旧 tag/site 记录；手工变更（CDN/环境）先备份。
5. secrets 只从 `/srv/example-prod/secrets`（600）读取；不在脚本/文档/日志/聊天打印。
6. 备份唯一权威存储在 OSS；生产服务器不保留备份副本，禁止手工在本机复制备份目录当回滚点。
7. 静态发布零手动：只经 `ops deploy --release`（内部安装站点版本）或受控构建链；禁止手工复制旧 assets、手工改 `releases.json`、手工切 `current`。
8. 首次 Passkey 注册后尤其禁止清空数据卷或重建数据库。

## 自检与验收

```bash
ssh prod-host 'ops bootstrap --check'
ssh prod-host 'ops doctor'
ssh prod-host 'ops status --json'
ssh prod-host 'systemctl list-timers --all | grep example-prod'
```

- `ops doctor` 校验 API 回环 `127.0.0.1:3000` 的 healthz/readyz；不检查宿主入口、公网证书或 80/443 归属。
- `healthcheck.sh` 保留容器、API 回环、公开站点/文档与 HTTP→HTTPS 跳转检查；入口跳转由服务器 ops 提供。
- 验收清单见 [production-runbook.md](../../docs/architecture/operations/production-runbook.md) §11。
- 部署事实（commit/digest/证书/演练数值）与变更记录见 docs/progress（私有进度记录）。
