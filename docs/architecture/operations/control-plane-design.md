# 宿主控制面设计

本文回答“公网 VPS 上的运维控制面由什么组成、命令如何被约束、状态/审计/队列如何落地”；它位于运维平台的第三层，是[运维平台总体设计](./devops-platform.md)中控制面平面的实现级契约，向部署、备份、站点与安全专题提供宿主入口。相邻文档：发布产物与信任见[release-and-trust.md](./release-and-trust.md)，部署执行见[deployment-design.md](./deployment-design.md)，备份恢复见[backup-restore.md](./backup-restore.md)，secrets 与日志脱敏见[runtime-security-design.md](./runtime-security-design.md)。

## 1. 边界与不变式

控制面是公网主机的根运维边界，由 `ops` CLI、仓库内的宿主脚本与 systemd 单元组成；它随应用仓库一起版本化，但运行位置、权限和生命周期独立于应用容器。

不变式：

1. **单仓同源、经发布产物安装**：`ops` 的实现脚本、systemd 单元与 compose 文件来自应用仓库的宿主目录，并随 release bundle 的控制面归档发布；目标主机只经 `ops deploy`/`ops rollback` 安装，不手工同步。部署时不把应用容器代码复制进控制面，也不允许应用提交在运行时改写已安装的控制面文件。
2. **root 管理**：控制面、systemd 单元、状态、审计、队列和 secrets 由 root 管理；应用容器不挂载这些路径，也不持有 Docker socket 或 systemd 接口。
3. **单一入口**：人工运维只调用 `/usr/local/bin/ops`；内部脚本是实现细节，不是受支持的公开入口。
4. **命令白名单**：命令不接受任意 shell 字符串、任意 Compose 文件、仓库外路径或任意环境变量覆盖；参数按固定 schema 校验。
5. **变更串行**：同一时刻只允许一个生产变更命令；不存在跨机租约、心跳或第二控制节点。
6. **证据驱动**：每个变更命令产生结构化结果、审计记录与运行证据；状态文件不是业务真相，不能替代对实际容器、站点指针与迁移版本的检查。
7. **失败安全**：无法证明目标状态时不继续、不清理受保护对象、不执行恢复，并留下可诊断错误。
8. **入口配置不在控制面**：宿主 Caddy、入口证书、ACME 与其它宿主站点由服务器 ops 管理；控制面归档与 `ops` 命令不安装、不校验、不备份入口配置，也不提供 caddy 子命令。

明确不提供（非当前设计）：独立控制面仓库与独立控制面发布、跨主机调度、发布状态机、通用任务执行器、远程控制台、任意命令代理、宿主入口配置管理。

## 2. 组成与职责

### 2.1 主机目录

```text
/usr/local/bin/ops                  # 宿主唯一入口，指向控制面实现
/run/guiwei-ops/control.sock        # 本机控制代理 Unix socket（API 容器只读挂载运行目录）
/srv/example-prod/
  app/infra/prod/                   # 控制面安装位置：scripts/、systemd/、compose、env 模板与 SQL
  ops/                              # 状态快照、控制面版本记录与队列/审计
  ops/history/                      # 部署历史、审计与运行证据索引
  ops/queue/requests/               # 管理台低风险操作请求（0600，控制代理写）
  ops/queue/results/                # 请求结果（0600，agent 写）
  site/                             # 站点版本、current/previous、清单
  data/prod-pg/                     # PostgreSQL 数据（卷 example-prod-pgdata 落点）
  data/files/                       # 媒体与派生文件
  secrets/                          # root-only 结构化 secrets
/etc/example-prod/                   # 非密钥运行配置：Compose 与 OSS 策略
```

