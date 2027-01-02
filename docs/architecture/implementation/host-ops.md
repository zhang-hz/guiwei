# 宿主 ops 实现

本文回答“公网 VPS 上的 `ops` 由哪些脚本与文件组成、公开的 11 个核心运维子命令、受支持的 CDN/维护态/发布下载子命令及内部原语各自的参数/退出/幂等/审计契约是什么、部署/回滚/备份/恢复如何分步执行与补偿”；宿主 Caddy、入口证书、ACME 与其它宿主站点属于服务器 ops，不在本控制面的脚本、状态或命令面内。它位于实现层的宿主控制面，向上承接[宿主控制面设计](../operations/control-plane-design.md)的命令面、权限与失败语义，向下补充脚本、状态文件、锁与退出码级契约。相邻文档：构建与发布产物见 [ci-workflows.md](./ci-workflows.md) 与[发布与信任](../operations/release-and-trust.md)，部署与回滚规则见[部署设计](../operations/deployment-design.md)，备份对象与 RTO/RPO 口径见[备份与恢复](../operations/backup-restore.md)，站点目录与指针语义见[站点版本管理](../operations/static-asset-versioning.md)，执行顺序见[公网环境运维手册](../operations/production-runbook.md)。本文只补充实现契约，不重复上述文档已定义的规则。

## 1. 目标与边界

`ops` 是公网主机 guiwei 交付面的唯一运维入口：入口脚本按白名单分派到固定内部脚本，以 root 运行，只写受控目录，并把每次变更的结构化结果落到状态、历史与审计。它不管理宿主入口。

- **单入口**：`/usr/local/bin/ops` 指向仓库 `infra/prod/scripts/ops.sh`；内部脚本是实现细节，不接受外部直接调用。
- **不构建**：镜像、站点与迁移包来自发布产物或本地兜底暂存目录；主机不编译前端、不构建镜像、不从源码发布。
- **入口不归本栈**：宿主 Caddy、入口 TLS/ACME 与宿主站点由服务器 ops 管理；`ops` 不安装、不校验、不重启宿主 Caddy，也没有 caddy 子命令。
- **身份外置**：`_env.sh` 只保存占位默认；真实主机、域名、生产路径与 ACME 邮箱由宿主 `/etc/example/ops-env-values.sh` 提供（可由 `GUIWEI_OPS_ENV_VALUES` 覆盖），示例见 `infra/prod/ops-env-values.sh.example`。`/etc/example/ops-env` 与 `/etc/example/ops-env-values.sh` 是固定宿主协议路径；宿主文件缺失时使用占位默认，只允许本地/测试操作。加载实现记录 `OPS_ENV_VALUES_FILE`、`OPS_ENV_VALUES_LOADED`（文件存在且至少一个身份键被非空显式赋值时为 1）、`OPS_ENV_VALUES_ERROR`（显式路径不存在/不可读/是目录）与 `OPS_ENV_VALUES_PROVIDED`（文件非空显式赋值的键名）；`ops_env_resolve` 在错误非空时退出 3，`/dev/null` 是显式“无身份”的测试隔离（`LOADED=0`）。`ops_env_require_production_identity` 只在 `OPS_ENV_NAME=production` 时生效：要求文件已加载且 HOST、DOMAIN、BASE_URL、ROOT、PROJECT、CERT_MODE、UNIT_PREFIX、CONFIG_DIR、OSS_ENV_FILE、OSS_ENABLED、CDN_ENABLED、ACME_EMAIL 由文件非空显式赋值，`OPS_ENV_OSS_ENABLED` 必须为 1，`CDN_ENABLED=1` 时再加 CDN_DOMAIN、CDN_ORIGIN、CDN_PROFILE、CDN_CERT_NAME；缺失时列出键名并退出 3，`OPS_ENV_OSS_ENABLED` 不为 1 时同样退出 3；dev 直接返回 0。`ops.sh` 的写路径经 `runtime_env_write`（先 `runtime_env` 再调用该守卫）：`bootstrap`（非 `--check`）、`backup`、`deploy`（非 `--dry-run`）、`rollback`（非 `--list`/`--dry-run`）、`restore`、`release fetch`、`gc`（非 `--dry-run`）、`maintenance pause|resume`、`cdn` 变更动作、`account`、`labels-backfill --apply`、`db-repair --apply`、`library export|import stage|import apply|profile cutover`、`agent run`、`drill`；只读命令保留 `runtime_env`：`status`、`doctor`、`_env-check`、`verify`、`backup lifecycle --status`、`maintenance status`、`cdn status|verify|cert-status`、`rollback --list`、`library status|import preview|profile preflight` 与所有 `--dry-run`。
- **参数白名单**：只接受固定 schema 的 flag；不接受任意 shell 字符串、任意 Compose 文件、仓库外路径或环境变量覆盖。
- **读写分离**：`status`、`doctor` 与只读查询不持变更锁、不触碰运行面；变更命令串行执行。
- **失败安全**：无法证明目标状态时停止，不清理受保护对象，不猜测恢复点，不用重试覆盖原失败记录。

非目标：不提供发布状态机、跨机租约、远程控制台、通用任务执行器与 Web 发布/回滚/恢复入口；管理台只能读状态快照并提交固定低风险队列操作。

## 2. 脚本布局

```text
infra/prod/scripts/
  ops.sh                 # 入口：全局环境选择、固定命令表分派、参数白名单、root 校验
  _env.sh                # 环境占位表、宿主身份加载与 production 写命令身份守卫、选择顺序与 fail-closed 校验（不读写 secrets）
  _lib.sh                # 环境派生路径、日志、compose 封装、原子写、segment 合并、容器健康查询
  _oss.sh                # OSS 凭据加载、上传/下载、对象清单记录与按记录对账、解冻轮询、保留清理
  ops-bootstrap.sh       # 目录、权限、入口链接、systemd 单元与队列安装（按环境参数化）
  ops-doctor.sh          # 自检清单与 --json 输出（按环境单元前缀/secrets 清单）
  ops-cert-status.sh     # CDN 证书段采集（入口证书不在本栈）
  ops-status.py          # 状态聚合与原子写
  ops-backup.sh  ops-verify.sh  ops-drill.sh  ops-restore.sh
  backup-baseline.py                     # 备份基线判定：计数 → normal/fresh-minimal/可诊断拒绝
  backup-state.py                        # 备份/校验状态失败安全合并（lastFailure/lastVerifyFailure）
  ops-backup-lifecycle.sh                # OSS 备份 bucket lifecycle 查询/幂等应用（30 天保留）
  backup-lifecycle.py                    # lifecycle 规则规范化、合并与漂移/冲突计算（纯标准库）
  _local-archive.sh                      # 隔离本地归档定位、manifest/摘要/可解析性校验
  ops-backup-local.sh                    # 未启用 OSS 环境的隔离本地归档（部署前数据点 + dev ops backup）
  local-archive-restore.sh               # 一次性 PostgreSQL 隔离恢复执行器（drill / 隔离 restore）
  restore-check.sh  restore-db.sh        # OSS 演练隔离恢复与生产恢复子步骤
  publish-site.sh  rollback-site.sh  site-gc.sh  site-manifest.py
  deploy.sh  deploy-preflight.py        # 部署预检与写路径编排；本地 bundle 只读校验
  _deploy_initial.sh                    # 空白主机首次基线：空白判定、空库启动、db-rebuild 与成功后基线备份
  deploy-backup-gate.py                 # 部署前备份按 kind 校验：OSS URI 与 backup.json 记录/对象数、本地目录可读、fresh 门禁证据
  fresh-backup-gate.py                  # fresh 部署备份门禁（最近备份/verify/RPO/远端可读，只读）
  db-rebuild.py                         # 受控重建目标库 public schema、bundle 迁移、minimal seed 与计数校验
  maintenance.sh                        # 维护态 pause/resume/status 与 ops/maintenance.json（deploy 内部复用）
  control-plane-install.py              # 控制面归档校验、逐文件 diff/备份/原子安装与恢复；默认 production、unit-prefix 默认取宿主 values；写已安装版本记录
  control-plane-guard.py                # 控制面 revision/能力守卫：默认保持、显式安装并拒绝降级
  release-fetch.py                      # GitHub Release/镜像下载、摘要与元数据校验、原子暂存（release fetch）
  ops-library.sh                        # 系统库 artifact 导出/导入/对账：secrets 组装环境后调用宿主 CLI
  service-config-check.py               # compose 服务期望配置与运行容器比较（postgres 配置同步；纯标准库、只读）
  apply-migrations.py                    # bundle 迁移包前向应用（与运行时迁移运行器同口径）
  rollback.sh                           # 镜像与站点回滚编排（默认保留控制面；含 schema 兼容门禁）
  ops-gc.sh  gc-plan.py                 # 保留清理执行器与只读保留计划（bundle/镜像/站点/过程目录）
  ops-preview.sh                         # 开发环境预览站点部署/播种/状态（站点级；不碰镜像/DB/控制面）
  preview-seed.py                        # 预览账号与演示数据幂等播种（真实 API + root-only secrets）
  ops-agent.sh                          # 队列代理入口
  ops_agent.py                          # 队列消费：白名单动作、过期/幂等/超时、结果/历史/审计
  ops_control_proxy.py                  # 本机控制代理：Unix socket 状态投影与固定队列协议
  redact.py                             # 审计/日志文本脱敏（连接串、Bearer/Cookie、私钥、JWT、密钥类键值）
  cdn.sh                 # CDN 状态/源站/缓存/证书/刷新（受支持命令）
  cdn-cache-rules.py     # 缓存规则权重/路径优先级契约、Functions 载荷与回读对账（纯标准库）
  cdn-asset-url.py       # 入口资源引用 URL 规范化：绝对 URL/相对路径解析（纯标准库）
  cdn-verify.py          # CDN 缓存验收断言：200/编码/命中/Age/摘要与入口 no-cache（纯标准库）
仓库构建入口：scripts/ci/release-build.mjs（本地 release bundle；开发/构建机执行）
```

