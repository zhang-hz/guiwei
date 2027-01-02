# 公网环境运维手册

本文回答“在公网环境上按什么顺序执行日常检查、发布、回滚、备份、演练与恢复，失败时怎么处置”；它是操作步骤与命令的手册，不重复设计理由。相邻文档：设计见[运维平台总体设计](./devops-platform.md)、[部署设计](./deployment-design.md)、[发布与信任](./release-and-trust.md)、[备份与恢复](./backup-restore.md)与[宿主控制面](./control-plane-design.md)。开发环境不适用本文。

## 1. 目标环境与前置

| 项目 | 值 |
|---|---|
| 主机 | 阿里云 VPS `203.0.113.10` |
| 部署根目录 | `/srv/example-prod` |
| 运维入口 | `/usr/local/bin/ops` |
| Compose 项目 | `example-prod` |
| 数据库 | `/srv/example-prod/data/prod-pg`（卷 `example-prod-pgdata`） |
| 入口 | `https://abcde.example.invalid`，由服务器 ops 的宿主 Caddy 终止 TLS 并路由 |
| 应用栈 | api、worker、postgres；需要模型渲染时叠加 renderer override |
| 公网端口 | 80/443 归服务器 ops 的宿主 Caddy；api 只发布宿主回环 `127.0.0.1:3000` |

生产 release、站点版本、迁移版本与控制面 revision 以每次操作前后的 `ops status --json` 与 `ops doctor --json` 输出为准；CDN 状态与 CDN 证书以 `ops status --json` / `ops cdn status` / `ops cdn cert-status` 为准。运维手册不维护静态“当前基线”快照。

动手前确认主机、域名、Compose 项目、数据卷与 secrets 路径属于公网环境；确认命令是 `ops` 提供的受支持子命令；破坏性操作（生产恢复、回滚、删除卷）必须由 Lead 确认并先取得有效备份。禁止在开发环境与公网环境之间复制数据库、媒体、证书、账号或 secrets。

环境选择：生产主机安装标识后，`ops` 默认读取 `/etc/example/ops-env`；首次初始化或标识缺失时使用 `ops --env production <命令>`。命令发现环境标识、主机、域名、Compose 项目或 secrets 路径与所选环境不一致时退出 3 并停止，不得删除标识、改环境变量或换目录绕过。

真实身份由宿主环境文件提供（默认 `/etc/example/ops-env-values.sh`，可由 `GUIWEI_OPS_ENV_VALUES` 覆盖；示例随控制面归档安装到 `$ROOT/app/infra/prod/ops-env-values.sh.example`，安装为 0600 root:root 后取消赋值行注释并填写身份键（CDN 启用时 16 个，禁用时 12 个），production 必须 `OPS_ENV_OSS_ENABLED=1`），仓库只保留占位默认。宿主文件缺失、为空或未显式提供必需键时只允许只读/本地测试操作。生产写路径（`bootstrap` 非 `--check`、`backup`、`deploy` 非 `--dry-run`、`rollback` 非 `--list`/`--dry-run`、`restore`、`release fetch`、`gc` 非 `--dry-run`、`maintenance pause|resume`、`cdn` 变更动作、`account`、`labels-backfill --apply`、`db-repair --apply`、`library export|import stage|import apply|profile cutover`、`agent run`、`drill`）在写前以退出码 3 拒绝；只读命令（`status`、`doctor`、`_env-check`、`verify`、`backup lifecycle --status`、`maintenance status`、`cdn status|verify|cert-status`、`rollback --list`、`library status|import preview|profile preflight`、所有 `--dry-run`）保留占位身份。不得修改仓库 `_env.sh`，也不得以环境变量注入主机、域名或路径。

初始化顺序固定：先按[部署设计](./deployment-design.md) §2.4 步骤 1–4 完成 values、完整 bundle、控制面与 `/usr/local/bin/ops` 入口安装，再执行 `ops --env production bootstrap --pre-deploy` 初始化目录、环境标识、systemd 单元与操作队列；该模式只做初始化、不要求运行面就绪，未部署主机上随后的 `ops doctor` 仍会报告运行面缺失，属于预期。控制面安装器默认 `--environment production`，省略 `--unit-prefix` 时从宿主 values 的 `OPS_ENV_UNIT_PREFIX` 读取；values 未提供该键时才需显式传。完成步骤 5 后，已有运行面与回滚点的主机按 §2.4 步骤 6 执行普通 `ops deploy --release <release-id>`；空白主机（无 `site/current`、无本项目容器、`data/prod-pg` 为空、api 端口 3000 未监听）执行 `ops deploy --release <release-id> --initial`。`--initial` 要求 bundle 含 control-plane 与 seed，不需要 `--backup-id`；失败不自动回滚，成功后生成一次基线备份。

## 2. 日常检查

```text
ops status --json
ops doctor --json
```

检查内容：容器运行与重启次数、容器用户/只读根/capability 基线、API 宿主回环 `127.0.0.1:3000`、数据库就绪与迁移版本、磁盘水位（df 口径 75/85/88 阈值）与 inode、发布产物构成（bundle 份数/字节、Docker 镜像可回收量）、备份新鲜度与最近校验、最近部署记录、当前告警、systemd timer 状态；`ops status` 另提供 CDN 证书段。`ops doctor` 同时核对 secrets 目录 `0700 root:root`、文件 `0600 root:root` 与 `deploy.env` `0600 root:root`，只检查属主/模式，不读取值。`ops doctor` 只检查本栈与交付面；公网入口是否可达、入口证书是否有效由服务器 ops 的端到端验收覆盖，`ops` 不读取、不校验宿主 Caddy 配置或源站证书。管理台只读运维中心与状态快照提供同一状态来源的展示；系统不发送远程告警，主动查看是维护职责的一部分。发现异常时，先记录证据再处置，不通过清空页面、删除记录或重启全部服务掩盖问题。

命令速查：