| 路径 | owner | 权限 | 允许写入者 |
|---|---|---:|---|
| `app/infra/prod/scripts` | root | 目录 `0755`；`.sh`/`.py` `0755` | 控制面安装器（经 `ops deploy`/`ops rollback`）；应用容器不挂载 |
| `app/infra/prod/systemd`、compose、env 模板 | root | 目录 `0755`；文件 `0644` | 控制面安装器；单元由 `bootstrap` 渲染安装到 `/etc/systemd/system` |
| `ops/control-plane-state.json` | root | 文件 `0644` | 控制面安装器（成功后原子写；恢复时随安装前备份还原）；守卫只读 |
| `ops/`、`ops/queue` | root | `0755`/`0755` | `ops`（API 不挂载状态/队列目录；`history`/`audit` 保持 `0700`） |
| `ops/history`、`ops/audit` | root | `0700` | `ops`（审计只追加） |
| `ops/queue/requests`、`results`、`logs` | root 维护（目录属主由 bootstrap 按 api 容器 uid 兼容设置） | `0770` | 本机控制代理与 `ops agent`；API 容器不挂载 |
| `/run/guiwei-ops/` | root | `0770`（组为 api 容器运行组） | 本机控制代理；目录内 `control.sock` 为 `0660` |
| `site/` 与 `site/releases` | root | `0750` | `ops` |
| `data/prod-pg` | 数据库进程用户 | 由 Compose 管理 | PostgreSQL |
| `data/files` | 应用服务用户 | 最小所需权限 | api/worker 容器 |
| `secrets/` | root | `0700` | root；容器只读映射自身键文件 |
| `/etc/example-prod/` | root | `0755` | root；文件不含密钥 |

状态、审计与清单文件必须通过“同目录写入 + `fsync` + 权限设置 + 原子 rename”更新；JSON 解析失败视为状态损坏，命令停止并生成问题，禁止猜测默认值。

### 2.2 `ops` 子命令

`ops` 公开 11 个核心运维子命令：`bootstrap`、`doctor`、`status`、`backup`、`verify`、`drill`、`restore`、`deploy`、`rollback`、`gc`、`test`；`ci` 为构建兜底，`agent` 为 systemd 内部入口。`backup lifecycle` 是 `backup` 下的受控子命令（OSS 备份 bucket 生命周期查询/幂等应用，30 天保留）。站点版本安装/切换（内部原语 `publish-site.sh`/`rollback-site.sh`）由 `deploy`/`rollback` 内部调用。`ops cdn`、`ops maintenance` 与 `ops release fetch` 是受支持的补充子命令（CDN 状态/源站/缓存/证书/刷新；维护态停写/恢复/状态；发布资产下载/校验/暂存），与核心命令共用同一入口、参数白名单、退出码与审计契约；`release` 只支持 `fetch`，不接受站点版本安装/切换。`deploy --fresh-db` 复用 `maintenance` 的停写语义，但只由 `deploy` 在显式确认与备份门禁后触发；`restore` 生产路径同样复用 `maintenance` 的 pause/clear 内部动作。

| 子命令 | 职责 | 主要调用者 | 风险 |
|---|---|---|---|
| `bootstrap` | 安装或校验宿主目录、权限、`ops` 入口、systemd 单元与队列目录；不安装宿主 Caddy、入口路由或证书；幂等 | root | 高 |
| `doctor` | 自检本栈边界：目录权限、卷、容器、API 回环、OSS 凭据可用性、定时器、状态新鲜度；不检查宿主 Caddy 或源站证书 | root、定时器、人工 | 低 |
| `status` | 聚合站点版本、备份、部署、容量、CDN 证书与告警摘要，原子写状态快照 | 人工、定时器、管理台读侧 | 低 |
| `backup` | 生成全量备份（数据库 + 媒体）：生产写 OSS 并远端校验，dev 写隔离本地归档并自校验；`backup lifecycle` 查询/幂等应用 OSS 30 天生命周期规则（不删除现有备份） | 定时器、部署流程、人工 | 中 |
| `verify` | 校验最近/指定备份的对象、大小、清单与摘要；生产不解冻下载，dev 校验本地归档可解析性 | 定时器、人工 | 低 |
| `drill` | 生产从 OSS 解冻下载；dev 启动一次性 PostgreSQL；在隔离目标恢复并记录耗时与对账证据 | 人工 | 中 |
| `restore` | 从指定备份恢复；默认隔离目标，生产覆盖需显式标志与确认；生产恢复前 pause 维护态并生成安全点备份，按备份对应 release 启动，成功后 resolved、失败保持 paused | 人工 | 极高 |
| `gc` | 按保留策略清理站点版本、发布产物（`--bundles`/`--images`）、运维过程目录与队列历史，不触碰受保护对象；持 `.gc.lock`，其它变更进行中时跳过 | 人工、定时器、部署后钩子 | 中 |
| `deploy` | 公网部署入口：校验产物、备份、迁移、单槽替换、API 回环健康检查、自动回滚、写历史；`--fetch` 显式经 `release fetch` 准备暂存（缺省不联网）；`--fresh-db` 在维护态中受控重建目标库并执行 minimal seed | Lead | 极高 |
| `rollback` | 回退应用镜像与站点版本到保留的上一 release；默认保持当前控制面，不恢复数据库 | Lead | 高 |
| `release fetch` | 从 GitHub Release 或配置镜像下载六资产与校验文件，复算摘要并使用同一 `deploy-preflight` 校验后原子暂存到 `releases/<tag>/`；不部署、不构建；失败零残留 | Lead、人工 | 中 |
| `maintenance` | 受控维护态：`pause` 停 api/worker、`resume` 按当前镜像恢复、`status` 只读；保留 postgres/renderer，写 `ops/maintenance.json` 与审计；`deploy`/`restore` 以内部参数复用 pause/clear | Lead、人工 | 高 |
| `ci` | 本地发布包构建：GitHub Release 链未启用时的生产来源，或链启用后 GitHub 不可用时的兜底（含控制面归档）；不推送 registry、不传输、不部署；不是测试入口 | 开发者 | 中 |
| `agent`（系统内部） | 消费管理台低风险操作队列的内部命令，仅由 systemd 触发；只执行 `backup.start`/`backup.verify`/`ops.gc`/`certificate.renew` 四个固定 operation | systemd | 中 |
| `cdn` | CDN 域名状态、回源 Host/SNI 与缓存规则、证书签发/部署/续期、站点与公开能力 URL 的资源刷新与一致性校验；不改 DNS、不删除域名 | Lead、人工 | 中 |