| 文件组 | 职责 | 直接调用者 |
|---|---|---|
| `ops.sh`、`_env.sh`、`_lib.sh` | 入口分派、环境身份与校验、路径派生、日志、原子写、Compose 与健康查询 | 人工、systemd、其他脚本 |
| `ops-backup.sh`、`backup-baseline.py`、`backup-state.py`、`ops-backup-lifecycle.sh`、`backup-lifecycle.py`、`_oss.sh` | 全量备份、基线与空库判定、备份/校验状态失败安全合并、远端校验、解冻与下载、OSS 保留；lifecycle 受管规则的查询、漂移/冲突计算、幂等写回与回读 | `backup`/`verify`/`drill`/`restore`、部署前备份、队列备份、`backup lifecycle` |
| `_local-archive.sh` | 隔离本地归档定位、ID 校验、manifest/SHA256SUMS/`pg_restore --list`/媒体可读性校验 | `ops-backup-local.sh`、`ops verify`、`ops drill`、`ops restore`、`ops gc` |
| `ops-backup-local.sh`、`local-archive-restore.sh` | dev 隔离本地归档写入与自校验、保留清理；一次性 PostgreSQL 隔离恢复（容器/卷/隔离媒体）与计数对账 | `ops backup`（dev）、`deploy`、`ops drill`、`ops restore` |
| `publish-site.sh`、`rollback-site.sh`、`site-gc.sh`、`site-manifest.py` | 站点版本安装、指针切换、清单维护、保留清理（内部原语） | `deploy`、`rollback`、`gc` 内部调用 |
| `deploy.sh`、`deploy-preflight.py`、`apply-migrations.py` | bundle 解析与只读预检、部署前备份编排与按种类校验、控制面安装/恢复、postgres 运行配置同步、站点版本安装、迁移应用、单槽替换、健康门禁、站点切换、自动回滚；fresh 模式下串接维护态、数据库重建与 seed；initial 模式下串接空白判定、空库启动与数据库基线 | `deploy` |
| `_deploy_initial.sh` | 空白主机只读判定（site/current、site/releases、本项目 postgres/api/worker 容器、安装 override 时的 renderer 容器、prod-pg、api 端口 3000）、从 prod-db.env 读取目标库身份、启动空 postgres、空库校验、调用 `db-rebuild.py` 完成迁移与 minimal seed、成功后生成基线备份 | `deploy --initial` |
| `deploy-backup-gate.py` | 部署前备份恢复点按种类校验：OSS 目标 URI 与 `backup.json` 的 `lastBackup`（目标/`status=ok`/`verified=true`/对象数）、本地归档目录存在可读、fresh 的 backup-id 与门禁证据；未知种类拒绝 | `deploy` |
| `release-fetch.py` | GitHub Release/镜像来源计划、下载、SHA256/元数据/`fetch.json` 校验、`deploy-preflight.py` 预检、原子暂存与来源记录 | `release fetch`、`deploy --fetch` |
| `fresh-backup-gate.py` | 只读核对 `--backup-id` 是最近备份、verified、verify 晚于备份、RPO 内、OSS listing 对象/大小或本地归档摘要可用 | `deploy --fresh-db` |
| `db-rebuild.py` | 目标库身份校验、仅重建 `public` schema、bundle 迁移、minimal seed、迁移版本/条数/seed 计数校验 | `deploy --fresh-db`、`deploy --initial` |
| `maintenance.sh` | 受控停写/恢复/状态；维护锁、`ops/maintenance.json`、审计、schema 兼容门禁 | `maintenance`；`deploy --fresh-db`（`--internal`，锁由 deploy 持有） |
| `control-plane-install.py` | 控制面归档与清单校验、revision 降级拒绝、同 revision 能力缩减拒绝（更高 revision 允许按新契约缩减）、安装路径白名单、逐文件 diff、安装前备份、原子替换、权限/属主校正、systemd 重载、新安装 timer 的 `enable --now`、控制代理重启、已安装版本记录写入与恢复；升级时按旧 `files` 清单备份并剪枝已移除的受管文件 | `deploy`、`rollback --with-control-plane`、主机重建/引导 |
| `control-plane-guard.py` | 读取 bundle 控制面归档与已安装版本记录，输出 `preserve`/`install` 计划；revision 更低、同 revision 能力缩减、状态缺失/损坏或归档不完整时退出 4；更高 revision 允许能力缩减并记录 warning | `deploy`、`rollback` |
| `service-config-check.py` | 比较 compose 服务期望配置与运行容器实际配置（镜像、用户、cap_drop/cap_add、pids、只读根、security_opt、privileged、init），输出 `ok`/`drift`/`missing` 与差异清单；只读，不重建容器 | `deploy` |
| `rollback.sh` | 镜像与站点回滚编排、默认保持控制面、`--with-control-plane` 版本守卫、schema 兼容门禁、失败前向恢复 | `rollback` |
| `ops-gc.sh`、`gc-plan.py` | 保留清理执行与只读计划：站点版本（委托 site-gc）、dev 隔离归档、队列/过程目录、release bundle 与 release 镜像 tag；持 `.gc.lock`，其它变更进行中时跳过；`--dry-run` 只输出计划、不写状态/审计/gc.json（仅持锁需要 flock 锁文件）；结果写 `ops/gc.json` 与审计 | `gc`；`deploy` 成功后的保留清理钩子；`ops-gc.timer` |
| `ops-agent.sh`、`ops_agent.py` | 队列消费：白名单动作、过期/幂等/超时、结果/历史/审计（systemd 内部） | `agent` |
| `ops_control_proxy.py` | 本机控制代理：只读状态投影、固定队列提交/查询、socket 权限 | `guiwei-ops-control.service`；API 经 Unix socket |
| `ops-preview.sh`、`preview-seed.py` | dev 预览站点的安装/切换/终检/失败恢复、预览账号与演示数据幂等播种、只读状态汇总 | `preview`（仅 dev；构建见 `scripts/ci/preview-build.mjs`） |
| `ops-doctor.sh`、`ops-bootstrap.sh` | 自检、主机初始化 | `doctor`、`bootstrap` |
| `redact.py` | 审计摘要/目标的文本脱敏；被 `_lib.sh` 的 `ops_audit_append` 在落盘前调用，不读取 secrets | `_lib.sh`、宿主单元测试 |
| `cdn.sh`、`cdn-cache-rules.py`、`cdn-asset-url.py`、`cdn-verify.py` | CDN provider（生产 aliyun / dev local-simulation）、域名状态、回源 Host/SNI 与缓存规则、CDN 证书检查/签发/部署/续期、站点 `/assets/` 与公开能力 `/api/v1/cdn/` 的资源刷新与一致性校验；证书签发依赖服务器 ops 的宿主 Caddy 响应 ACME webroot；缓存规则表/权重校验、Functions 载荷与回读对账；入口资源引用 URL 规范化（绝对 URL 只提取路径，相对路径按基址拼接）；浏览器风格 GET 的 200/编码/缓存命中/Age/摘要与入口 HTML `no-cache` 断言 | `cdn` |

控制面契约 `revision=5`：归档包含 `ops` 脚本、systemd 单元、compose、非密钥 env 模板与 SQL，不含入口反向代理配置；能力集合不包含 `bundle-caddyfile`（revision 4 的入口配置能力）。已安装 revision 4 的主机升级到 revision 5 时，安装器允许该次能力缩减，并按旧 `files` 清单备份、剪枝旧受管入口配置文件（旧安装路径位于 `app/infra/` 子树）；同一 revision 内仍拒绝能力缩减。目标 revision 低于已安装记录时安装器与守卫拒绝（退出 4），因此已安装 revision 5 的主机不能回退到 revision 4 控制面；应用与站点回滚默认保持当前控制面，仍可正常执行。`ops doctor` 不检查宿主 Caddy、80/443 归属或入口证书。

分派规则：入口只匹配一张固定命令表；新增命令必须同时补入口表、参数 schema、退出分类、审计与 `doctor` 契约检查，不能靠新增脚本被隐式暴露。运维变更命令分派前先按 `--env`、`OPS_ENV`、`/etc/example/ops-env` 的顺序解析目标环境，再加载 `_lib.sh`；`--help`、`help <命令>`、`_env-check`、`test` 与 `ci` 不要求 root，也不改变目标主机状态。`ci` 还要求本机不是 `.51`/生产宿主：它只在开发/构建机执行，构建实现位于仓库 `scripts/ci/release-build.mjs`，不读取目标环境 secrets。站点版本安装与切换（`publish-site.sh`、`rollback-site.sh`）是内部原语，由 `deploy`/`rollback`/`preview deploy` 调用，不存在公开的 `release`/`rollback-site` 子命令。`preview` 是仅 dev 的补充命令面：`build` 在构建机调用 `ops test --profile preview` 并打包同源站点 bundle，`deploy`/`seed`/`status` 在 dev 宿主复用官方站点原语与真实 API，不加载镜像、不迁移、不改控制面；production 一律拒绝，边界见[预览环境与预览 CI](../operations/preview-environment.md)。`cdn` 的子动作同样必须在固定白名单内，不能透传任意云厂商 CLI 参数。`ops test` 是唯一测试入口，不属于运维变更命令面，profile 与门禁见[CI 测试体系](../operations/ci-test-strategy.md)；`test` 子命令只解析 `.nvmrc` 对应的 Node 运行时并转发到仓库 `scripts/ci/ops-test.mjs`，参数、锁、超时与报告由该入口实现，`ops.sh` 不复制这些逻辑，实现契约见[测试编排实现](./test-orchestrator.md)。

目录权限契约：production 的 `$ROOT`、`$APP` 与 `$OPS_DIR` 期望 `0755`，`ops/history` 与 `ops/audit` 为 `0700`，`ops/queue` 为 `0770`；`secrets` 目录为 `0700 root:root`、文件为 `0600 root:root`；两套环境的 `deploy.env` 统一 `0600 root:root`，`secrets` 只检查存在性、属主与模式，不读取值。备份、校验、恢复、部署等写路径只维护自己的 `0600` 锁/状态文件，不得把 ops 根目录收紧为 `0700`；写路径结束后的目录模式必须与 `_lib.sh`/`bootstrap` 的期望一致，否则 `doctor` 的 `ops_mode` 失败。`ops/backup.json`、`deploy-history.json`、`maintenance.json` 等状态文件由对应命令原子写，不随目录模式变化。

## 3. 通用契约

### 3.1 参数与结果

通用 flag 只有五类：`--env dev|production` 为全局参数，必须位于子命令之前；`--json` 输出机器可读结果；`--dry-run` 仅用于支持只读预演的变更命令；`--yes` 用于要求显式确认的破坏性命令；`--help` 输出契约且无副作用。release tag、backup-id、站点版本与迁移版本按严格正则校验。

```json
{
  "schemaVersion": 1,
  "command": "deploy",
  "runId": "run_...",
  "environment": "public",
  "status": "succeeded",
  "startedAt": "<UTC>",
  "finishedAt": "<UTC>",
  "summary": {},
  "evidence": []
}
```

`--json` 与人类可读输出来自同一份内部结果，禁止两套判断。敏感值只出现键名、摘要或布尔状态。

### 3.2 退出码