| 目的 | 命令 |
|---|---|
| 查看状态 | `ops status --json` |
| 宿主自检 | `ops doctor --json` |
| 运行测试 | `ops test --profile <name>` |
| 本地包构建（Release 链未启用） | `ops ci --release-id <release-id> --asset-base-url <CDN 基址>` |
| 发布下载/暂存（Release 链启用） | `ops release fetch <tag> [--mirror URL]` |
| 部署 | `ops deploy --release <release-id>`（暂存缺失时可加 `--fetch` 显式联网） |
| 受控重建部署 | `ops deploy --release <release-id> --fresh-db --backup-id <id> --confirm-fresh-db`（先 `--dry-run`） |
| 维护态 | `ops maintenance pause` / `ops maintenance resume` / `ops maintenance status` |
| 应用回滚 | `ops rollback --release <release-id>`（默认保留当前控制面） |
| 整包回退（含控制面） | `ops rollback --release <release-id> --with-control-plane`（仅在目标控制面 revision 不低于已安装版本时） |
| 站点回退 | `ops rollback --release <release-id> --site-only` |
| 立即备份 | `ops backup` |
| 校验备份 | `ops verify` |
| 隔离演练 | `ops drill --latest --yes` |
| 恢复 | `ops restore --from-oss --target isolated --yes` |
| 清理站点与过程目录 | `ops gc --dry-run` → `ops gc` |
| 清理发布产物（bundle/镜像） | `ops gc --dry-run --bundles --images` → `ops gc --bundles --images`（current 与保留窗口受保护） |
| 入口与 CDN 证书检查 | `ops status --json` 的 `certificate`（仅 CDN 证书）与 `ops cdn cert-status`；入口证书由服务器 ops 负责 |
| CDN 状态与一致性 | `ops cdn status` / `ops cdn verify` |
| CDN 证书状态 | `ops cdn cert-status`（只读；不强制续期） |
| CDN 配置 | `ops cdn set-origin` / `ops cdn set-cache`（幂等；不改 DNS） |
| CDN 证书 | `ops cdn cert-issue` → `ops cdn cert-deploy`；续期 `ops cdn cert-renew` |
| CDN 缓存刷新 | `ops cdn refresh <url...>`（CDN 域名下 `/assets/` 或 `/api/v1/cdn/`；用于站点资源与已删除媒体/模型资产的边缘失效） |
| 构建本地包 | `ops ci`（开发/构建机） |

首次启用 CDN：先 `ops cdn status` 读出缺口，按固定动作补齐 `set-origin`、`set-cache`、`cert-issue`、`cert-deploy`，再执行 `ops cdn verify`。

## 3. 发布

前置条件：发布顺序固定为开发 → 测试 → 门禁 → 构建 → 发布 → 部署，不得跳过测试，也不得用手动局部结果替代 `ops test --profile release`。tag 已在 master 历史且语义化版本合法；bundle 完整；当前无未完成的变更；回滚点（上一 release 控制面、镜像与站点版本）可用。当前 `e2e` 门禁只有 3 条未登录旅程、67 条断言，不覆盖登录后主链路（见[测试编排实现](../implementation/test-orchestrator.md)）；发布报告只能声明其实际执行范围。

GitHub Release 链未启用期间，生产只使用本地包：在开发/构建机用 `ops ci` 构建同口径 bundle，经受控 SSH 通道暂存到生产根目录 `releases/<release-id>/`，再由 `.51` 受控终端执行 `ops deploy`。

```text
# 开发/构建机（国内镜像源）
ops test --profile release
git tag vX.Y.Z                                  # master HEAD、工作树干净；推送 tag 走国际源 workflow
ops ci --release-id <release-id> --asset-base-url https://cdn.abcde.example.invalid/

# 经受控通道把 .artifacts/releases/<release-id>/ 暂存到
# /srv/example-prod/releases/<release-id>/，双端复算 SHA256SUMS

# .51 受控跳板终端
ops --env production status --json
ops --env production doctor --json
ops --env production deploy --release <release-id> --dry-run
ops --env production deploy --release <release-id>
ops cdn verify
```

GitHub Release 链启用后，发布来源切换为 Release（`release-light.yml`/`release-heavy.yml` 在 tag 上构建并上传），同一 `ops deploy` 命令消费 `ops release fetch` 暂存的产物：

```text
ops release fetch vX.Y.Z
ops deploy --release vX.Y.Z --dry-run
ops deploy --release vX.Y.Z
```

`ops release fetch` 从 GitHub Release（或配置镜像）下载六资产、`SHA256SUMS`、`build-info.json` 与 `release.json`，复算摘要并用与部署相同的 `deploy-preflight.py` 校验后原子暂存到 `releases/<tag>/`；失败零残留、不覆盖已存在且校验通过的暂存。来源优先级：显式 `--mirror` > `GUIWEI_RELEASE_MIRROR` > `RELEASE_MIRROR` > 默认 GitHub；顺序默认 GitHub 后镜像，可设 `--source-order mirror,github`。私有镜像的只读令牌只从 `GUIWEI_RELEASE_MIRROR_TOKEN` 读取，不写入命令行/日志/审计；镜像只改变下载路径，不降低摘要校验。

`ops deploy` 只消费已校验的 `releases/<release-id>/`；未加 `--fetch` 时不会联网，本地缺失会提示先准备暂存。`--fetch` 是显式选项；下载失败即中止，不进入部署写路径。`--dry-run` 保持只读，不能与 `--fetch` 组合；窗口顺序固定为先准备暂存、再 dry-run、最后部署。

GitHub Release 链启用时，`release` profile 构建的 bundle 就是上传 Release 并部署的产物。本地包路径下，门禁运行目录不作为生产包：生产包由 `ops ci` 从同一 tag/commit 构建并单独校验，部署历史记录其 release-id；tag 已创建时，`ops ci` 默认 `local-<短提交>` 与 tag 指向同一提交，二者在部署历史中都可追溯。不要用测试运行目录里的 bundle 直接部署。