命令通用行为：`--help` 输出契约且无副作用；结构化输出使用统一的 `schemaVersion`、`command`、`runId`、`status`、`environment`、`summary`、`evidence` 字段；敏感值只出现键名、摘要或布尔状态。`--json` 的结果与人类可读输出来自同一份内部结果，禁止两套判断。CDN 子命令只接受固定动作白名单：`status`、`verify`、`cert-status`、`set-origin`、`set-cache`、`cert-issue`、`cert-deploy`、`cert-renew`、`refresh <url...>`；`refresh` 只接受 CDN 域名下 `/assets/` 或 `/api/v1/cdn/` 的 https 完整 URL，不接受任意 CDN 配置、其它域名、query/fragment 或路径上跳。未启用 CDN 的环境（dev）使用 local-simulation provider：只读动作输出本地配置/模拟校验摘要并以 `0` 退出，变更动作返回前置条件（`4`），不访问生产 CDN、不伪造生产成功。

通用参数：`--env dev|production` 是全局参数，位于子命令之前，用于显式选择目标环境；`--json` 输出机器可读结果；`--dry-run` 只用于支持该语义的只读预演命令；`--yes` 用于要求显式确认的破坏性命令；`--help` 输出命令契约且无副作用；禁止接受任意 shell 字符串、任意路径、任意 Compose 文件或环境变量覆盖。release tag、backup-id、站点版本与迁移版本使用严格 schema 校验。

统一 JSON 结果至少包含：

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

退出码分类：调用方只能按分类处理，不得把非零结果重试为成功。

| 退出码 | 语义 |
| ---:|---|
| `0` | 成功完成，写成功审计 |
| `1` | 运行失败：校验、门禁、外部依赖、数据或恢复操作未完成；原样保留失败证据 |
| `2` | 参数或 schema 无效；不重试，修正调用 |
| `3` | 目标环境、权限或变更锁不匹配；立即停止并保留现场 |
| `4` | 能力未就绪或前置依赖缺失；不得伪造成功，不得用重试或降级绕过 |

错误分类只用于证据与审计，不改变上述退出码；调用方只能按退出码分类处理，不得把非零结果重试为成功。

### 2.2.1 环境身份与选择

控制面同时服务开发环境与公网环境两套部署，环境值由宿主环境文件与仓库占位表组成，不是运行时从主机名、目录或 Compose 项目推断。

| 配置项 | 开发环境（dev） | 公网环境（production） |
|---|---|---|
| 主机标识 | `192.0.2.51` | `203.0.113.10` |
| 域名 / 入口 | `ab.invalid` / `https://ab.invalid`（服务器 ops 在 `.51` 的宿主 Caddy） | `abcde.example.invalid` / `https://abcde.example.invalid`（服务器 ops 的宿主 Caddy） |
| 根目录 | `/srv/example` | `/srv/example-prod` |
| Compose 项目 | `guiwei` | `example-prod` |
| secrets | `/srv/example/secrets` | `/srv/example-prod/secrets` |
| 入口 TLS | 开发宿主 Caddy 内部 CA | 生产宿主 Caddy（Let's Encrypt）；不在控制面配置 |
| systemd 单元前缀 | `guiwei` | `example-prod` |
| OSS 备份 | 未启用；测试链路使用隔离归档 | 启用，唯一权威存储 |
| CDN | 未启用；只读动作走 local-simulation | 启用；分发 `/assets/**` 与公开媒体/模型资产能力 URL |