| 退出码 | 语义 | 调用方处理 |
|---:|---|---|
| `0` | 成功完成并写审计 | 继续后续步骤 |
| `1` | 运行失败（校验、门禁、外部依赖、数据或恢复） | 保留失败证据，按证据修复后重试；不把重试成功覆盖原失败 |
| `2` | 参数或 schema 无效 | 修正调用，不重试 |
| `3` | 目标环境、权限或变更锁不匹配 | 立即停止并保留现场 |
| `4` | 能力未就绪或前置依赖缺失 | 不得伪造成功，不得用降级或跳过检查绕过 |

环境身份、选择顺序与两层 fail-closed 校验见[宿主控制面设计](../operations/control-plane-design.md) §2.2.1；本节只保留实现侧的退出码映射。

### 3.3 幂等键与审计

| 命令 | 幂等键 | 语义 |
|---|---|---|
| `deploy` | `deploy:<tag>` | 同一 release 重复部署复用已安装版本目录、已加载镜像与清单条目，不重复创建容器或目录；运行中返回正在执行的 run；fresh 重试可接管未结束的维护态并重新重建 |
| `maintenance` | `maintenance:<action>:<窗口>` | 已 `paused` 再 pause 只刷新状态；已运行且健康时 resume 不重启容器；resume 健康失败重新停写 |
| `rollback` | `rollback:<tag>:<site-version>` | 同一目标的重复回滚为幂等的指针恢复；schema 不兼容时拒绝且不改运行面 |
| `backup` | `backup:<label>:<窗口>` | 每次生成唯一 backup-id，不覆盖既有对象 |
| `backup lifecycle` | `backup-lifecycle:<rule-id>:<days>` | 受管规则已一致时不调用 `put-bucket-lifecycle`；写回后重新查询核对，重复执行不产生额外远端写 |
| `restore` | `restore:<backup-id>:<target>` | 同备份同目标返回原结果 |
| `agent` | `queue:<request-id>` | 重复请求返回原结果 |

每个变更命令追加一条审计记录：`auditId`、UTC 时间、操作者、命令、目标环境、runId、release/backup 标识、变更前后摘要、结果、错误分类与证据摘要。操作者取自 root SSH 会话或固定 systemd 单元身份，不接受调用方传入的任意字符串；审计写入 `ops/audit/`，不可由管理台修改。`summary` 与 `target` 在落盘前经 `redact.py` 脱敏（连接串 userinfo、Bearer/Cookie、私钥块、JWT、供应商 key 与密钥类键值），调用方仍不得主动传入 secrets。

变更锁覆盖 `deploy`、`rollback`、`restore`、`drill`、`backup`、`gc`、`maintenance`、`labels-backfill`、`db-repair` 与 CDN 证书续期；`gc` 以 `.gc.lock` 与部署/回滚/恢复/备份/演练/维护互斥，发现其它变更被持有时跳过清理且不视为失败（timer 场景），部署钩子在部署锁释放后执行；锁由宿主进程以 `flock` 持有，进程退出即释放，`.lock` 文件保留作失败现场。`.lock.info` 是诊断文件，记录 `lockId`、环境、进程号、开始时间、所在步骤，并标注 `stateSource=flock` 与“锁是否被持有以对应 `.lock` 的 flock 状态为准”；其中的 `state=held` 只表示写入时的持有者，进程异常退出后文件可能残留，不能单独作为锁被持有的证据。`deploy`/`rollback`/`maintenance`/`bootstrap`/`restore`/`backup lifecycle` 在退出路径调用 `ops_lock_release` 删除信息文件并关闭锁 fd（不改变 flock 的互斥语义）。fresh 部署同时持有 `.deploy.lock` 与 `.maintenance.lock`（附加锁 fd 8），`maintenance resume` 会先取维护锁再检查其它变更锁，避免重建窗口内启动应用。`status`、`doctor` 与只读查询不持锁。

## 4. 子命令

### 4.1 初始化、自检与状态

| 子命令 | 参数 | 职责与副作用 | 幂等 | 主要退出 | 审计 |
|---|---|---|---|---|---|
| `bootstrap` | `[--check] [--pre-deploy]` | 创建/修复目录与权限、写入/校验本机环境标识、安装 `ops` 链接与 systemd 单元、设置队列属主、启用 timer/path；dev 首次初始化生成非密钥 `deploy.env`；备份/校验 timer 在备份链路可用的环境启用（生产 OSS 或 dev 隔离本地归档）；发布产物清理 timer（每日 04:15）在所有环境启用；不生成 secrets。`--pre-deploy` 只做初始化：production 缺少 `deploy.env` 与必需 secrets 文件降为 WARN，其它目录/标识/权限/入口/单元/队列仍为 FAIL，并跳过末尾 doctor（summary `doctorResult=skipped`，命令 `result` 仍由失败项决定）；`--check` 与 `--pre-deploy` 互斥。apply 在解析后、任何写操作前经 `ops_env_require_production_identity` 要求生产宿主身份 | 是；`--check` 只读；变更时持 `.bootstrap.lock` 并写审计/历史 | 0/1/2/3 | 安装动作写摘要 |
| `doctor` | `[--json]` | 检查目录与权限、入口链接、secrets 权限、容器、单元、API 回环、磁盘、OSS、状态新鲜度；不检查宿主 Caddy 或源站证书；数据库不变量对账（`db.invariants`：差异 WARN、SQL 执行失败 FAIL）；只报告不修复 | 是 | 0/1 | 不写审计 |
| `status` | `[--json]` | 聚合 backup/cert/deploy 段、站点清单、队列与主机指标，原子写 `status.json` | 是，重新生成 | 0/1/3 | 不写审计 |

`doctor` 的失败项返回 `1`，告警不影响退出码；数据库不变量差异（`: 计数`）只报 WARN，SQL 执行失败才 FAIL；`status` 只读来源，生成失败时不覆盖上一份快照；读取方按 `generatedAt` 与读取错误显示过期或不可用。

### 4.2 数据面

| 子命令 | 参数 | 职责与副作用 | 幂等 | 主要退出 | 审计 |
|---|---|---|---|---|---|
| `backup` | `[--label L] [--no-prune]` | OSS 启用环境写 OSS 全量备份并远端校验；dev 写隔离本地归档并自校验；成功/失败在退出路径写脱敏审计 | 唯一 backup-id；本地归档按保留份数清理 | 0/1/3/4 | 是 |
| `backup lifecycle` | `--status [--json]` / `--apply [--dry-run]` | 查询 bucket lifecycle 并核对受管规则（前缀为备份前缀，Expiration 30 天）；apply 合并保留非重叠规则后幂等写回并回读；不删除现有备份对象；回读 JSON 只取首个文档（忽略 ossutil 尾部耗时行），解析失败不按空配置处理 | 受管规则一致时不写 OSS | 0/1/2/3/4 | 是 |
| `verify` | `[--backup-id <id>]` | OSS 远端列举与记录对账（名称/大小/ETag）；dev 复算本地归档摘要、manifest 与可解析性；成功/失败写脱敏审计 | 是，刷新校验结果并保留上次成功时间 | 0/1/2/3/4 | 是 |
| `drill` | `--latest\|--backup-id <id> --yes [--keep] [--timeout N]` | OSS 解冻下载；dev 一次性 PostgreSQL 恢复；计数与媒体对账、记录 RTO/RPO、清理隔离资源 | 每次新建隔离库/实例 | 0/1/2/3/4 | 是 |
| `restore` | `--from-oss\|--from-local --date latest\|<id> --target isolated\|production --yes [--allow-production] [--release-tag TAG]` | OSS 隔离/生产覆盖恢复；dev 仅 `--from-local --target isolated` 一次性实例预演，拒绝覆盖 live。生产恢复先 pause 维护态与安全点备份，按备份 `image_tag`（或显式 `--release-tag`）启动兼容 release，成功后 resolved、失败保持 paused 并记录 lastError | 同备份同目标返回原结果；维护态与锁保证串行 | 0/1/2/3/4 | 是 |
| `maintenance` | `pause [--reason R]` / `resume` / `status [--json]` | 受控停写：pause 停止 api/worker 并写 `ops/maintenance.json`；resume 按 deploy.env 当前镜像启动并做 schema 兼容门禁；status 只读。保留 postgres/renderer；`restore` 内部以 `--internal` 复用 pause/clear，失败时写入 `lastError` | 已暂停再 pause 不重复 stop；已运行且健康 resume 不重启 | 0/1/2/3/4 | 是（pause/resume） |

### 4.3 站点与发布