本地包来源不补登为 GitHub Release；部署历史记录 `source=local-fallback` 与 bundle 的 commit/摘要，发布可审计性弱于 Release，回滚点仍按本机保留 bundle 维护。

`ops deploy` 内部顺序：校验发布产物（含控制面 revision/能力守卫）→ 部署前 OSS 备份 → 控制面安装/校验（逐文件 diff、备份、原子替换、按需 `daemon-reload`/重启控制代理、写已安装版本记录）→ postgres 运行配置同步（compose 加固/资源字段漂移时在维护窗口重建一次，保留数据卷）→ 站点版本安装（既有旧布局 `current` 先纳入 `releases/` 版本目录）→ Expand/Contract 迁移 → 单槽替换 api/worker（叠加 renderer override 的部署同时替换 renderer）→ 容器与 API 回环健康门禁（含 API 契约探针）→ 切换站点 `current` → 公网站点终检 → 释放变更锁 → 保留清理（`ops gc --bundles --images`，失败只记 WARN）。切换前健康门禁由容器健康、worker 运行（有 healthcheck 时为 `healthy`，未配置时为 `running`）、`http://127.0.0.1:3000/healthz` 与 `/readyz` 200、未认证 `GET /api/v1/models` 返回 401 `AUTH_REQUIRED` 组成；切换后的终检再通过公网 `BASE_URL` 校验 `/` 200、入口摘要与 `build-info.site.indexSha256` 一致、`/manifest.webmanifest` 与 `/sw.js` 200，任一失败阻断部署并自动回滚。门禁不探测 `/api/v1/clay/version`。`healthcheck.sh` 的公开入口（`/`、`manifest.webmanifest`、`/docs`）、HTTP→HTTPS 与磁盘检查是附加证据，不阻断部署；公网入口阻断由部署终检单独执行。磁盘水位在预检阶段按 88% 阻断、可用空间不足即中止（不进入备份与迁移）。首次应用新的 postgres compose 加固时会在该步骤重建数据库容器（数据卷保留，数据库短暂中断），之后配置一致时不重启。发布期间停机预期 1–5 分钟。

控制面脚本只随控制面归档安装生效，不得手改宿主脚本。部署前核对已安装控制面 revision 与 bundle 归档；宿主 revision 落后时，先部署包含新控制面的 bundle 让安装器升级。控制面契约 `revision=5` 不包含入口反向代理配置：已安装 revision 4 的主机升级到 5 时，安装器按旧 `files` 清单备份并剪枝旧受管入口配置文件（旧安装路径位于 `app/infra/` 子树），允许该次能力缩减；同一 revision 内仍拒绝能力缩减。之后控制面升级只由 `ops deploy` 或 `ops rollback --with-control-plane` 安装。

发布后核对：命令退出为成功、部署历史记录完整、`ops status --json` 显示新 release 与健康状态、首页与关键 API 可用、站点资源摘要为新版本；随后执行 `ops cdn verify`，确认入口资源指向 CDN、回源摘要一致、`/assets/**` 命中 immutable 缓存、缓存规则包含 `/api/v1/cdn/` 一年 immutable 且权重正确；br 编码与 `Vary` 按响应头另行复核。公开媒体/模型资产不随站点切换，不需要在部署后刷新；删除后的边缘失效单独执行 `ops cdn refresh`。

发布前检查：

| 检查 | 通过条件 |
|---|---|
| 测试 | `ops test --profile release` 全部必需适配器通过；报告记录实际覆盖范围（当前 e2e 为 3 条未登录旅程 / 67 条断言） |
| 产物 | 本地包六资产、`SHA256SUMS`、`build-info.json`、`release.json` 完整且摘要一致；GitHub Release 链启用时改为 Release 资产完整 |
| 环境 | 主机、域名、Compose 项目、卷与 secrets 指向公网环境 |
| 回滚点 | 上一 release 的控制面、镜像与站点版本可用 |
| 备份 | 每日备份有效；部署会自动生成部署前备份 |

发布后检查：

| 检查 | 通过条件 |
|---|---|
| 命令结果 | 退出成功，部署历史写入，来源字段与实际一致 |
| 状态 | `ops status --json` 核对 release、备份与定时器；容器健康用 `ops doctor --json` |
| 入口 | 首页、关键 API、静态资源摘要正确 |
| CDN | `ops cdn verify` 通过：入口引用、回源摘要、缓存头与规则权重一致，规则包含 `/api/v1/cdn/` 一年 immutable；br/`Vary` 另行复核 |
| 冒烟 | 关键只读旅程通过，短窗口错误率无异常 |
| 回滚点 | previous 站点与上一 release 镜像仍可用 |

发布失败时不要手工修补运行面：自动回滚会先恢复旧控制面，再把镜像与站点恢复到上一 release，失败原因写入部署历史与问题记录；人工只处理回滚失败或迁移不兼容，并按第 6 节流程决定是否恢复数据。

### 3.1 受控重建与空白主机首装（fresh / initial）

适用场景分两种：

- fresh：已有运行面主机的首次基线重建、经批准的重建验收，或数据库需要回到“空 schema + 当前 bundle 迁移 + minimal seed”的可运行基线。该操作会清空目标库 `public` schema，必须已有 `--backup-id` 指向的最近全量备份。
- initial：空白主机首次基线（无 `site/current`、无本项目容器（安装 renderer override 时含 renderer）、`data/prod-pg` 为空、api 端口 3000 未监听；不要求既有备份，也没有回滚点）。bundle 必须含 control-plane 与 seed，不需要 `--backup-id`。

两者都必须由 Lead 在变更窗口执行，且 `--initial` 与 `--fresh-db`/`--backup-id`/`--confirm-fresh-db` 互斥。普通发布不重建 schema、不执行 seed。