仓库内固定表只保存上表的占位默认；真实身份由宿主环境文件提供，默认路径 `/etc/example/ops-env-values.sh`，可由 `GUIWEI_OPS_ENV_VALUES` 覆盖。宿主文件在 `ops_env_set_values` 之前加载；加载阶段清除调用方注入的 `OPS_ENV_*` 身份变量，身份值不得通过环境变量覆盖。宿主文件缺失时使用占位默认，只允许本地/测试操作；部署、回滚、备份与恢复不得在占位身份上执行。

选择顺序固定为：显式 `--env` > `OPS_ENV` 环境变量 > 本机标识 `/etc/example/ops-env`。三者同时给出且不一致、或全部缺失时拒绝执行；未知环境名按参数错误处理。`--env` 只允许 `dev` 与 `production`，不能借此覆盖主机、路径、域名或项目。首次初始化尚无标识文件时必须显式给出 `--env`；bootstrap 安装标识后，systemd 单元与日常命令使用同一标识。

fail-closed 校验分两层：

1. **配置自洽**：根目录下的 `app`、`site`、`ops`、`secrets`、`deploy.env` 必须与根目录成组；Compose 项目必须等于根目录名；入口 URL 的 host 必须等于域名；CDN 配置必须属于该环境；`deploy.env` 中出现的 Compose 项目、站点域名与站点/文档/secrets/媒体/数据库/ops 路径键必须与所选环境一致。入口 TLS 与宿主 Caddy 不属于控制面配置，不参与环境自洽校验。
2. **本机标识**：`/etc/example/ops-env` 与 `$ROOT/.guiwei-environment` 的内容必须与所选环境一致；任一不一致立即停止，不继续执行。

环境摘要只输出环境名、主机、域名、项目、路径与能力开关，不输出任何 secrets 内容。控制面脚本不接受 `GUIWEI_PROD_ROOT`、`GUIWEI_PROD_PROJECT`、`GUIWEI_PROD_URL`、`GUIWEI_PROD_DOMAIN`、`GUIWEI_SITE_DIR`、`GUIWEI_SECRETS_DIR` 等外部路径/项目覆盖；Compose 路径变量由控制面按所选环境导出。

### 2.3 systemd 单元

systemd 只运行控制面提供的固定单元；应用发布不能注册单元，应用容器不能调用 systemctl。

| 单元 | 触发 | 责任 |
|---|---|---|
| 备份 timer | 每日 | 执行 `ops backup` 全量备份（OSS 或隔离本地归档） |
| 备份校验 timer | 每周 | 执行 `ops verify` 校验最近备份 |
| 状态刷新 timer | 每 5 分钟及启动后 | 执行 `ops status` 刷新快照 |
| 自检 timer | 每日 | 执行 `ops doctor` |
| 发布产物清理 timer | 每日 | 执行 `ops gc --bundles --images` 清理保留窗口外 release bundle 与镜像 tag |
| 操作队列 path | 队列请求出现时 | 触发 `ops agent` 消费一次 |
| 控制代理 service | 常驻 | 监听 `/run/guiwei-ops/control.sock`，向 API 提供只读状态投影与固定队列提交/查询协议 |

单元统一使用 `NoNewPrivileges=true`、私有可写目录、明确 `ReadWritePaths` 与资源上限；任务失败写入 journal 与状态快照，并按问题中心契约聚合，不进行无界重试。控制代理单元以应用容器的数字运行组 `Group=<api-gid>` 启动：数字 gid 必须能在宿主 NSS 解析，否则 systemd 以 `216/GROUP` 失败。安装器与 `bootstrap` 在任何单元启动前校验该映射，缺失时按固定组名 `guiwei-api` 创建（组名被其他 gid 占用则明确失败并给人工步骤）；`doctor` 把该映射列为独立检查项。

实现资产边界：仓库内宿主脚本与 systemd 单元是 `ops` 的当前实现来源；旧自托管 CI hook 不再作为发布入口。安装后控制面文件归 root 所有，应用 release 只能写入站点目录与容器镜像，不得写入控制面路径；`doctor` 核对实际安装与控制面实现的一致性。

状态文件与运行证据：