| 子命令 | 参数 | 职责与副作用 | 幂等 | 主要退出 | 审计 |
|---|---|---|---|---|---|
| `deploy` | `--release <release-id> [--dry-run] [--initial] [--fetch [--mirror URL]]`；`--fresh-db --backup-id <id> --confirm-fresh-db` | 从 `<根目录>/releases/<release-id>/` 解析已校验本地 bundle（`--fetch` 先经 `release fetch` 准备，缺省不联网），校验资产/commit/环境/资源与控制面 revision/能力；普通/fresh 另行校验当前容器/API 回环/迁移/备份/回滚点，initial 改为空白判定与 `prod-db.env` 目标身份。`--dry-run` 只读预检并退出；非 dry-run 执行部署前备份（OSS 或 dev 隔离本地归档）并按种类校验恢复点、控制面安装、postgres 运行配置同步、站点版本安装、迁移、单槽替换、健康门禁、站点切换与提交，失败自动回滚镜像与站点。fresh 模式先跑备份门禁、停写、仅重建目标库 schema、bundle 迁移与 minimal seed，再复用同一部署段；失败保持维护态。initial 模式用于空白主机首次基线：要求 bundle 含 control-plane 与 seed，空白检查命中退出 3；启动空 postgres、由 `db-rebuild.py` 完成迁移与 minimal seed，再复用控制面/站点/镜像/健康/切换段；无回滚点，失败不自动回滚也不恢复控制面，保留控制面/容器/数据卷现场并输出 `OPS_DEPLOY_INITIAL_FAILED=1`；成功后生成基线备份 | `deploy:<release-id>` | 0/1/2/3/4 | 是 |
| `rollback` | `--release <release-id> [--site-version V] [--with-control-plane] [--dry-run]`；`--site-only [--site-version V]`；`--list` | 校验回滚点、控制面守卫与 schema 兼容后切回镜像与站点，健康检查后写历史；**默认保持当前控制面**，`--with-control-plane` 才安装目标控制面；镜像缺失时从保留 bundle 重新加载；`--site-only` 只切站点，`--list` 只读 | `rollback:<release-id>:<site-version>` | 0/1/2/3/4 | 是 |
| `release fetch` | `<tag> [--mirror URL] [--source-order github,mirror\|mirror,github] [--github-base URL] [--json]` | 从 GitHub Release 或镜像下载六资产、`SHA256SUMS`、`build-info.json`、`release.json`；复算摘要、调用 `deploy-preflight.py` 完整预检后原子暂存到 `releases/<tag>/` 并写 `fetch.json`；失败零残留，不部署、不构建、不覆盖已校验暂存 | `release-fetch:<tag>` | 0/1/2/3/4 | 是（只写暂存与审计） |
| `library` | `export [--out DIR]` / `import --artifact <dir\|tar.gz\|oss://...>` / `status [--limit N]` | 组装目标环境 secrets 的 `DATABASE_URL`（compose 主机名改写为容器 IP）、宿主 `MEDIA_ROOT`、`OPS_OPERATOR_ID` 与 `OPS_LIBRARY_ARTIFACT_DIR` 后调用宿主 CLI（`$APP/apps/cli/dist/main.js`）；export 写 artifact 根目录，import 写库/媒体并发布快照，status 只读对账 artifact/台账/快照/媒体；不写 SQL、不打印 secrets | import 以 releaseVersion/摘要幂等（CLI/service 保证）；export 同内容幂等 | 0/1/2/3/4 | 是（宿主 `library.<action>`；import 另写 `clay.library.import`） |
| `gc` | `[--dry-run] [--bundles] [--images] [--keep N] [--days D] [--previous-grace-hours H]` | 清理超保留站点版本、失效回滚链接、中断 staging、队列结果/日志、过期过程目录与历史；显式 `--bundles`/`--images` 时按只读计划清理保留窗口外的 release bundle 与 release 镜像 tag。保护集合 fail-closed：current、keep 个最近 release（默认 1）、current 发布后 24h 宽限期内的 previous、宽限期内新产物、未成功部署且未满 days（默认 7）天的产物、容器引用镜像与无法证明归属的 tag；清单缺失/无 current 拒绝清理。删除保护的唯一事实源是该只读计划的 PROTECT 集合 + current：执行器对 bundle 目录与镜像 tag 复用同一保护判定，不维护第二份 previous 宽限策略；宽限期过后 previous 的 bundle 与镜像由计划一并列入删除，计划若把受保护对象列入删除则拒绝该对象并以 partial 退出。持 `.gc.lock`，其它变更进行中时跳过并以 0 退出；`--dry-run` 不删除对象、不写状态/审计 | 是（重复执行无剩余对象） | 0/1/2/3/4 | 是 |
| `ci` | `[--release-id ID] [--allow-dirty] [--asset-base-url URL] [--source local-fallback\|github-release]` | 开发/构建机构建本地发布包（GitHub Release 链未启用时的生产来源，或链启用后 GitHub 不可用时的兜底）：镜像、站点、迁移包、`SHA256SUMS`、`build-info.json`、`release.json` 写入 `.artifacts/releases/<release-id>/`；`github-release` 只允许 Actions + 语义化 tag + 干净树；不推送 registry、不传输、不部署 | 同一 release-id 重新构建时原子替换目录；失败保留 staging 与日志 | 0/1/2/3/4 | 构建日志与 bundle；不写目标主机审计 |

### 4.4 系统内部入口

| 子命令 | 参数 | 职责与副作用 | 幂等 | 主要退出 | 审计 |
|---|---|---|---|---|---|
| `agent` | `run` | 消费 `queue/requests/opreq_<uuid>.json`，只执行 `backup.start`/`backup.verify`/`ops.gc`/`certificate.renew` 四个固定 operation，写结果、队列历史与宿主审计 | `queue:<request-id>` | 0/1/2/3 | 结果文件、队列历史与审计 |

`agent` 仅由 systemd path 触发：请求必须是 `{schemaVersion:1, requestId:opreq_<uuid>, operation, requestedBy:usr_<uuid>, requestedAt, parameters:{}, expiresAt}`；非法请求移到 `.rejected` 并记录，不执行；已过期请求写失败结果且不执行；同一 requestId 已有结果时按幂等删除请求、不重跑；同 operation 的排队冲突由控制代理在入队前拒绝。动作命令由 `ops_agent.py` 固定映射，不接受请求携带命令/路径/参数。

控制代理 `guiwei-ops-control.service` 常驻监听 `/run/guiwei-ops/control.sock`（`0660`，组为 API 容器运行组），只实现 `status`/`submit`/`get`/`ping` 四个固定操作；API 容器只读挂载 `/run/guiwei-ops`，不挂载 `ops/` 与队列目录。

站点版本安装/切换不是子命令：`publish-site.sh`、`rollback-site.sh`、`site-manifest.py` 只作为 `deploy`/`rollback` 的内部原语，接收内部参数，不经过公开参数白名单，也不在帮助中列示。

### 4.5 CDN

| 子命令 | 参数 | 职责与副作用 | 幂等 | 主要退出 | 审计 |
|---|---|---|---|---|---|
| `cdn` | `status` | 查询 CDN 域名详情：源站、CNAME 与域名状态 | 是 | 0/1/3 | 否（只读） |
| `cdn` | `verify` | 从 `current/index.html` 解析首个带 hash 资源，经统一 URL 解析（绝对 URL 只校验协议/主机并提取路径，相对路径按 CDN 基址拼接）后，用浏览器 `Accept-Encoding` 连续 3 次 GET：断言 200 且无 `Content-Range`、后续 `X-Cache` HIT、`Age` 增长、`X-Swift-CacheTime` 为正、解压后 SHA-256 与源站一致；入口 HTML 断言 `no-cache`；回读 `path_based_ttl_set` 规则并核对权重/路径优先级，输出 `OPS_CDN_CACHE_WEIGHTS`；本地模拟同时校验 `/api/v1/cdn/` 规则存在，生产验收以入口首个 `/assets/**` 摘要为内容样本，公开媒体/模型资产不硬编码样本、只回读缓存规则 | 是 | 0/1/3/4 | 是 |
| `cdn` | `set-origin` | 回源改为 HTTPS:443，回源 Host 与回源 SNI 均设为主站域名；成组更新后做一次回源自检（资源引用先经统一解析，再按 HTTP 请求 CDN） | 是 | 0/1/3 | 是 |
| `cdn` | `set-cache` | 按路径设置缓存 TTL 与权重：`/assets/` 一年 immutable（权重 99），`/api/v1/cdn/` 一年 immutable（权重 98），入口/`sw.js`/挑战路径 0，`/static/` 一天，其余 0；具体路径权重高于兜底 `/`。写入前回读对账，一致时 0 变更；写入后轮询回读核对，存在未受管或重复规则时拒绝写入 | 是（规则一致时不写） | 0/1/3 | 是 |
| `cdn` | `cert-status` | 只读检查 CDN 证书有效期与自动续期状态；不检查入口证书，不强制续期、不上传证书 | 是 | 0/1/3/4 | 否（只读） |
| `cdn` | `cert-issue` / `cert-deploy` / `cert-renew` | 经服务器 ops 宿主 Caddy 响应的 webroot 签发 CDN 证书、上传并启用 HTTPS、续期后重新部署；证书文件不进入仓库与日志 | 是 | 0/1/3/4 | 是 |
| `cdn` | `refresh <url...>` | 提交 CDN 域名下 `https://<cdn>/assets/...` 或 `https://<cdn>/api/v1/cdn/...` 完整 URL 的刷新；拒绝空参数、其它域名/路径、query/fragment、上跳与重复斜杠；用于站点资源与已删除媒体/模型资产的边缘失效 | 是（重复提交等价） | 0/1/2/4 | 是 |

约束：`cdn` 的 `verify`/`set-origin`/`set-cache`/`cert-*`/`refresh` 在退出时写一条脱敏审计（成功与失败；只读 `status`/`cert-status` 不写），摘要只含 provider 与退出码。`cdn` 只操作 CDN 域名配置，不删除域名、不改 DNS；凭据只从 root-only secrets 读取，不打印访问密钥；`set-origin` 的源站端口、回源 Host 与回源 SNI 必须成组更新，缺失 SNI 时 HTTPS 回源会因握手无 SNI 失败。入口资源引用由 `cdn-asset-url.py` 统一解析：只接受 `/assets/**` 与同协议的绝对 URL；绝对 URL 不再拼接 CDN 域名，跨主机/跨协议、query/fragment、显式端口、空值与路径穿越一律 fail-closed；`verify` 与回源自检复用同一规则。`refresh` 的参数另按 CDN 域名下 `https://<cdn>/assets/` 与 `https://<cdn>/api/v1/cdn/` 完整 URL 校验，拒绝 query/fragment、上跳、重复斜杠与非法字符，不复用入口资源解析。公开能力 URL 删除后的边缘失效由 `refresh` 完成；传播完成前边缘仍可能返回旧副本，源站已按 404 处理。`verify` 的浏览器 GET 断言覆盖 br/gzip 编码变体与缓存命中：HEAD、identity 或首次 MISS 都不能作为通过证据；206/`Content-Range`、未命中、`Age` 不增长、缺少 `X-Swift-CacheTime`、摘要不一致或入口 HTML 非 `no-cache` 均失败，并输出 URL、尝试序号与关键响应头。CDN 配置与证书状态进入 `status` 投影。未启用 CDN 的环境（dev）由 local-simulation provider 处理只读动作：`status` 输出本地配置与能力摘要，`verify` 校验站点 `/assets/**` 内容 hash 与缓存 profile 并记录摘要幂等性，`cert-status` 只写未启用 CDN 的明确状态，不读取开发入口证书；`set-*`/`cert-issue`/`cert-deploy`/`cert-renew`/`refresh` 返回前置条件（退出 4），不访问生产 CDN、不伪造成功。生产 provider 为 `aliyun`，其凭据、域名、回源、缓存与回切需在公网环境验证。

缓存规则权重：`path_based_ttl_set` 的权重取 1–99，数值越大优先级越高，不是规则顺序；具体路径必须高于兜底 `/`，更长路径必须高于其路径前缀。规则表、权重校验、Functions 载荷与回读对账统一由 `cdn-cache-rules.py` 维护，`cdn.sh` 不保留第二份权重；`set-cache` 在写入前对账、写入后轮询回读，`verify` 把规则回读纳入失败门禁。配置档案 `assetScope`、`mediaScope` 与 `cacheRules`（含权重）写入 `ops/cdn.json`，`lastAction.detail` 记录权重摘要，供审计复核。

## 5. 状态、历史与审计文件