```text
ops status --json
ops doctor --json
# GitHub Release 链启用时先执行：ops release fetch <tag>
# 本地包来源跳过 fetch，直接使用已暂存的 release-id

# fresh（已有运行面）
ops backup --label pre-fresh --no-prune      # 生成新鲜恢复点
ops verify
ops --env production deploy --release <release-id> --fresh-db \
    --backup-id <备份目录名> --confirm-fresh-db --dry-run
ops --env production deploy --release <release-id> --fresh-db \
    --backup-id <备份目录名> --confirm-fresh-db

# initial（空白主机；bundle 含 control-plane 与 seed）
ops --env production deploy --release <release-id> --initial --dry-run
ops --env production deploy --release <release-id> --initial
```

执行前确认：fresh 的目标 bundle 含 `seed-<release-id>.tar.gz`；`--backup-id` 必须是最近一次全量备份且 `ops verify` 通过；dry-run 输出的目标库、迁移版本与 seed 计数符合预期；回滚点镜像与站点版本仍可用。initial 的目标 bundle 同时含 control-plane 与 seed；空白检查命中（`site/current`、`site/releases`、本项目 postgres/api/worker 容器、安装 override 时的 renderer 容器、`data/prod-pg`、api 端口 3000）时退出 3，bundle 缺归档退出 4；`$SECRETS_DIR/prod-db.env` 的 `POSTGRES_USER`/`POSTGRES_DB` 必须是 `guiwei`，否则退出 3；dry-run 输出空白判定、迁移版本、seed 计数与失败语义。

fresh 部署写路径：变更锁（部署锁 + 维护锁）→ 备份门禁 → 停 api/worker（保留 postgres/renderer）→ 仅重建 `guiwei` 库 `public` schema → 从 bundle 迁移 `0001..bundle 声明的最高版本` → minimal seed → 控制面/站点安装（不切 current）→ 单槽替换 → 容器与 API 回环健康门禁（含 API 契约探针）→ 站点切换 → 终检（公网入口）。它不删除 PG 卷、容器或其它数据库。

initial 部署写路径：bundle 含 control-plane 与 seed（缺任一退出 4）→ 环境/目标身份与 Compose 配置校验 → 空白判定（含按需 renderer，命中退出 3）→ 从 `$SECRETS_DIR/prod-db.env` 读取 `POSTGRES_USER`/`POSTGRES_DB` 且必须为 `guiwei`（否则退出 3）→ 变更锁 → 资源检查 → 启动空 postgres（`compose up -d --no-deps postgres`）→ 确认目标库 `public` 无业务表 → `db-rebuild.py` 重建 schema、应用 bundle 迁移、执行 minimal seed → 控制面/站点安装（无既有 current，跳过 `--adopt-current`）→ 单槽替换 → 容器与 API 回环健康门禁 → 站点切换 → 终检（公网入口）→ 记录 `initial: true` → 基线备份。它不删除 PG 卷、容器或其它数据库。

fresh/initial 基线落地后可直接执行 `ops backup` 与 `ops verify`：备份判定把 minimal seed 基线（模型数为 0、系统商品与条码非零）标注为 `baseline=fresh-minimal`，不按空库拒绝。后续 `ops deploy` 的部署前备份依赖该判定；真正空库、半初始化 seed 或 schema 低于 `0019` 仍会被拒绝并给出诊断。

失败处置：

fresh 命令失败后 `api`/`worker` 保持停写（`ops/maintenance.json` 为 `paused`），站点未切换；不要手工启动旧容器。先执行 `ops maintenance status` 与 `ops doctor`，再二选一：

```text
# 重跑 fresh（保持/接管维护态，重新重建）
ops deploy --release <release-id> --fresh-db --backup-id <id> --confirm-fresh-db

# 或回到备份时点（会覆盖重建后的数据；默认按备份 metadata 的 image_tag 启动，
# 该镜像不在本机时先重建/加载，或用 --release-tag 指定兼容 release）
ops restore --from-oss --date <id> --target production --yes --allow-production
```

initial 命令失败后不自动回滚、不恢复控制面，也不自动重试；已安装控制面、容器、数据卷与证据保留，部署历史只记 `failed` 并输出 `OPS_DEPLOY_INITIAL_FAILED=1`。恢复需人工评估后按受控流程处理，不得直接删除数据卷或容器。成功后自动生成基线备份（dev 隔离本地归档 / production OSS），失败只记 WARN，恢复点按常规备份与校验流程补齐。

部署链中的维护态只由 fresh 重建使用；initial 不写 `ops/maintenance.json`。`ops maintenance resume` 只会在当前镜像迁移版本等于数据库版本时启动 api/worker；schema 已重建而镜像不兼容时它会拒绝启动并提示重跑 fresh 或恢复。`ops maintenance pause` 用于受控停写窗口，保留数据库与 renderer；不要以 `docker compose stop/start` 代替。生产 `ops restore` 会自行写入并清理维护态：失败后保持 `paused` 并记录 `lastError`，成功恢复后为 `resolved`（`result=restored`），不需要手工改 `maintenance.json`。

## 4. 回滚

适用场景：发布后出现功能回归、错误率上升或健康检查持续失败，而自动回滚未完成或需要回到更早的保留版本。

```text
ops status --json
ops rollback --release <上一 release-id>
```

回滚**默认只回退应用镜像与站点版本，保持当前控制面不变**，不回退数据库；执行前确认目标 release 在本机保留或可从保留 bundle 重新校验。目标 bundle 存在时先经 `deploy-preflight.py` 校验完整性，并由控制面守卫给出计划：默认保持当前控制面并记录目标版本；只有显式 `ops rollback --release <release-id> --with-control-plane` 才安装目标控制面，目标 revision 低于已安装记录或归档不完整时拒绝（退出 4），同一 revision 能力缩减同样拒绝。已安装 revision 5 的主机回滚到 revision 4 的控制面会被版本守卫拒绝；应用与站点回滚不受影响，默认仍可执行。`ops rollback` 在切换前比对目标镜像的迁移最高版本与数据库当前版本：相等才执行，不相等即拒绝回滚（退出 4）并保持当前版本运行；随后由人工选择兼容 release、发布兼容修复版本或按第 6 节灾难恢复流程处置，禁止执行数据库向下迁移。回滚后执行 `ops doctor`、`ops status --json` 与关键旅程冒烟；`ops rollback --list` 只读查看可回滚目标。