```text
/srv/example-prod/ops/
  status.json                  # 聚合状态快照（字段与来源见恢复与可观测设计）
  backup.json                  # 最近备份与校验状态（OSS 语义）
  backup-local.json            # 未启用 OSS 环境的隔离本地归档状态（非 OSS 权威口径）
  deploy.json                  # 最近部署/回滚摘要
  deploy-history.json          # 部署与回滚历史（追加写，按保留策略清理）
  maintenance.json             # 维护态（paused/resolved、原因、服务范围、schema 是否重建）
  history/deploy-<UTC>/        # 部署证据：输入摘要、步骤时间、站点/镜像摘要、回退动作
  history/rollback-<UTC>/      # 回滚证据：回滚前 deploy.env 与站点指针快照
  queue/requests/<id>.json     # 管理台低风险操作请求
  queue/results/<id>.json      # 请求结果
```

状态快照与部署历史只能由 `ops` 写入；管理台读取投影，不直接读取原始目录。运行证据保存脱敏摘要，不保存 secrets、完整日志或用户内容。

## 3. 关键流程

### 3.1 初始化与自检

控制面版本化来源是 release bundle 中的 `control-plane-<release-id>.tar.gz`：归档包含宿主 `ops` 脚本、systemd 单元模板、compose、非密钥 env 模板与对账/补码 SQL（`scripts/db/reconcile/*.sql` → `app/infra/prod/sql/reconcile/`，`scripts/db/repair/*.sql` → `app/infra/prod/sql/repair/`），不含生产反向代理配置、入口证书或宿主站点定义。清单记录每个文件的安装路径、种类、权限、大小与 SHA-256，以及控制面契约 `revision` 与能力标记；安装路径只允许 `app/infra/prod/` 下的约定目录与 `/etc/systemd/system` 单元。

安装器按清单原子替换文件、校正属主/权限，按 bootstrap 同组占位符渲染单元并写入 `/etc/systemd/system`，按需 `daemon-reload`、对新安装的 timer 单元执行 `enable --now`（已存在单元的启用状态继续由 `bootstrap` 核对）并重启控制代理；成功后原子写 `ops/control-plane-state.json`（release/commit/revision/能力/摘要），作为部署与整包回滚判断版本兼容性的唯一事实。安装器默认 `--environment production`，dev 必须显式 `--environment dev`；省略 `--unit-prefix` 时从宿主 `/etc/example/ops-env-values.sh` 的 `OPS_ENV_UNIT_PREFIX` 读取（不执行 values 文件、不展开变量；`GUIWEI_OPS_ENV_VALUES` 可覆盖路径），显式参数优先，production 读不到即拒绝，dev 读不到回退 `guiwei`；values 文件必须在安装器之前就位，未提供该键时才需显式传 `--unit-prefix`。

当前控制面契约 `revision=5`，能力集合为 `control-plane-installed-state`、`rollback-control-plane-guard`、`bundle-release-fetch`、`bundle-db-sql` 与 `bundle-data-repair`；revision 4 的入口配置能力 `bundle-caddyfile` 不在该集合内。版本兼容规则：

- 目标 `revision` 低于已安装记录：拒绝安装（退出 4），保持当前控制面；已安装 revision 5 的主机不能回退到 revision 4 的控制面。
- 目标 `revision` 高于已安装记录：允许安装，并允许按新 revision 契约缩减能力集合；revision 4 升级到 5 即在此路径移除 `bundle-caddyfile`。
- 目标 `revision` 等于已安装记录：仍要求能力集合不缩减，缩减即拒绝（退出 4）。

安装态 SQL 以固定清单校验：13 个 reconcile（01–06 + 07a–07g）与 3 个 repair 必须齐全且无多余文件，缺任一即 FAIL（fail-closed）；清单实现与发布侧 SQL 打包白名单同口径。**受管文件剪枝**：已安装状态 `schemaVersion 2` 记录受管文件安装路径；升级时把「上一版记录存在、当前清单已移除」的文件先备份后删除（`--restore-dir` 可还原）。revision 4 状态记录的旧入口反向代理配置（旧安装路径位于 `app/infra/` 子树）在首次安装 revision 5 时按该机制备份并剪枝删除，避免旧入口配置残留；其安装路径只作为旧受管文件识别，不属于当前归档。旧 `schemaVersion 1` 状态无文件清单时只升级不剪枝，下一次升级起可剪枝。