```text
/srv/example-prod/releases/<release-id>/
  app-<release-id>.tar.gz            # 本地兜底 bundle：API 与 Worker 镜像
  renderer-<release-id>.tar.gz       # renderer 镜像
  site-<release-id>.tar.gz           # 站点产物
  migrations-<release-id>.tar.gz     # 迁移包与清单
  control-plane-<release-id>.tar.gz  # 宿主控制面脚本/单元/compose/env 模板与安装清单
  seed-<release-id>.tar.gz           # minimal seed SQL 与清单（fresh 部署执行）
  SHA256SUMS
  build-info.json
  release.json
  fetch.json                         # 可选：下载/分发来源、来源尝试与降级事实（由 release fetch 写入）
/srv/example-prod/ops/
  status.json                # 聚合快照（管理台只读源）
  backup.json                # 备份/校验/演练段（OSS 语义）
  backup-local.json          # 未启用 OSS 环境的隔离本地归档段（非 OSS 权威口径）
  deploy.json                # 最近部署段
  cert.json                  # CDN 证书段（入口证书不在本栈）
  deploy-history.json        # 部署与回滚历史（追加写，保留最近 200 条；记录 controlPlane/freshDb 摘要）
  gc.json                    # 最近一次保留清理结果：时间、结果、策略与删除计数（0644，不含主机路径）
  control-plane-state.json   # 已安装控制面 release/commit/revision/能力/摘要（0644 root；守卫只读）
  maintenance.json           # 维护态（state=paused/resolved、reason、服务范围、schemaRebuilt、dbVersion）
  history/deploy-<UTC>/      # 部署证据：deploy.env.bak、pre-state.json、steps.tsv、各步骤日志、summary.json
  history/rollback-<UTC>/    # 回滚证据：deploy.env.bak、site-current.bak、摘要与日志
  queue/requests/opreq_<uuid>.json  # 管理台低风险操作请求（0600）
  queue/results/opreq_<uuid>.json   # 请求结果（0600）
  queue/logs/opreq_<uuid>.log       # 单次操作日志（0600，脱敏）
  queue/history.jsonl               # 队列历史（0600，保留最近若干条）
  audit/audit.jsonl          # 审计记录（只追加，0600）
/srv/example-prod/site/
  releases/<tag>/            # 不可变站点版本
  current -> releases/<tag>
  previous-<new-tag> -> releases/<old-tag>   # 切换时保留上一版本的回滚链接
  releases.json              # 版本清单与保留元数据
  .publish.lock              # 站点发布/清理互斥锁
```

| 文件 | 写入者 | 关键字段 | 损坏或过期语义 |
|---|---|---|---|
| `status.json` | `status` | `schemaVersion`、`generatedAt`、`releases{current,previous,cdnBase,updatedAt,manifest,retention,items[]}`、`backup{lastBackup,lastVerify,lastVerifyFailure,lastFailure,lastDrill,retention,rpoHours}`（dev 另有 `lastRestore`、`authority`、`history`）、`certificate`（仅 CDN 证书）、`system{diskUsedPercent（df 口径）,diskUsedPercentTotal,diskAvailableBytes,diskUsedBytes,diskTotalBytes,diskComposition{releases{count,bytes,keep},docker{images,imagesBytes,reclaimableBytes,reclaimable}},gc,timers[],ci,deploy,deployHistory[],maintenance}`、`actions{pending,running,recent}`、`warnings[]` | 生成失败不覆盖上一份，读取方按 `generatedAt` 与读取错误显示过期/不可用；解析失败视为损坏，命令停止并生成问题 |
| `backup.json` | `backup`/`verify`/`drill` | `lastBackup{at,status,label,remoteDir,dbSha256,verified,mediaFiles,baseline,baselineWarning}`、`lastVerify{at,status,objects,actualObjects,message,lastVerifySuccessAt}`、`lastVerifyFailure{at,status,message,attempt}`、`lastFailure{at,status,stage,error,attempt}`、`lastDrill{at,status,rtoSeconds,counts}`、`retention.days=30`、`rpoHours=24` | 新备份不重置校验/演练状态；失败只追加 `lastFailure`/`lastVerifyFailure`，不覆盖既有成功状态 |
| `deploy.json` | `deploy`/`rollback` | `tag`、`release`、`commit`、`siteVersion`、`deployedAt`、`lastResult`、`lastStage`、`lastReason`、`durationSeconds`、`environment`、`initial` | 仅作最近摘要，不作为回滚点真相 |
| `backup-local.json` | `ops-backup-local.sh`/`ops verify`/`ops drill`/`ops restore` | `lastLocalBackup{at,status,backupId,path,schemaMaxVersion,dbBytes,mediaBytes,mediaFiles,verified,release}`、`lastVerify{at,status,backupId,objects,bytes,lastVerifySuccessAt}`、`lastVerifyFailure{at,status,message,attempt}`、`lastDrill{at,status,backupId,runId,rtoSeconds,rpoSeconds,counts,cleanup}`、`lastRestore{...}`、`retention.keep`、`authority=local-archive-deviation` | 只描述隔离本地归档，不冒充 OSS 权威备份；失败只追加 `lastVerifyFailure`，不覆盖既有成功记录；OSS 启用环境不写该段 |
| `cert.json` | `ops-cert-status.sh` | `domain`、`status`、`notAfter`、`daysLeft`、`lastCheckedAt`、`message`、`mode`（`internal-ca`/`acme`，仅 CDN 证书展示语义；不表示源站/宿主入口证书） | 只表示 CDN 证书；未启用 CDN 标 `not-enabled`，采集失败标 `unknown`，不伪造期限 |
| `deploy-history.json` | `deploy`/`rollback` | `release`、`tag`、`sha`、`environment`、`operator`、`result`、`stage`、`reason`、`initial`、`at`、`startedAt`、`durationSeconds`、`siteVersion`、`previousTag`、`previousSiteVersion`、`database{before,bundleLatest,rollbackCapability{verdict,appliedMigrations,previousTag,note}}`、`backup`、`steps[]`、`controlPlane`、`freshDb`、`source`、`buildSource`、`fetch` | 只追加（保留最近 200 条）；失败与回滚记录不被覆盖；`initial` 为布尔字段，`deploy --initial` 记录为 true；`source` 取分发来源（`github-release`/`mirror`/`local-fallback`）、`buildSource` 保留构建来源、`fetch` 记录来源尝试与降级（均仅 deploy 记录填写；rollback 记录保留目标/前序 tag 与站点版本）；`operator` 取 root SSH 会话/固定 systemd 身份约定，不接受调用方传入 |
| `control-plane-state.json` | `control-plane-install.py`（部署/整包回滚） | `schemaVersion`（1 为旧记录；2 含受管文件清单）、`releaseId`、`commit`、`revision`（当前契约 5）、`capabilities[]`、`aggregateSha256`、`manifestSha256`、`artifactSha256`、`installedAt`、`files[]`（`schemaVersion=2` 的安装路径清单，升级剪枝依据） | 缺失只阻止 `--with-control-plane` 整包回退并告警；非法/损坏（含 v2 `files` 非法路径）阻止显式安装且 `ops doctor` FAIL；恢复时随安装前备份还原或删除 |
| `maintenance.json` | `maintenance`、`deploy --fresh-db` | `state`、`environment`、`operator`、`runId`、`reason`、`services`、`preserved`、`startedAt`、`updatedAt`、`schemaRebuilt`、`dbVersion`、`imageTag`、`previousStates`、`lastError` | 只由 ops 原子写；`paused` 时 api/worker 必须停写；`resolved` 保留最近一次记录供审计 |
| `history/deploy-<UTC>/`、`history/rollback-<UTC>/` | `deploy`/`rollback` | `deploy.env.bak`、`pre-state.json`、`steps.tsv`、`backup.log`、`fresh-db.json`、`initial-postgres.log`、`initial-backup.log`、`site.log`、`replace.log`、`healthcheck.log`、`gc.log`、`summary.json`、`site-current.bak` | 目录 `0700`；失败保留供排障，不自动删除 |
| `audit/audit.jsonl` | `bootstrap` 与各变更命令 | `auditId`、`at`、`operator`、`command`、`environment`、`runId`、`target`、`result`、`summary` | 只追加；不删除；不写 secrets；`target`/`summary` 经 `redact.py` 脱敏；`bootstrap` 仅在确实发生变更时追加 |
| `queue/*` | 本机控制代理、`agent` | 请求 `{schemaVersion,requestId,operation,requestedBy,requestedAt,parameters,expiresAt}`；结果 `{requestId,operation,action,status,exitCode,startedAt,finishedAt,message}` | 过期写失败结果且不执行；重复按幂等返回原结果；同 operation 入队冲突 |

写入纪律：状态、清单与审计使用“同目录副本 + `fsync` + 权限设置 + 原子 rename”；JSON 解析失败即状态损坏，命令停止并生成问题，禁止用默认值继续。站点版本目录安装后不改写；清单只由 `ops` 维护，`current`/`previous` 只由部署与站点回滚切换。

站点安装细节：解包到 `site/.staging-<version>-<pid>`，校验 `index.html`、`sw.js`、`manifest.webmanifest` 与资源摘要后整体移入 `releases/<version>/`；把既有 `current` 版本中缺失的 hash 资源硬链接进新版本（硬链接失败回退复制），保证旧标签页仍能取到旧资源；清单先记录版本但不改 `current`。

## 6. 部署

输入：release tag、app 镜像 tar（API 与 Worker）、renderer 镜像 tar、站点 tar、迁移包、控制面归档、minimal seed 包（fresh/initial 必需）、部署前备份点（普通/fresh；initial 不要求）。产物来自 GitHub Release 或本地兜底暂存目录，两者不混用；本地兜底来源是目标根目录 `releases/<release-id>/`，每个 bundle 同时包含 `SHA256SUMS`、`build-info.json` 与 `release.json`。`deploy-preflight.py` 只读复算基础四资产、控制面归档与 seed 包、两份元数据、站点入口、迁移清单与 seed 清单；`deploy.sh` 对普通/fresh 再核对环境身份、Compose 项目/服务、当前容器与 API 回环健康、磁盘/inode/内存、备份链路、迁移版本、变更锁与回滚点；initial 改为核对环境身份、Compose 项目/服务、磁盘/inode/内存、变更锁、空白判定与 `prod-db.env` 目标身份。bundle 内镜像引用与镜像 ID 由 `build-info.json` 读取，并在 `docker load` 后逐一核对。