## 5. 备份、校验与演练

- 每日备份由 systemd timer 自动执行；部署前备份由 `ops deploy` 自动执行。需要额外备份时执行 `ops backup`，确认远端校验通过并记录 backup-id。
- 备份/校验失败不覆盖成功状态：备份失败只追加 `lastFailure`（阶段、错误与 attempt），校验失败只追加 `lastVerifyFailure`；既有 `lastBackup`/`lastVerify`/`lastDrill`/`retention` 保持不变。不要手工编辑 `ops/backup.json`，下一次成功命令会自然更新；部署门禁仍要求最近成功备份在新鲜度与校验窗口内。
- OSS 备份保留 30 天：应用侧 `GUIWEI_BACKUP_OSS_RETAIN_DAYS` 与示例模板同为 30，配置漂移时 `ops backup` 与 `ops backup lifecycle` 输出告警；先核对 bucket 生命周期，再按需幂等应用（不删除现有备份对象）：

```text
ops backup lifecycle --status
ops backup lifecycle --apply --dry-run
ops backup lifecycle --apply
```

- 校验最近备份：

```text
ops verify
```

- 季度隔离恢复演练：

```text
ops drill --latest --yes
```

- 演练验收：数据库可启动、迁移版本与清单一致、核心计数与媒体对账通过、只读健康检查通过、耗时满足 RTO 口径、备份年龄满足 RPO 口径、隔离资源清理完成。演练失败不更新最近成功演练状态，需修复后重新演练。

备份失败、校验失败、演练失败或 RPO 超限都会生成问题并阻断依赖备份的部署；先修复 OSS 凭据、磁盘或数据库连接，不要用本机目录冒充权威备份。

## 6. 恢复

默认先做隔离恢复验证：

```text
ops restore --from-oss --target isolated --yes
```

生产覆盖恢复只用于灾难恢复，必须明确选择 backup-id、停机并确认目标：

```text
ops restore --from-oss --date <backup-id> --target production --allow-production --yes
# 备份 metadata 的 image_tag 不在本机或需要指定兼容 release 时：
ops restore --from-oss --date <backup-id> --target production --allow-production --yes \
    --release-tag <兼容 release>
```

生产恢复顺序：确认备份来自公网环境且摘要有效 → 生成新的安全点备份 → 按备份 `metadata.env` 的 `image_tag`（或 `--release-tag`）选择兼容 release，核对所需应用镜像（api/worker，启用 renderer override 时含 renderer）与迁移版本 → 进入维护态停止写入与 Worker → 解冻下载并校验选定备份 → 恢复数据库与媒体 → 校验迁移版本、计数与媒体引用 → 按该 release 启动应用 → 只读健康检查与业务抽检 → 退出维护态并写审计。恢复失败时保持 `paused` 与写入关闭，不自动猜测其他备份，不自动删除已恢复数据；修复后重新选择备份执行，每次尝试独立记录。恢复成功后 `deploy.env` 的 tag 同步为所选 release，维护态为 `resolved`（`result=restored`）。

生产恢复前置检查：

| 检查 | 必须满足 |
|---|---|
| 目标环境 | 确认为公网环境，且备份来自公网环境 |
| 备份 | 指定 backup-id，清单与摘要校验通过 |
| 安全点 | 已生成新的安全点备份并完成远端校验 |
| 停机 | 应用写入与 Worker 已停止，入口处于维护状态 |
| 兼容 release | 备份 metadata 的 `image_tag`（或 `--release-tag`）镜像在本机，API 迁移最高版本等于备份 schema |
| 审计 | 操作者、原因、影响范围已记录 |

恢复后检查：`ops doctor`、`ops status --json`、只读健康检查、关键数据抽样、媒体引用抽样、部署历史与恢复审计；确认无误后再恢复流量。

### 6.1 切换窗口补码与恢复后对账（标签域）

迁移 0028 之后、部署/回滚切换窗口可能产生**没有任何绑定历史**的实体（旧版本运行期间新建的数据，旧镜像不发行标签码）。补码是显式运维动作，只在维护态执行，唯一入口是 `ops labels-backfill`：

```text
ops maintenance pause
ops doctor                        # 期望 labels.entity_without_open_binding 只报计数；db.invariants SQL 13+3 齐全
ops labels-backfill --dry-run     # 只读：BACKFILL_SUMMARY candidates=N needs_code_skipped=M；缺命名空间时非 0 拒绝
ops labels-backfill --apply --yes # 按批（默认 ≤5000/批，--batch-limit 可调）：命名空间计数器续号，写 codes/code_bindings/audit(codes.issue, source)，循环到 remaining=0
ops labels-backfill --apply --yes # 幂等复验：codes_created=0
ops doctor                        # 期望无码实体为 0、db.invariants 无差异（13 reconcile + 3 repair 全跑）
ops maintenance resume
```

**合法状态不补码**：有绑定历史但当前无开放绑定的实体（最近码 retired 的“已停用，需要换新码”、转移后的原实体）不属于窗口异常，补码候选/07c 都排除它们；`needs_code_skipped` 只是提示数量，禁止用补码命令批量改写用户意图——需要换新码时由用户在物品/收纳盒详情主动操作。回滚窗口使用 `--source rollback_backfill`，审计 `summary.source` 可区分。apply 每批单事务（该批失败整批回滚）；缺 `code_namespaces` 行时 SQL 守卫直接 `RAISE`（禁止静默跳过）。补码完成后必须复跑 `ops doctor`（维护态下 api 容器缺失项可能在 resume 后才全绿，属于已知口径）。

恢复（drill/isolated/production）后的只读对账由控制面安装态 SQL 执行：固定清单 13 个 reconcile + 3 个 repair 必须齐全（缺任一或多余文件即 FAIL）。`04_lifecycle` 以备份创建时刻作为参考时间，避免旧快照因“快照后自然到期”结构性失败；pre-0028 备份跳过 07a–07g、pre-0024 备份跳过 04/05，并记录 `skipped`。差异只报计数与审计，不自动修数据。隔离恢复/演练差异判 FAIL；生产恢复差异记录 WARN 与审计供人工判断、前向修复。