安装失败从安装前备份恢复文件、单元与版本记录；回滚到包含控制面归档的 release 时才同步恢复该 release 的控制面，默认应用/站点回滚保持当前控制面。同一 release 二次部署的文件级变更与版本记录为零。主机重建/引导或首次接入新控制面契约时，先用归档内安装器做一次最小引导，再执行 `ops bootstrap --pre-deploy`；已有运行面与回滚点的主机随后执行普通 `ops deploy`，空白主机随后执行 `ops deploy --initial`（bundle 含 control-plane 与 seed，首次建立数据库、站点与镜像基线）。initial 失败保留已安装控制面、容器、数据卷与证据，不回退控制面。

`ops bootstrap` 安装或修复目录、权限、入口链接、systemd 单元与队列权限；`--check` 只校验不修改；它不安装控制面文件内容（由部署链负责），也不从源码构建。`bootstrap` 在启用单元前落实 API 组 gid 映射，审计与运行历史在 `doctor` 结束后写入，记录最终结果而不是安装阶段的中间态。`ops doctor` 至少检查：`ops` 链接目标位于控制面实现、控制面目录与单元的 owner/mode、控制面版本记录合法、应用 release 无法写入控制面目录、API 组 gid 映射、secrets 权限、应用容器未挂载 Docker socket、api 只发布宿主回环 `127.0.0.1:3000`、Compose 项目/卷/网络名称、`site/current` 与 `previous` 指向有效版本、无孤儿变更锁、timer 处于激活状态、磁盘水位（df 口径 75/85/88 阈值）与发布产物构成、OSS 凭据可用但不输出值、状态快照 schema 合法且未过期、最近备份满足新鲜度门禁。它不检查宿主 Caddy、80/443 归属、入口证书或公网入口可达性。

### 3.2 状态快照与审计

- 状态快照由 `ops status` 原子写入 `ops/`；来源与聚合语义见[恢复与可观测设计](./recovery-observability-design.md)。快照生成失败时不覆盖上一份，管理台按 `generatedAt` 与读取错误显示“不可用/过期”，不能显示为健康。
- 审计记录包含 `auditId`、UTC 时间、操作者、命令、目标环境、run ID、release/backup 标识、变更前后摘要、结果、错误分类与证据摘要。操作者来自 root SSH 会话、Lead 身份输入或固定 systemd 身份；不使用前端提交的任意字符串。
- 长任务在 `ops/history/` 下保存运行证据：输入摘要、步骤状态与时间、外部对象摘要、退出分类、健康检查结果、脱敏日志索引、回滚动作结果。原始日志写 journal 或受限文件，证据目录不复制 secrets。

### 3.3 变更锁与幂等

- 变更锁覆盖 `deploy`、`rollback`、`restore`、`drill`、`backup`、`gc`、`maintenance`、CDN 证书续期与 Compose 结构变更；`status`、`doctor`、只读查询不持锁。fresh 部署同时持有部署锁与维护附加锁，避免 `maintenance resume` 在重建窗口内启动应用。
- 锁记录 `lockId`、`runId`、命令、操作者、进程号、开始时间与当前步骤；锁由宿主进程持有，进程退出即释放。后续命令发现残留锁时，先核对进程是否存在、最后持久化步骤与实际状态，再决定接管或报错；禁止人工删除未知锁文件强行并发。
- 幂等键：`deploy:<tag>`、`rollback:<tag>:<site-version>`、`backup:<label>:<窗口>`、`backup-lifecycle:<rule-id>:<days>`、`restore:<backup-id>:<target>`、`queue:<request-id>`。同一 release 重复部署复用已安装版本目录、镜像与清单条目；站点 `current` 已指向目标时不重复切换；备份生命周期规则已一致时不写 OSS。已成功完成的等价命令返回原证据；运行中的命令返回当前 run；失败命令只有在该步骤明确可重试时才允许重试。
- 崩溃恢复：新命令开始前扫描未完成 run，核对实际容器、站点指针、迁移版本与残留目录；未切换前失败则清理新对象并标记失败；已切换后失败则检查健康并回滚站点与镜像；迁移已成功但旧应用不兼容时禁止向下迁移，停止写入并转人工处置。不得通过删除 run 记录或锁文件“恢复”未知状态。

### 3.4 管理台只读状态与低风险队列

管理台只提供只读状态/任务/存储与告警摘要页，以及四种固定低风险操作；问题中心只保留设计契约，当前运行面不新增独立问题页：