`--dry-run` 是严格的只读合同：不写状态/审计/历史、不加载镜像、不改 `deploy.env`、不切换站点、不重启容器。fresh 模式的 dry-run 还输出完整重建计划（目标库、当前/目标迁移版本、seed 计数、步骤与失败语义），并只读调用备份门禁与 `db-rebuild.py --dry-run`；不写 `maintenance.json`。initial 模式的 dry-run 输出空白判定、目标库/用户、bundle 迁移版本、seed 计数、步骤计划、失败语义与基线备份安排；不启动 postgres、不重建数据库。预检失败按环境/锁（3）或产物/依赖（4）拒绝。部署写路径：

```text
预检与产物校验 → 取变更锁与部署前状态快照 → 部署前备份（OSS 或隔离本地归档，校验通过才继续）
→ 控制面安装/校验（逐文件 diff、安装前备份、原子替换、权限/属主校正、daemon-reload/重启控制代理）
→ postgres 运行配置同步（compose 目标与运行容器比较；漂移时 force-recreate postgres 一次并等待健康，保留数据卷）
→ 既有 current 纳入 releases 布局（仅旧布局首次部署）→ 站点版本安装（不切 current）
→ 数据库迁移（前向，schema 不回滚）→ docker load + 单槽替换 api/worker（启用 renderer override 时同时替换 renderer）
→ 容器与 API 回环健康门禁（含 API 契约探针）→ 原子切换站点 current → 公网站点终检 → 写部署历史与审计
```

fresh 写路径在“状态快照”之后插入受控段：

```text
取 maintenance 附加锁 → maintenance pause --internal（停 api/worker，写 maintenance.json）
→ 以 --backup-id 校验备份作为恢复点（不再生成部署前备份）
→ 解包 bundle migrations 与 seed → 仅重建 guiwei.public schema → apply-migrations.py（current=none）
→ 执行 seed/minimal-seed.sql（单事务）→ 校验迁移最高版本/条数/seed 计数 → maintenance mark-rebuilt
→ 继续控制面/站点安装 → 迁移（0 pending）→ 单槽替换（启动 api/worker；启用 renderer override 时同时启动 renderer）
→ 容器与 API 回环健康门禁（含 API 契约探针）→ 站点切换 → 终检（公网入口）；任一步失败保持维护态并输出恢复路径
```

initial 写路径在“状态快照”之后插入空白主机段：

```text
bundle 含 control-plane 与 seed（缺任一退出 4）
→ 环境/目标身份与 Compose 配置校验
→ 空白判定（site/current、site/releases、本项目 postgres/api/worker 容器、安装 override 时的 renderer 容器、data/prod-pg、api 端口 3000；命中退出 3）
→ 从 $SECRETS_DIR/prod-db.env 读取 POSTGRES_USER/POSTGRES_DB；必须是 guiwei|guiwei（否则退出 3）
→ 变更锁 → 资源检查
→ compose up -d --no-deps postgres → 等待 postgres healthy（180s）
→ 确认 guiwei.public 无业务表 → db-rebuild.py（bundle 迁移 + minimal seed）
→ 控制面安装 → postgres 配置同步 → 站点版本安装（跳过 --adopt-current）→ 迁移（0 pending）
→ 媒体目录属主 → docker load + 单槽替换（启动 api/worker；启用 renderer override 时同时启动 renderer）
→ 容器与 API 回环健康门禁 → 站点切换 → 终检（公网入口）→ 写部署历史（initial:true）
→ 保留清理 → 基线备份（dev 隔离本地归档 / production OSS；失败只 WARN）
```

| 步骤 | 动作 | 失败补偿 |
|---|---|---|
| 预检 | 环境标识、变更锁、磁盘/inode/内存、迁移版本、当前容器与 API 回环健康、上一 release 可回退、Compose 配置合法、bundle 资产与镜像 ID 可解析；initial 还要求 bundle 含 control-plane 与 seed，并通过空白判定 | 不修改运行面；释放锁并记录问题；initial 空白命中退出 3、缺归档退出 4 |
| 空白判定（initial） | `site/current` 不存在、`site/releases` 为空、本项目 postgres/api/worker 容器不存在、安装 renderer override 时 renderer 容器不存在、`data/prod-pg` 为空、api 端口 3000 未监听；只读 | 退出 3，不启动数据库、不写状态 |
| 状态快照 | 记录当前镜像 tag/ID、站点 current、数据库版本、`deploy.env` 摘要，保存 `deploy.env.bak`；initial 的空值照实写入 | 只读；失败不进入写路径 |
| initial 启动空 postgres | `compose up -d --no-deps postgres` 并等待 healthy（180s）；只启动数据库，api/worker 在镜像替换步骤启动 | 保留容器与数据目录现场；不自动回滚 |
| 部署前备份 | OSS 启用环境调用 `ops backup --label pre-deploy`，再按 `kind=oss` 核对 `backup.json.lastBackup`（目标/`status=ok`/`verified=true`/对象数）并调用 `ops-verify.sh` 做远端 listing 对账，只接受该备份目标；未启用 OSS 的环境（dev）调用 `ops-backup-local.sh` 生成隔离本地归档并自校验，再按 `kind=local-archive-deviation` 校验目录存在可读；fresh 复用 `--backup-id` 的预检门禁证据；initial 无既有数据，跳过并记录 `BACKUP_KIND=initial-none`；未知种类拒绝 | 中止部署，不进入迁移 |
| initial 数据库初始化 | 确认目标库 public schema 无业务表；`db-rebuild.py` 重建 schema、应用 bundle 迁移、执行 minimal seed 并校验版本/条数/计数 | 不自动回滚、不恢复控制面；保留已安装控制面、容器、数据卷与已执行版本；记录 `failed` 并输出 `OPS_DEPLOY_INITIAL_FAILED=1` |
| 控制面安装 | `control-plane-install.py --bundle … --backup-dir <state>/control-plane.bak`（`--environment` 默认 production，dev 必须显式 `--environment dev`；`--unit-prefix` 省略时从宿主 values 的 `OPS_ENV_UNIT_PREFIX` 读取，production 读不到即拒绝、dev 回退 `guiwei`，显式参数优先）：复核归档/清单，逐文件比较后只替换变更文件，安装前备份旧文件与控制前单元；校正 `0755`/`0644` 与 root:root；按 bootstrap 同组占位符（root/app/prefix/env label/api gid）渲染单元并原子写入 `/etc/systemd/system`；复核安装结果；单元变化时 `daemon-reload`，`ops_control_proxy.py` 或控制单元变化且单元运行中时重启并校验 active | 从安装前备份恢复旧控制面与单元；运行面未替换时只恢复控制面并记录失败，不重启容器；initial 不恢复（首次安装没有旧控制面），保留已安装控制面与现场 |
| 站点安装 | 旧布局 current 先经内部 `publish-site.sh --adopt-current` 纳入 `releases/`（硬链接，保留原目录）；initial 无既有 current，跳过该分支；新版本以 `--no-switch` 解包、校验、登记清单，`current` 不变 | 删除新目录；旧站点继续服务 |
| 迁移 | `apply-migrations.py` 按版本顺序执行 bundle 内前向迁移，写版本表并记录耗时；迁移后版本必须等于 bundle 最高版本 | 中止；已成功迁移保留；不向下迁移 |
| 单槽替换 | `docker load`、核对镜像 ID、更新 `GUIWEI_IMAGE_TAG`、`compose up -d --no-deps api worker`；叠加 renderer override 时同时替换 renderer；postgres 由前序配置同步步骤处理 | 恢复上一镜像；旧版本继续服务 |
| 健康门禁（切换前） | api 与启用的 renderer `healthy`；worker 有 healthcheck 时 `healthy`、未配置 healthcheck 时 `running`；`http://127.0.0.1:3000/healthz`、`/readyz` 200；未认证 `GET /api/v1/models` 返回 401 且 Problem `code=AUTH_REQUIRED`；不检查公网入口 | 普通/fresh 自动回滚镜像与站点；initial 无回滚点，保留当前容器与现场并输出 `OPS_DEPLOY_INITIAL_FAILED=1` |
| 站点切换 | 清单切到新版本后原子替换 `site/current`，旧版本记为 `previous` 并保留 `previous-<new-tag>` 回滚链接；initial 首次建立 current | 按实际指针回切旧站点；initial 无旧指针，保留当前切换结果与现场 |
| 终检（切换后） | 复核 `site/current` 目标；通过公网 `BASE_URL` 校验 `/` 200、入口摘要与 bundle `build-info.site.indexSha256` 一致、`/manifest.webmanifest` 与 `/sw.js` 200；任一失败阻断并自动回滚。`healthcheck.sh` 的公开入口/磁盘附加检查不阻断 | 普通/fresh 自动回滚镜像与站点；initial 不自动回滚，保留现场并输出 `OPS_DEPLOY_INITIAL_FAILED=1` |
| 提交 | 写 `deploy-history.json`、`deploy.json` 段、状态快照与审计；证据落盘后释放锁；initial 记录 `initial:true`、`database.before=none`、`rollbackCapability.verdict=no-current-db` | 失败记录不被覆盖 |
| 基线备份（initial） | 成功后 dev 调用 `ops-backup-local.sh`、production 调用 `ops-backup.sh`，作为下一次恢复点 | 只记 WARN，不回滚已提交部署；恢复点按常规备份与校验流程补齐 |

部署前备份的口径：OSS 启用环境以 OSS 为唯一权威存储；未启用 OSS 的环境（dev）使用 `$ROOT/backups-local/<UTC>-<label>/`（`db.dump`、`media.tgz`、`metadata.env`、`manifest.json`、`SHA256SUMS`），自校验摘要复算、`pg_restore --list` 可读与媒体归档完整，并在 manifest/审计中标注 `authority=local-archive-deviation`。本地归档只作开发部署前数据点，不构成生产 OSS 权威恢复点；`ops backup` 在未启用 OSS 的环境仍拒绝执行。

备份后置校验按 `BACKUP_KIND` 分派，不能假设备份产物总是本地目录：`oss` 的目标必须匹配 `oss://<bucket>/<prefix>/<backup-id>`，由 `deploy-backup-gate.py` 核对 `backup.json.lastBackup` 的 `remoteDir` 与部署前备份目标完全一致、`status=ok`、`verified=true`、`ossObjects` 与 `objects` 清单数量一致，随后 `deploy.sh` 调用 `ops-verify.sh` 以远端 listing 逐对象核对 size/ETag，并只接受输出中的 `OPS_VERIFY_OK` 等于该备份目标；`local-archive-deviation` 只校验绝对目录存在且可读可遍历，摘要与可解析性由归档写入时自校验负责；`fresh-gate` 校验 `--backup-id`、目标与预检门禁证据一致且门禁为 ok；未知种类直接拒绝。失败在部署证据目录保留 `backup-gate.json` 与 `backup-verify.log`，错误原因写入部署历史，不进入迁移。