### 6.2 既有数据漂移修复（`ops db-repair`）

对 `ops doctor`/恢复对账报出的既有漂移（标签域外的历史债），用受控修复命令处理，禁止直接 `psql` 改数：

```text
ops maintenance pause
ops backup                        # 修复前必须有 72h 内已校验备份（本地归档或 OSS）
ops db-repair --dry-run           # 只读：REPAIR_SUMMARY target=... pending=N
ops db-repair --apply --yes       # 维护态 + 备份门禁；逐目标分批、循环到 deleted=0，结束复跑预检要求 pending=0
ops doctor                        # db.invariants 应无差异
ops maintenance resume
```

目标：`file-refs`（删除归属行已不存在的 `file_refs` 悬空引用，文件本体由媒体 GC 回收）、`lifecycle`（删除超过保留期的有界数据与保留期历史：通知/审计/移动/流水/已归还借还/AI 用量/purged 文件行/渲染终态对象，与 I4 同口径）。幂等、可重跑；SQL 写 `audit_logs(action='ops.data_repair')`，宿主写 ops 审计。无法用该工具修复的漂移（例如需要重建派生数据的域）仍按前向修复/人工判断，不得扩大修复脚本范围。

### 6.3 系统模型发行物导出、导入与核对

系统模型的当前集合通过发行物在环境之间对齐：管理员在模型库工作台导出当前系统集，在目标环境导入并以全量替换方式对齐当前集；家庭模型不进入发行物，模型库不保存发行记录。导出与导入对所有环境对称，没有固定源环境；发行物由运维保存与传递。

```text
ops --env production backup                  # 导入前必须完成并校验
ops --env production status --json           # 记录导入前状态与健康
# 管理员在目标环境模型库工作台执行导入 dry-run：核对新增、更新、移除与冲突清单
# dry-run 无阻塞冲突后应用导入：单事务全量替换当前系统集
ops --env production status --json           # 导入后核对状态、健康与目录
```

- 导入是破坏性全量替换：目标环境独有的系统模型（包括本地提升的模型与草稿）会被移除；被移除模型存在物品绑定或活跃 target/run 时整包失败，先由物品域处置引用后重试。
- 导入失败整包不生效，目标状态保持不变；需要恢复被移除内容时重新导入包含该内容的发行物，或从 OSS 备份恢复。
- 发行物使用确定性 manifest 摘要与资产摘要校验；RuntimeProfile 与目标环境当前值不一致时在任何写入前失败。
- 导入期间不执行发布、删除与 RuntimeProfile 切换；API 可继续服务。
- 发行物整包经入口上传：入口代理（服务器 ops 的宿主 Caddy）的请求体上限与读写超时必须覆盖应用的 2 GiB 发行物格式上限，且不能以固定总时长截断仍在传输的上传；入口配置不在本仓库，导入前由服务器 ops 确认，不通过放宽应用鉴权或跳过校验绕过。

## 7. 入口、证书与容量

```text
ops doctor
ops status --json
ops gc --dry-run --bundles --images
ops gc --bundles --images
```

- 入口 TLS 证书由服务器 ops 的宿主 Caddy 签发与续期；`ops doctor`/`ops status` 不检查入口证书、80/443 归属或 Caddy 续期链路，入口异常按服务器 ops 的流程处置。
- CDN 证书由 certbot 签发，`ops cdn` 上传、部署与续期；其 ACME webroot 由服务器 ops 的宿主 Caddy 响应，guiwei `ops` 不创建或修改该挑战路由。`ops status` 的 `certificate` 段只表示 CDN 证书。`ops cdn` 同时管理 CDN 域名状态、回源与缓存规则：`status`/`verify` 查看状态与一致性，`cert-status` 只读检查证书与续期状态，`set-origin`/`set-cache` 幂等更新回源与缓存，`cert-issue`/`cert-deploy`/`cert-renew` 维护证书，`refresh <url...>` 刷新站点 `/assets/**` 与公开能力 URL；不改 DNS、不删除域名。站点资源基址由构建写入清单，不在主机侧手工改写；API 运行配置 `CDN_BASE_URL` 决定媒体/模型资产能力 URL，空值保持同源私有路径。缓存刷新不通过删改文件绕过版本切换。`verify` 与 `set-origin` 回源自检统一解析入口资源引用：绝对 CDN URL 只提取路径，相对路径按 CDN 基址拼接，非法引用 fail-closed；本地模拟的 `verify` 还校验 `/api/v1/cdn/` 缓存规则存在。
- 压缩链路：构建为 `/assets/**` 的 JS/CSS/WASM 生成同名 `.br`；入口契约要求宿主 Caddy 的 `/assets/*` 以 `precompressed br gzip` 优先直出 Brotli，未命中时由站点级 `encode zstd gzip` 回退；该入口配置由服务器 ops 维护。CDN 必须把 `Accept-Encoding` 传到边缘/源站或自行启用 Brotli，并按编码变体缓存（保留 `Vary: Accept-Encoding`）；`ops cdn verify` 确认 `/assets/**` 缓存为 `immutable`、缓存规则权重正确；br 编码与 `Vary` 需按响应头另行复核。缓存与压缩配置只经 `ops cdn` 变更。
- 磁盘水位以 df 口径 `used/(used+avail)` 判断：≥75% 告警、≥85% 严重、≥88% 阻断部署；部署另要求可用 ≥ max(2×bundle + 4 GiB, 12% 容量)。可用空间不足时先 `ops status --json` 查看构成，再执行 `ops gc --dry-run --bundles --images` 核对计划后执行 `ops gc --bundles --images`；清理只删保留窗口外的 release bundle 与镜像 tag，`current`、容器引用镜像、数据、媒体、secrets 与 OSS 备份永远受保护。
- 发布产物清理有两道自动触发：每次 `ops deploy` 成功并释放变更锁后执行一次；`ops-gc.timer` 每日 04:15（晚于 03:30 备份、早于 05:10 自检）兜底。清理期间持 `.gc.lock`，其它变更进行中时跳过；结果写入 `ops/gc.json`、审计与 `ops status`。
- 禁止 `docker system prune` 全局清理、禁止删除基础镜像（pgvector 等）与唯一备份；容量长期不足时按[运维平台](./devops-platform.md)的触发条件扩容，而不是反复手工删文件。