| 操作 | 含义 |
|---|---|
| `backup.start` | 触发一次 OSS 全量备份 |
| `backup.verify` | 校验最近备份的远端对象与摘要 |
| `gc` | 按保留策略清理站点版本、发布产物与运维过程文件 |
| `certificate.renew` | 续期 CDN 证书，不改变域名或入口配置 |

发布、回滚、恢复、演练、站点切换与控制面变更没有 HTTP 入口。

```text
管理台（API 会话与角色校验）
  → 本机控制代理（Unix socket 0660，固定 JSON 行协议）
  → 受控队列 requests/opreq_<UUID>.json（原子写，0600）
  → systemd path 触发 ops agent
  → 执行固定 operation → results/opreq_<UUID>.json
  → 代理只返回白名单投影给管理台
```

请求示例：

```json
{
  "schemaVersion": 1,
  "requestId": "opreq_...",
  "operation": "backup.verify",
  "requestedBy": "usr_...",
  "requestedAt": "<UTC>",
  "parameters": {},
  "expiresAt": "<UTC>"
}
```

结果文件只包含 `requestId`、`operation`、`action`、`status`、`requestedAt`、`startedAt`、`finishedAt`、`exitCode`、错误摘要与白名单字段；管理台只能看到该投影，看不到宿主路径、凭据或完整日志。`operation` 与公开 `action` 的映射固定为 `backup.start→backup`、`backup.verify→verify`、`ops.gc→gc`、`certificate.renew→cert-renew`。

队列语义：

- `requestId` 固定为 `opreq_<UUID>`，`requestedBy` 固定为 `usr_<UUID>`；API 生成公开 UUID，内部前缀由代理客户端补齐。
- `requestedAt`/`expiresAt` 为 UTC；TTL 不超过 600 秒。代理与 agent 都校验时间窗口，过期请求写失败结果但不执行。
- 同一 `requestId` 重送按幂等返回原请求/结果，不重复执行；同一 operation 已排队/运行中时新请求返回冲突。
- 管理台重放只允许引用已失败且动作一致的原请求：生成新的公开 UUID 与内部 `opreq_`，原结果保留；不提供“复用原 requestId 强制执行”的入口。

### 3.5 受控数据库重建与维护态

`deploy --fresh-db --backup-id <id> --confirm-fresh-db` 是唯一的受控重建入口；它复用同一部署链，只在写路径前增加“停写 → 仅重建目标库 schema → bundle 迁移 → minimal seed”段：

1. **门禁顺序**：环境与目标身份（`guiwei` 库/用户）→ 变更锁 → 最近一次已校验备份（`--backup-id` 必须是最近备份、verify 通过、RPO 内、OSS listing 可读）→ 显式 `--confirm-fresh-db` → 维护态停写。
2. **维护边界**：只停 `api`/`worker`，保留 `postgres` 与 `renderer`；维护态写入 `ops/maintenance.json`，失败保持 `paused`，不自动恢复写入。
3. **重建范围**：只对 `guiwei` 数据库的 `public` schema 执行 `DROP SCHEMA ... CASCADE; CREATE SCHEMA public;`；不删除 PG 卷/容器、不连接其它数据库、不执行向下迁移。迁移来自 bundle 的 `migrations-<id>.tar.gz`，seed 来自 `seed-<id>.tar.gz`（minimal 档，事务化、幂等）。
4. **完成校验**：迁移最高版本等于 bundle 声明的最高版本、已应用条数符合条件迁移规则、seed 计数与清单一致；随后复用控制面/站点安装、镜像替换、健康门禁与站点切换。
5. **独立恢复入口**：`maintenance pause|resume|status` 用于失败后的受控处置；`resume` 在 schema 已重建时校验镜像迁移版本必须等于数据库版本，不一致即拒绝启动并提示重跑 fresh 部署或 `ops restore`。

`--dry-run` 输出完整重建计划（目标库、当前/目标迁移版本、seed 计数、步骤与失败语义）且不写状态/审计/历史、不停写、不重建；普通 `deploy` 不执行任何重建动作。

## 4. 契约与失败语义