站点安装细节：`--no-switch` 只安装不可变版本目录并登记清单，不改变 `current`/`previous`；同版本目录已存在且入口摘要一致时复用，摘要不一致立即拒绝（不可变版本冲突），不覆盖旧目录。既有 `current` 不在 `releases/` 布局时，首次部署先 `--adopt-current` 硬链接纳入版本目录，使旧版本成为可回滚的 `previous`。

fresh 细节：`maintenance.sh pause --internal` 只停 api/worker，保留 postgres/renderer；`db-rebuild.py` 只接受 `current_database()=guiwei` 且 `current_user=guiwei`，只执行 `DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;`，不删卷/容器、不连接其它库；迁移与 seed 都在目标库内执行，seed 失败整体回滚。重建完成后写 `maintenance.json` 的 `schemaRebuilt=true` 与数据库版本；部署成功或自动回滚恢复健康后调用 `maintenance clear`，失败则保留 `paused` 并打印 `ops restore` 与重跑 fresh 的恢复路径。

initial 细节：`deploy.sh` 先以 `prod-db.env` 的 `POSTGRES_USER`/`POSTGRES_DB` 构造 psql 命令（目标必须是 `guiwei`/`guiwei`），以 `compose up -d --no-deps postgres` 启动空库；`db-rebuild.py` 在目标身份复核后重建 `public` schema、应用 bundle 迁移与 minimal seed；成功后部署记录写入 `initial:true`、`previousTag`/`previousSiteVersion` 为空、`database.before=none`、`rollbackCapability.verdict=no-current-db`。数据库初始化或其余任一步失败都不自动回滚、不自动重试、不恢复控制面，保留已安装控制面、容器、数据卷与证据并输出 `OPS_DEPLOY_INITIAL_FAILED=1`；成功后 dev 以 `ops-backup-local.sh`、production 以 `ops-backup.sh` 生成基线备份，失败只 WARN。

迁移细节：迁移包解包到部署证据目录；`apply-migrations.py` 在单个 psql 会话内逐版本执行 `BEGIN; <DDL>; INSERT schema_migrations; COMMIT;`，checksum 为 LF 归一化内容的 SHA-256，name 为 `NNNN_<slug>.sql` 的 slug，duration_ms 取事务内耗时；会话持有 `hashtextextended('guiwei:migrate', 0)` 的 advisory lock，与运行时迁移检查互斥；条件迁移 `0011` 在 `EMBEDDING_ENABLED` 关闭时跳过。迁移成功即 schema 前进，健康检查失败也不撤销。

部署门禁分两段。**切换前**：api 与启用的 renderer 容器健康、worker 运行（有 healthcheck 时为 `healthy`，未配置 healthcheck 时为 `running`，其余状态 fail-closed）、`http://127.0.0.1:3000/healthz` 与 `/readyz` 200，以及未认证 `GET /api/v1/models` 返回 401 + Problem `code=AUTH_REQUIRED`；失败即中止，不切换站点。**切换后终检**：通过公网 `BASE_URL` 校验 `/` 200、入口摘要与 `build-info.site.indexSha256` 一致、`/manifest.webmanifest` 与 `/sw.js` 200，任一失败阻断并触发补偿。门禁不探测 `/api/v1/clay/version`。容器健康等待是有限超时轮询：先绑定服务名与超时值、再计算截止时间，超时返回非零并进入部署失败补偿，不无限等待。`healthcheck.sh` 的公开入口（`/`、`manifest.webmanifest`、`/docs`）、HTTP→HTTPS 与磁盘检查是附加证据，不阻断部署；入口证书、80/443 归属与 Caddy 续期不在本栈检查范围。

自动回滚先恢复旧控制面（安装前备份），再比对回滚目标镜像内迁移最高版本与当前 schema：一致则恢复 `deploy.env`（镜像 tag 与部署前文件模式）、旧镜像与站点指针，健康通过后写 `rolled-back`；不一致（旧应用不支持当前 schema）时不回退旧镜像，改为恢复该 release 运行并写 `forward-fixed`，避免运行面不可用；两者都无法恢复健康时写 `needs-operator` 并保留现场，不连续试错。initial 没有回滚点，`deploy_fail` 跳过 `auto_rollback` 与控制面恢复，只记录 `failed` 并保留控制面、容器、数据卷与现场。迁移成功后 schema 不回滚，数据库恢复只经 `ops restore`。

幂等：同一 release 重复部署的控制面文件级 diff 为零、复用已安装版本目录（入口摘要一致）、已加载镜像与清单条目；`site/current` 已指向目标时不再重复切换；不产生重复版本目录、容器或清单项。不同 release 并发时第二个请求在变更锁处返回忙，不插队、不部分执行。

内部测试缝：`deploy.sh --simulate-health-failure` 仅在 dev 环境可用、不出现在公开帮助，在站点切换后的终检阶段强制失败以验证自动回滚；生产环境传入按用法错误拒绝，不属于生产行为。

## 7. 回滚

`ops rollback --release <tag>` 默认只回退镜像与站点，保持当前控制面；不回退数据库：

1. 解析目标：bundle 存在时先经 `deploy-preflight.py` 做完整校验，再运行 `control-plane-guard.py` 计算控制面计划；默认 `preserve`，只有 `--with-control-plane` 才得到 `install`。镜像 tag 必须在本机存在，或从保留 bundle 加载并核对镜像 ID；站点版本取 `--site-version`，省略时取 `releases.json` 的 `previous`；目标站点目录与清单条目必须存在。
2. 控制面守卫：显式安装时要求目标 `revision` 不低于已安装记录、状态可用、归档完整；目标 revision 高于已安装记录时允许能力缩减并记录 warning，同一 revision 能力缩减仍退出 4。默认保持路径不读取/不写控制面文件，只把目标版本写入证据。
3. schema 兼容门禁：读取目标镜像内迁移包的最高版本，必须等于数据库当前最大版本；不相等时拒绝回滚（退出 4）并保持当前版本运行，不执行“试试看”的切换。
4. 取与部署共享的变更锁，保存 `deploy.env`、镜像 tag 与站点指针快照到 `history/rollback-<UTC>/`。
5. 显式安装控制面时：经同一安装器安装（备份当前控制面、单元与版本记录），单元变化时 `daemon-reload`，按需重启控制代理。
6. 切换镜像 tag 并重建 api/worker（启用 renderer override 时同时重建 renderer），健康检查通过后切换站点版本与清单指针，并通过公网入口 `/` 与 `manifest.webmanifest` 校验；`--site-only` 跳过镜像与控制面步骤，只切站点并校验入口。
7. 成功写 `lastResult=rolled-back`、部署历史（含 `controlPlane.status=preserved|installed` 与 revision）与审计；失败时自动前向恢复回滚前状态（仅在显式安装时恢复控制面、镜像 tag、容器与站点指针），恢复健康记 `forward-fixed`，否则记 `needs-operator` 并保留现场。目标 bundle 无控制面归档时保持当前控制面并记录。

`--list` 只读列出可回滚镜像 tag、保留 bundle、站点版本、当前 tag/站点与 schema。回滚不移动 tag、不覆盖资产、不删除失败版本，也不通过回滚命令恢复数据库。

## 8. 备份、校验、演练与恢复

四类命令的共同前置：目标环境有可用备份来源（production OSS，dev 隔离本地归档）、已有记录可解析；`drill`/`restore` 必须显式 `--yes`，生产恢复必须 `--allow-production`。OSS 环境走远端权威链路；未启用 OSS 的 dev 走 `$ROOT/backups-local` 隔离归档链路，并在证据中标注 `authority=local-archive-deviation`。

**备份 `ops backup [--label L]`**：OSS 环境取 `.backup.lock` → 预检（数据库、OSS 凭据、磁盘）→ 过程目录 `0700` → `pg_dump -Fc` 一致性快照 → 媒体归档 → 计数与迁移版本元数据 → `backup-baseline.py` 判定（`normal`/`fresh-minimal`/可诊断拒绝）→ `manifest.json` 与 `SHA256SUMS` → 上传到独占 `backup-id` 前缀（目录名由 UTC 时间戳、标签与随机后缀组成） → 远端逐对象大小/ETag 对账 → 清理超过 30 天的 OSS 备份 → 写 backup 段与状态 → 删除过程目录。过程目录分载荷与辅助目录：载荷目录只含固定 5 个对象（`db.dump`、`media.tgz`、`metadata.env`、`manifest.json`、`SHA256SUMS`）并整体上传，上传前校验集合与数量；基线判定件、运行日志与对象清单在辅助目录，不随上传、不进入 `backup.json.objects`。`fresh-minimal` 对应 schema 不低于 `0019`、无 Clay/系统模型、系统商品与条码非零的 fresh 基线，metadata、manifest 与 `lastBackup` 标注 `baseline=fresh-minimal`；空库、半初始化 seed 与 schema 不符拒绝生成恢复点。ops 根目录保持环境契约（production 0755），备份只保护自己的 0600 锁/状态文件，不收紧根目录。dev 环境同一入口委托 `ops-backup-local.sh`，写 `backups-local/<UTC>-<label>/` 并自校验，写 `backup-local.json`。部分上传或部分归档不构成恢复点；采集开始后失败只追加 `lastFailure`（阶段、错误与 attempt），既有成功状态不变；失败保留现场供诊断并由 `ops gc` 回收。

**生命周期 `ops backup lifecycle`**：`--status` 调用 `get-bucket-lifecycle`，核对受管规则 `guiwei-<环境>-backups-<天数>d`（前缀为 `GUIWEI_BACKUP_OSS_PREFIX/`，`Expiration` 30 天）；缺失、漂移或与其它前缀重叠规则冲突时退出 4。应用侧 `GUIWEI_BACKUP_OSS_RETAIN_DAYS` 与受管规则同为 30，配置漂移时 `ops backup` 与 `ops backup lifecycle` 输出告警，先同步 `backup-oss.env` 再继续。`--apply` 先取 `.backup.lock` 并拒绝并发变更，用 `backup-lifecycle.py` 合并保留现有非受管规则、只替换受管规则，再调用 `put-bucket-lifecycle` 写回并重新查询核对；规则已一致时不写 OSS。ossutil v2 的 JSON 输出可能附带 `elapsed` 尾行，查询先经 `backup-lifecycle.py extract` 只提取首个 JSON 文档；空输出、坏 JSON 或多义输出按失败处理并写审计。`--status`/`--apply`/`--apply --dry-run` 的成功、漂移、冲突与失败结论都写审计；失败返回非零并输出可诊断错误，不静默退出。`--apply --dry-run` 只输出计划。该命令不删除现有备份对象，也不改 bucket 存储类/权限；备份对象上传即 Archive，lifecycle 不做 transition。