### 7.1 扫码回退 WASM 升级前置

升级到包含 zxing-wasm 扫码回退的站点版本前，按以下顺序确认；宿主入口配置由服务器 ops 维护，不在本仓库：

1. 构建与分发：生产构建携带 `VITE_ASSET_BASE_URL`（站点 CDN）时产出 `<CDN>/assets/wasm/zxing_reader-<hash>.wasm`，并生成同名 `.br`；未配置基址时为同源 `/assets/wasm/**`。CDN 的 `/assets/**` 缓存规则、版本目录与刷新范围必须覆盖 `assets/wasm/`。
2. 宿主入口 CSP：在现有 `script-src` 追加 `'wasm-unsafe-eval'`，保留站点 CDN 源与既有 nonce/hash，不改成 `'unsafe-eval'`；`connect-src` 保留同源与站点 CDN 源。当前扫码解码在页面主线程执行，不使用 Worker，`worker-src` 不因该能力变化。
3. CDN 行为：`/assets/wasm/*.wasm` 返回 `Content-Type: application/wasm`，允许站点 Origin 的 CORS（`Access-Control-Allow-Origin`，无凭据），支持 Brotli/gzip 压缩并回传 `Vary: Accept-Encoding`，缓存为 `public, max-age=31536000, immutable`；宿主 Caddy 的 `precompressed br gzip` 需覆盖 `.wasm.br`。
4. 发布后验收：用无 `BarcodeDetector` 的 iPhone Safari 打开扫码并识别已知二维码（标签码与商品条码各一），确认控制台无 CSP 违规、网络请求只落在站点与站点 CDN（无 jsDelivr/第三方 CDN）；首次扫码后由 Service Worker 缓存跨源 WASM，离线再次进入扫码仍可识别；同源部署同样验证 `/assets/wasm/**` 直接可读。

包含标签 60×40、打印历史重置与 40×30 系统模板恢复的版本升级还涉及 `0047`/`0048`/`0050`、标签二维码与站点许可；升级前的备份与回滚边界、迁移顺序和上线验收按[自托管升级指南](./upgrade-guide.md)执行。

## 8. 故障处置

| 现象 | 处置 | 禁止 |
|---|---|---|
| 站点或 API 大面积 5xx | `ops status --json`、`ops doctor --json`、查看部署历史；必要时 `ops rollback` | 手工改容器或站点指针 |
| 数据库不可用 | 检查容器与磁盘；确认迁移版本；按需恢复 | 删除数据库卷、直接改数据文件 |
| 容器 OOM/反复重启 | 查看资源上限与 release tag；回滚或修复后重新部署 | 无界重启、跳过健康检查 |
| 入口 TLS 异常或证书过期 | 由服务器 ops 检查宿主 Caddy、DNS 与 80/443 | 在 guiwei 交付面手工替换证书或跳过 HTTPS |
| CDN 证书异常 | `ops cdn cert-status` → 按固定动作 `cert-renew`/`cert-deploy`；确认 ACME webroot 由服务器 ops 的宿主 Caddy 正常响应 | 绕过 `ops cdn` 上传证书、改 DNS 或删除 CDN 域名 |
| CDN 回源 502、证书或缓存异常 | `ops cdn status`/`ops cdn verify` 定位；按固定动作 `set-origin`/`cert-renew` 修复后 `ops cdn refresh` | 手工改 DNS、删除 CDN 域名或绕过 `ops cdn` 改配置 |
| 媒体/模型删除后 CDN 边缘仍命中 | 确认源站已 404 → `ops cdn refresh` 对应 `/api/v1/cdn/` URL → 复核响应头与缓存状态 | 改 DNS、删除域名、手工改回源 |
| 备份过期或校验失败 | `ops backup`、`ops verify`；修复 OSS 链路 | 用本机目录当作恢复点 |
| 磁盘接近满 | `ops status --json` 查看构成 → `ops gc --dry-run --bundles --images` → 执行；仍高则扩容 | 删除卷、删除唯一备份、`docker system prune` 全局清理 |
| 问题状态不可用 | `ops status --json` 与 systemd journal 交叉确认 | 把空状态当作健康 |
| 部署卡住或残留锁 | 查看运行证据与实际状态；按控制面失败恢复流程处置 | 手工删除未知锁文件 |
| 发布产物下载或暂存失败 | 检查网络/Release/镜像基址与只读令牌环境；`ops release fetch` 重试或改来源；本地包则核对受控暂存与双端摘要 | 跳过校验使用本地未校验文件、手工拼接来源 |
| 本地暂存缺失或损坏 | Release 来源用 `ops release fetch <tag>` 重新暂存；本地包重新 `ops ci` 并受控暂存；已存在且校验通过时复用，不一致时人工移走后重试 | 直接覆盖暂存目录、绕过 `deploy-preflight` |
| 发布后回滚点不可用 | 停止后续部署并补齐回滚点 | 在无回滚点状态下继续发布 |

处置升级边界：自动回滚、自动续期与定时备份属于系统自动行为；需要人工决定的是回滚目标、恢复备份、停机与删除操作。涉及恢复生产数据、删除卷或放弃回滚点时，由 Lead 确认并记录；无法判断状态时保持旧版本运行、保留现场并收集 `ops status --json`、journal 与部署历史，不连续试错。

## 9. 禁止事项