| 场景 | 行为 |
|---|---|
| 状态文件损坏或 schema 不符 | 保留上一份但不覆盖；`doctor`/`status` 报错并生成问题；不写空对象 |
| 残留锁 | 核对进程、run 步骤与实际运行状态后再接管或拒绝；不直接删除 |
| secrets 权限过宽或缺失键 | 命令在读取后立即失败，日志只记录校验结果，不打印值 |
| Docker/Compose 不可用 | 变更命令在预检阶段终止并保留旧版本；不进行部分替换 |
| systemd 单元缺失或被修改 | `bootstrap --check` / `doctor` 报告并阻止依赖该单元的变更 |
| 磁盘不足 | 预检失败；禁止删除数据库卷、媒体数据或唯一恢复点 |
| 队列请求过期或重复 | 过期写失败结果且不执行；重复请求按幂等返回原结果，不重复执行 |
| 代理/队列不可用 | 状态接口 200 降级为 `null` + `warnings`；提交/查询返回 503 `NOT_READY`；操作者改用 CLI；不影响业务请求 |
| 控制代理 socket 缺失/权限不符 | `bootstrap --check`/`doctor` 报失败；管理台显示不可用，不伪造成功 |
| 控制面自身升级失败 | 从安装前备份恢复旧控制面、单元与版本记录并保留旧版本继续服务；不自动切换到未知版本 |
| 目标控制面低于已安装 revision | 安装器与部署/回滚守卫拒绝（退出 4），保持当前控制面；应用/站点回滚默认不触碰控制面 |
| 旧 bundle 缺少控制面归档 | 部署/回滚显式记录“控制面保持当前版本”，不静默半安装；新构建必须包含归档 |
| 目标 revision 5 不包含入口配置 | 正常安装；旧控制面的入口反向代理配置按受管文件剪枝删除，不参与入口运行 |

## 5. 边界与扩展

- 控制面显式接受“root SSH + 单一 root 运维入口”的边界；不提供远程控制台、Web shell 或多人审批流。
- 不把控制面做成通用任务调度器：新增命令必须有固定白名单、退出分类、审计与回滚语义，并通过 `doctor` 契约检查。
- 扩展触发：需要多节点或集中控制时，先定义跨机锁、状态汇总与审计汇聚契约；需要多人运维时，先定义操作者身份与审批边界；两者都不改变 `ops` 的命令语义与状态格式。

## 6. 相关文档

[devops-platform.md](./devops-platform.md)、[deployment-design.md](./deployment-design.md)、[release-and-trust.md](./release-and-trust.md)、[backup-restore.md](./backup-restore.md)、[recovery-observability-design.md](./recovery-observability-design.md)、[runtime-security-design.md](./runtime-security-design.md)、[static-asset-versioning.md](./static-asset-versioning.md)、[production-runbook.md](./production-runbook.md)；管理台页面契约见[管理台实现](../implementation/admin-console.md)。

## 附录：宿主状态与命令约定

| 路径/对象 | 内容 | 写入者与生命周期 |
|---|---|---|
| `/srv/example-prod/ops/status.json` | 当前状态快照：站点版本、CDN 证书、磁盘、备份新鲜度、部署与告警摘要 | `ops status` 原子写；失败不覆盖上一份，读取方按 `generatedAt` 显示过期/不可用 |
| `/srv/example-prod/ops/history/deploy-*.json` | 每次部署的输入、阶段结果、门禁与回滚点 | `ops deploy` 写；按保留策略清理 |
| `/srv/example-prod/ops/history/backup-*.json` | 备份 ID、对象清单、校验时间与结果 | `ops backup/verify` 写；与 OSS 对象关联 |
| `/srv/example-prod/ops/queue/` | 管理台提交的固定低风险操作请求与结果 | 控制代理写入、`ops agent` 消费；失败保留审计 |
| `/run/guiwei-ops/control.sock` | 本机控制代理 Unix socket（0660） | `guiwei-ops-control.service` 持有；API 容器只读挂载运行目录并连接 |
| `/srv/example-prod/ops/audit/` | 操作者、命令、目标、结果与时间 | 各命令追加写；不可由管理台修改 |
| `/srv/example-prod/site/releases/` | 不可变站点版本目录与清单 | 由 `ops deploy`/`ops rollback` 内部安装与切换；不单独公开 |
| `/srv/example-prod/secrets/` | 按服务拆分的 root-only 凭据 | 主机维护；命令只读、不打印 |

命令共同约定：

- 参数必须匹配白名单；路径限制在受控根目录内；release/tag/backup-id 使用严格格式。
- 输出统一为结构化结果（成功/失败、目标、操作、证据引用）与明确退出码；机器调用读取 JSON，不解析自然语言。
- 长操作写阶段化历史；失败保留现场与证据，不用重试覆盖原失败记录。
- 同一命令重复执行必须幂等：已成功的操作返回原结果，不产生第二个版本或第二次迁移。
- 任何命令发现目标环境、权限或状态与预期不符时立即停止，不猜测默认值。