**校验 `ops verify`**：OSS 环境读取最近或指定 backup-id 的记录，列举远端对象，逐一比对名称、大小与 ETag，拒绝缺失与多余对象；`backup.json.objects` 只来自载荷目录，日志/清单文件不参与对账；dev 环境复算本地归档 `SHA256SUMS`、manifest 结构/大小、`pg_restore --list` 与媒体归档可读性。全部通过才更新 `lastVerify` 与 `lastVerifySuccessAt`；失败只追加 `lastVerifyFailure`（目标、错误与 attempt），既有 `lastVerify` 与成功时间保持不变，命令按失败返回。OSS 环境的指定 backup-id 校验当前未实现时退出 4，不静默降级为最近备份。

**演练 `ops drill`**：OSS 环境解冻并轮询到对象可读 → 下载 → `sha256sum -c` → 用 `restore-check.sh` 在隔离库（`guiwei_restore_<UTC>`）与独立媒体目录恢复；dev 环境校验本地归档后启动一次性 PostgreSQL（与运行面同镜像、`--network none`、独立数据卷）恢复 → 核对迁移版本、核心表计数、媒体数量与只读业务查询 → 记录 RTO/RPO 实测值 → 删除容器、卷与过程目录。失败不更新 `lastDrill`，也不覆盖既有成功记录。

**恢复 `ops restore`**：默认 `--target isolated`，只读验证且不触碰生产；生产覆盖必须 `--from-oss --allow-production --yes`，顺序为：确认备份来自公网环境且摘要有效 → 取 restore 锁并与 deploy/backup 互斥 → 生成 `pre-restore` 安全点备份 → 按备份 `metadata.env` 的 `image_tag`（或显式 `--release-tag`）选择 release，要求所需应用镜像（api/worker，启用 renderer override 时含 renderer）存在且 API 迁移最高版本等于备份 schema → `maintenance pause --internal` 停止 app 写入并保留 postgres/renderer → 恢复数据库与媒体（数据库已存在时 `pg_restore --clean --if-exists`；旧媒体目录保留为 `data/files.pre-restore-*`）→ 校验恢复后数据库版本 → 更新 `deploy.env` tag 并启动该 release → 容器与 API 回环健康检查（`healthcheck.sh` 的公开入口/磁盘证据不阻断）→ `maintenance clear --result restored --db-version <恢复后版本> --image-tag <release>` 写 `resolved`，并把维护态的 `dbVersion`/`imageTag` 归一到恢复后状态。任一步失败保持 `paused` 并在维护态写 `lastError`，不自动换备份、不删除已恢复数据；干净失败保留下载目录供排障。dev 只接受 `--from-local --target isolated`，启动一次性实例做恢复预演并立即清理；`--target production` 直接拒绝。

**隔离本地归档 `ops-backup-local.sh`**：未启用 OSS 的环境（dev）的备份、校验、演练与隔离恢复入口。取 `.backup-local.lock` → `pg_dump -Fc` → 媒体归档 → 迁移版本与业务计数元数据 → `manifest.json`/`SHA256SUMS` → 摘要复算、`pg_restore --list` 可读与媒体归档完整自校验 → 原子改名到 `$ROOT/backups-local/<UTC>-<label>/` → 写 `ops/backup-local.json` 与状态快照。归档保留最近 5 份（可用 `--no-prune` 跳过清理），最近归档与最近成功演练/恢复引用的归档受保护；`ops gc --dry-run` 先列出保留/可清理项。manifest 标注 `authority=local-archive-deviation`，不写 `ops/backup.json`；它不是生产权威备份，OSS 凭据就绪后必须补跑 OSS 链路。

## 9. systemd timer 与 path

| 单元 | 类型 | 触发 | 执行 | 超时 |
|---|---|---|---|---|
| `${UNIT_PREFIX}-backup.timer` + `.service` | timer/oneshot | 每日 03:30，`Persistent=true`，随机延迟 5 分钟 | `ops backup --label scheduled` | 45 分钟 |
| `${UNIT_PREFIX}-backup-verify.timer` + `.service` | timer/oneshot | 每周日 04:30，随机延迟 5 分钟 | `ops verify` | 20 分钟 |
| `${UNIT_PREFIX}-ops-status.timer` + `.service` | timer/oneshot | 启动后 90 秒、每 300 秒 | `ops status` | 3 分钟 |
| `${UNIT_PREFIX}-ops-doctor.timer` + `.service` | timer/oneshot | 每日 05:10，随机延迟 10 分钟 | `ops doctor` | 5 分钟 |
| `${UNIT_PREFIX}-ops-gc.timer` + `.service` | timer/oneshot | 每日 04:15（晚于备份、早于自检），随机延迟 5 分钟 | `ops gc --bundles --images` | 15 分钟 |
| `${UNIT_PREFIX}-ops-agent.path` + `.service` | path/oneshot | `queue/requests/*.json` 出现时 | `ops agent run` | 60 分钟 |
| `${UNIT_PREFIX}-ops-control.service` | service/常驻 | 启动后常驻，失败自动重启 | `ops_control_proxy.py` 监听 Unix socket | 不适用 |

单元模板位于 `infra/prod/systemd/guiwei-<后缀>`，安装时按环境渲染为 `${UNIT_PREFIX}-<后缀>`（dev 前缀 `guiwei`，production 前缀 `example-prod`）。备份与校验 timer 在备份链路可用的环境启用：production 走 OSS，dev 走隔离本地归档；没有可用归档实现时才保持禁用。

单元以 root 运行，统一 `NoNewPrivileges=true`、私有可写目录、显式 `ReadWritePaths`（`/srv/example-prod`、`/var/tmp`、控制代理的 `/run/guiwei-ops`）与资源上限；控制代理使用 `ProtectSystem=strict`、`RuntimeDirectory=guiwei-ops`，只写 `ops/queue` 与运行目录。备份与校验降低 IO/CPU 优先级。失败写 journal、状态快照与问题，不进行无界重试。应用发布不能注册单元，应用容器不能调用 systemctl。

## 10. 失败语义与禁止事项

| 场景 | 行为 |
|---|---|
| 状态文件损坏或 schema 不符 | 命令停止并生成问题；不写空对象，保留现场；读取方显示不可用或过期 |
| 残留变更锁 | 核对进程、run 步骤与实际容器/指针后决定接管或拒绝；不直接删锁 |
| Docker/Compose 不可用 | 预检阶段终止，不部分替换 |
| systemd 单元缺失或被修改 | `bootstrap --check`/`doctor` 报告，阻止依赖该单元的变更 |
| 磁盘或内存不足 | 预检失败；禁止删除数据库卷、媒体数据或唯一恢复点 |
| 备份部分上传或远端校验失败 | 不构成恢复点；阻断依赖它的部署；保留对象供诊断 |
| 隔离本地归档失败或坏归档 | `.failed-*` 保留现场；verify 非零退出；drill/restore 拒绝消费；不生成成功记录 |
| 校验/演练失败 | 不刷新成功时间；生成问题；不把历史结论当作恢复能力证据 |
| 部署健康检查或终检失败 | 自动回滚镜像与站点；回滚目标与 schema 不兼容时恢复该 release 并记 `forward-fixed`；失败版本保留为证据 |
| 回滚目标镜像不覆盖当前 schema | 拒绝回滚（退出 4）并保持当前版本运行；不向下迁移、不删除旧镜像 |
| 回滚本身失败 | 自动前向恢复回滚前状态；恢复失败记 `needs-operator`、保留现场、转人工；不猜测恢复点 |
| 队列请求过期或重复 | 过期拒绝；重复按幂等返回原结果 |
| 状态快照过期 | 页面与命令显示不可用/过期；不显示健康空态 |
| CDN 回源、证书或缓存配置失败 | 命令返回失败并保留配置现场；主站同源入口不依赖 CDN，按固定动作修复后复核 |
| 宿主入口、入口证书或宿主站点异常 | 不在 `ops` 命令面；由服务器 ops 处置 |

命令启动时扫描未完成的 run 并核对实际容器、站点指针、迁移版本与残留目录：未切换前失败则清理新对象并标记失败；已切换后失败则检查健康并回滚；迁移已成功但旧应用不兼容时停止写入并转人工。不得通过删除 run 记录或锁文件“恢复”未知状态。

禁止事项：`docker compose down -v`；删除数据库卷、媒体数据或唯一恢复点；手工复制站点、编辑 `releases.json` 或切换 `site/current`；在 VPS 构建前端、镜像或安装前端依赖；直接运行 Docker、SQL、迁移脚本或仓库内部脚本；从开发环境复制数据、入口证书与 secrets；打印、记录或打包 secrets；删除审计、问题与回滚记录以“清理现场”；手工删除未知锁文件强行并发。

## 11. 扩展与维护

- 新增子命令：先定义参数 schema、退出分类、幂等键、审计字段与回滚语义，再补入口表、`doctor` 检查与本文；不能绕过入口直接暴露脚本。
- 新增 CDN 动作：先定义固定子命令、参数白名单、退出码与审计字段，再补 `cdn.sh` 与本节；不提供任意云厂商 API 透传。
- 调整保留：OSS 30 天、release bundle/镜像 `keep`（默认 1）与 previous 24h 宽限、站点版本 5 版/14 天、GitHub Release 20 个的改动只影响清理与门禁，不改变命令语义与文件格式；`ops gc` 的保护集合由站点清单、部署历史与容器引用计算，不接受调用方指定保护对象。
- 控制面升级：安装新实现后运行 `bootstrap --check` 与 `doctor`；升级失败保留旧入口继续服务，不自动切换到未验证版本。
- 多主机或多人运维属于扩展：先定义跨机锁、状态汇总与操作者身份，再改命令面；`ops` 的退出码、状态文件与审计格式保持不变。

## 12. 相关文档

[control-plane-design.md](../operations/control-plane-design.md)、[deployment-design.md](../operations/deployment-design.md)、[backup-restore.md](../operations/backup-restore.md)、[static-asset-versioning.md](../operations/static-asset-versioning.md)、[release-and-trust.md](../operations/release-and-trust.md)、[recovery-observability-design.md](../operations/recovery-observability-design.md)、[production-runbook.md](../operations/production-runbook.md)、[ci-workflows.md](./ci-workflows.md)；测试 profile 见[CI 测试体系](../operations/ci-test-strategy.md)，管理台只读边界见[管理台实现](./admin-console.md)。