- 禁止在宿主手写一次性脚本或绕过 `ops` 执行变更；只读诊断命令不得写入运行面，生产写路径只能由受支持子命令完成。
- 禁止手改宿主控制面文件、`deploy.env`、站点清单或状态文件；变更只经控制面归档与 `ops` 子命令下发。宿主 Caddy/TLS 配置不属于 guiwei 交付面，不在 `ops` 变更范围内。
- 禁止 `docker compose down -v`，禁止删除数据库卷（`example-prod-pgdata`）与媒体数据。
- 禁止手工复制站点目录、编辑 `releases.json` 或手工切换 `site/current`。
- 禁止在 VPS 上构建前端、构建镜像或安装前端依赖；禁止从源码目录直接发布。
- 禁止直接运行仓库内部脚本、Docker 命令、SQL 迁移脚本或手工改数据库结构。
- 禁止从开发环境复制数据库、媒体、证书、账号与 secrets；禁止 shell `source` secrets 文件、`cat`/`printenv` 敏感键或打印到终端/日志。
- 禁止绕过 `ops cdn` 手工改 CDN 回源、缓存、证书配置或删除 CDN 域名；禁止把 CDN 凭据写入文档、日志或站点产物。
- 禁止让 GitHub Actions 持有公网 SSH、数据库或 OSS 凭据。
- 禁止通过管理台执行发布、回滚、恢复、演练、站点切换或任意 shell 命令。
- 禁止跳过部署前备份、跳过健康检查、跳过 `SHA256SUMS` 校验。
- 禁止把失败发布、未校验产物或“本地构建认为相同”的产物部署到公网环境。
- 禁止手工下载/拼接 Release 资产绕过 `ops release fetch` 与 `deploy-preflight`；镜像地址与令牌不得写入命令历史、日志或文档。手工经受控通道传输 bundle 只允许 Release 链未启用时的本地 `ops ci` 产物（写入 `releases/<release-id>/` 并按 `SHA256SUMS` 校验）；Release 链启用后必须走 `ops release fetch`。唯一例外是[部署设计](./deployment-design.md) §2.4 的受控 seed：只含 `build-info.json`、`release.json`、`SHA256SUMS` 与控制面归档四个文件，校验后回到 bootstrap 步骤，其余资产仍必须经 `ops release fetch` 与 `deploy-preflight`。
- 禁止用 `psql` 直接写模型、revision、当前发布指针或资产引用，禁止手工复制模型资产；发行物只能经模型库导入通道应用，导入前必须完成备份。
- 禁止删除问题记录、审计记录或用于回滚的保留版本以“清理现场”。

## 10. 相关文档

[README.md](./README.md)、[devops-platform.md](./devops-platform.md)、[deployment-design.md](./deployment-design.md)、[release-and-trust.md](./release-and-trust.md)、[backup-restore.md](./backup-restore.md)、[recovery-observability-design.md](./recovery-observability-design.md)、[static-asset-versioning.md](./static-asset-versioning.md)、[runtime-security-design.md](./runtime-security-design.md)、[control-plane-design.md](./control-plane-design.md)。

## 附录：常见操作顺序

| 操作 | 顺序 | 禁止 |
|---|---|---|
| 发布（本地包，Release 链未启用） | `ops test --profile release` → 创建 tag → `ops ci` → 受控暂存到 `releases/<release-id>/` → `ops status`/`ops doctor` → `ops deploy --release <release-id> --dry-run` → `ops deploy --release <release-id>` → `ops cdn verify` → 观察健康与冒烟 → 记录结果 | 跳过测试、跳过校验、手工切 current、在 VPS 构建源码 |
| 空白主机首次基线 | 受控暂存完整 bundle（含 control-plane 与 seed）→ `bootstrap --pre-deploy` → `ops deploy --release <release-id> --initial --dry-run` → `ops deploy --release <release-id> --initial` → `ops status`/`ops doctor` → 记录基线备份 | 把已有运行面或 `--backup-id` 当作前提、跳过 control-plane/seed、手工建库或切 current |
| 发布（Release 链启用） | `ops status` → 确认 tag 与 Release → `ops release fetch <tag>` → `ops deploy --release <tag> --dry-run` → `ops deploy --release <tag>` → `ops cdn verify` → 观察健康与冒烟 → 记录结果 | 跳过测试或校验、手工下载资产、手工切 current |
| 应用回滚 | `ops rollback --release <prev>` → 观察健康 → 记录操作与原因 | 回滚数据库、删除旧站点版本 |
| 系统模型发行物导入 | 目标环境 `ops backup` → 管理员导出并传送发行物 → 模型库工作台导入 dry-run → 应用导入 → `ops status` 核对 | 无备份导入、`psql` 注入、手工复制资产 |
| 备份校验 | `ops backup --label manual` → `ops verify` → 记录 backup-id 与校验时间 | 以本地目录替代 OSS、以 ETag 代替摘要 |
| 恢复演练 | 选择备份 → `ops drill --latest --yes` → 计数/引用对账 → 记录 RTO/RPO | 演练目标接生产流量、省略清理 |
| 生产恢复 | 停写 → 安全点备份 → `ops restore` → 校验 → 启动兼容 release → 恢复流量 | 自动猜测备份、失败后自动重试覆盖现场 |
| CDN 证书/磁盘异常 | `ops status` / `ops cdn cert-status` → 固定 `ops` 子命令处置 → 复核；入口证书异常转服务器 ops | 直接删卷、清空问题状态、绕过审计 |
| CDN 配置/刷新 | `ops cdn status` → `ops cdn verify` → 固定动作 `set-origin`/`set-cache`/`cert-renew` → `ops cdn refresh <url>`（仅 `/assets/` 或 `/api/v1/cdn/`）→ 复核 | 改 DNS、删除域名、手工改回源、刷新白名单外 URL |
| 日常检查 | `ops status --json` → `ops doctor --json` → 查看告警与备份新鲜度 | 把空页面/过期快照当作健康 |

所有操作先确认目标环境、回滚点与证据位置；任何失败保留现场并按对应专题的失败语义处理，不以“重试成功”覆盖原失败。
