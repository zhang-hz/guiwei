# 部署设计

本文回答“一个已发布的 tag 如何落到公网主机、失败时如何自动回到上一版本”；它位于交付面与运行面之间，消费[发布与信任](./release-and-trust.md)定义的发布产物，调用[宿主控制面](./control-plane-design.md)中的迁移、备份与健康检查能力，并更新[站点版本](./static-asset-versioning.md)与部署历史。相邻文档：构建见[ci-release-design.md](./ci-release-design.md)，恢复见[backup-restore.md](./backup-restore.md)。

## 1. 边界与不变式

1. **单槽替换**：运行面同一时刻只有一套应用与站点；部署直接替换当前版本，停机 1–5 分钟，不保留并行第二套运行实例。
2. **唯一部署入口**：`ops deploy --release <release-id>` 是公网部署入口；`ops deploy --release <release-id> --fresh-db --backup-id <id> --confirm-fresh-db` 是已有运行面主机的受控数据库重建入口；`ops deploy --release <release-id> --initial` 是空白主机首次基线入口（无 backup-id、无回滚点）。三者共用同一条部署链，不提供独立首装脚本。Lead 在 `.51` 受控跳板终端执行，管理台没有部署入口。
3. **不构建**：`--release <release-id>` 指向一个 release bundle（镜像、站点、迁移包、宿主控制面归档与 `SHA256SUMS`、`build-info.json`、`release.json`），部署只读取并校验它；release-id 可以是 GitHub Release 的语义化 tag，也可以是本地 `local-<短提交>[-变体]`。标准来源是 GitHub Release；GitHub Release 链未启用时，生产基线部署解析 `ops ci` 在开发机构建、经受控传输的同口径本地 bundle，暂存于目标根目录 `releases/<release-id>/`。链启用后，通过 `ops release fetch <tag>` 从 Release（或配置镜像）下载并原子暂存，同一 `ops deploy` 命令消费暂存目录。VPS 不构建镜像、站点或迁移包；部署缺省不联网，`--fetch` 是显式下载选项。
4. **迁移前向兼容**：数据库只执行 Expand/Contract 风格的前向兼容迁移；应用回滚不回滚 schema。
5. **备份先于变更**：部署流程在迁移前生成部署前备份点并完成校验；生产使用 OSS 权威备份，未启用 OSS 的环境（dev）使用隔离本地归档并在证据中标注口径偏差；备份失败或按种类校验不通过即中止。备份种类决定校验方式：OSS 备份以 `oss://` 远端 URI 标识，必须与 `ops/backup.json` 的最近备份记录一致并通过远端对象对账，不能当成本地目录；隔离本地归档校验目录存在且可读；未知种类拒绝。空白主机 `--initial` 没有既有数据可丢，跳过部署前备份，在基线建立后生成一次基线备份。
6. **失败自动回滚**：健康检查或关键旅程冒烟失败时，自动把镜像与站点回退到上一保留 release；数据恢复只能另行执行 `ops restore`。空白主机 `--initial` 没有回滚点，失败保留已安装控制面、容器、数据卷与证据，不自动回滚。
7. **变更串行**：部署与回滚共享宿主变更锁；同一时刻只有一个变更在执行。
8. **保留窗口与发布产物清理**：`current` 永远受保护；`previous` 在当前版本发布后 24 小时宽限期内继续保留（`keep` 可配置，默认 1 即只保留 current）。保留窗口外的 release bundle 与 release 镜像 tag 由 `ops gc --bundles --images` 清理，部署成功后自动执行一次，每日 timer 兜底；站点 version 指针语义不变，站点版本目录按 `ops gc` 的站点保留策略清理。清理只删可重新获取的发布产物，不删除数据、媒体、secrets 与 OSS 备份。
9. **身份外置**：主机、域名、生产路径与 ACME 邮箱只存在于宿主环境文件（默认 `/etc/example/ops-env-values.sh`，可由 `GUIWEI_OPS_ENV_VALUES` 覆盖）；仓库内 `_env.sh` 只保存占位默认，示例见 `infra/prod/ops-env-values.sh.example`（随控制面归档安装到目标主机）。宿主文件缺失或未显式提供身份键时使用占位默认，只允许本地/测试操作。写路径要求生产宿主身份（`OPS_ENV_OSS_ENABLED=1`，12 个身份键非空显式赋值，CDN 启用时再加 CDN 组）：`bootstrap`（非 `--check`）、`backup`、`deploy`（非 `--dry-run`）、`rollback`（非 `--list`/`--dry-run`）、`restore`、`release fetch`、`gc`（非 `--dry-run`）、`maintenance pause|resume`、`cdn` 变更动作（`refresh`/`set-origin`/`set-cache`/`cert-issue`/`cert-deploy`/`cert-renew`）、`account`、`labels-backfill --apply`、`db-repair --apply`、`library export|import stage|import apply|profile cutover`、`agent run`、`drill`；缺少 values 文件或必需键即退出 3。只读命令保留占位身份：`status`、`doctor`、`_env-check`、`verify`、`backup lifecycle --status`、`maintenance status`、`cdn status|verify|cert-status`、`rollback --list`、`library status|import preview|profile preflight` 与所有 `--dry-run`。`GUIWEI_OPS_ENV_VALUES=/dev/null` 是显式的测试隔离，不构成生产身份。

## 2. 组成与职责

### 2.1 部署输入

| 输入 | 来源 | 校验 |
|---|---|---|
| release-id | 人工指定 `--release <release-id>` | 语义化 tag，或 `local-<短提交>[-变体]`；存在于本地 `releases/<release-id>/` 暂存 bundle（由 `ops release fetch` 从 GitHub Release/镜像写入，或受控传输的 `ops ci` 本地包） |
| app 镜像 tar（API 与 Worker） | GitHub Release 或本地暂存 bundle | `SHA256SUMS` 摘要、`build-info.json` 的 commit/tag 一致 |
| renderer 镜像 tar | GitHub Release 或本地暂存 bundle | 同上 |
| 站点 tar | GitHub Release 或本地暂存 bundle | 同上，解包后核对入口与资源清单 |
| 迁移包 | GitHub Release 或本地暂存 bundle | 同上，版本连续且与应用代码兼容 |
| 控制面归档 | GitHub Release 或本地暂存 bundle | 同上；归档清单、安装路径白名单、逐文件摘要与权限元数据一致；不含入口配置；带控制面 revision/能力标记；版本低于已安装记录即拒绝（不降级）；旧 bundle 可缺席并显式记录保持当前控制面 |
| minimal seed 包 | GitHub Release 或本地暂存 bundle | 同上；`seed/minimal-seed.sql` 与清单的摘要、计数、release/commit 绑定一致；`--fresh-db` 与 `--initial` 必需，普通前向部署可缺席 |
| `fetch.json` | `ops release fetch` 写入暂存目录 | 可选；存在时校验 tag/commit、分发来源（`github-release`/`mirror`）、传输方式、资产与 build-info/release.json 摘要一致；缺失时按本地暂存 bundle 处理 |
| 部署前备份点 | OSS（生产）；未启用 OSS 的环境使用目标根目录 `backups-local/` 隔离归档 | OSS：目标必须是 `oss://` 备份 URI 且与 `ops/backup.json` 的最近备份记录一致，远端对象、大小、清单与摘要校验通过；隔离归档：目录存在且可读，`SHA256SUMS` 复算、`pg_restore --list` 可读、媒体归档完整，manifest 标注 `authority=local-archive-deviation`；未知备份种类拒绝 |

`--initial` 不要求部署前备份点：空白主机没有既有数据可丢，部署成功后另生成一次基线备份。

`--release <release-id>` 解析一个 release bundle：镜像 tar、站点 tar、迁移包、控制面归档、`SHA256SUMS` 与 `build-info.json`（以及 bundle 清单 `release.json`）的集合。控制面归档安装到目标根目录的 `app/infra/prod/` 控制面路径与 `/etc/systemd/system` 单元路径，是 `ops`、compose 与 systemd 的唯一版本化来源；入口 Caddy 配置不在归档内；归档清单记录 `revision` 与能力标记，安装器写入 `ops/control-plane-state.json`，部署与整包回滚据此拒绝降级；不含 secrets、`deploy.env` 或用户数据。bundle 来源在部署时解析：GitHub Release 链启用后以 Release 为标准来源；链未启用时，生产部署解析开发机 `ops ci` 构建、经受控 SSH 通道写入目标根目录 `releases/<release-id>/` 的同口径本地 bundle。两类来源都按 tag/release-id、commit 与摘要校验，来源差异只写入部署历史，不改变校验口径。

下载与暂存由 `ops release fetch <tag>` 完成：GitHub Release 或镜像（优先级：显式 `--mirror` > `GUIWEI_RELEASE_MIRROR` > `RELEASE_MIRROR` > 默认 GitHub；顺序可配为 GitHub 优先或镜像优先）下载六资产与三份校验文件，复算摘要并执行同一 `deploy-preflight.py` 后原子移动到 `releases/<tag>/`，同时写 `fetch.json`。任一来源失败或校验不通过即丢弃该来源暂存并尝试下一来源；全部失败零残留。`ops deploy --release <release-id> --fetch` 只是显式触发该步骤；未加 `--fetch` 时本地暂存缺失会提示先执行 fetch，部署命令本身不静默联网。

应用运行配置来自目标主机 `secrets/prod-api.env`（0600 root:root）：可选键 `CDN_BASE_URL` 指定媒体/模型资产公开分发的 CDN 基址（http(s) 绝对 origin，无 path/query/fragment/凭据，尾部斜杠归一化），空值保持同源私有路径；该键由 API 启动校验并在组合根注册路由前注入，不由部署写路径改写。站点资源基址由构建期 `VITE_ASSET_BASE_URL`（宿主 `GUIWEI_CDN_BASE` 或 Release 变量 `PRODUCTION_CDN_BASE_URL`）写入站点入口的资源引用，部署预检从已校验入口推导后登记站点清单的 `cdnBase`。两者可指向同一 CDN 域名，但语义独立：`CDN_BASE_URL` 不改变站点入口与 `/assets/**` 的基址，站点清单 `cdnBase` 也不推导能力 URL。

站点资源基址不作为公开构建元数据输出：`build-info.json` 与 `release.json` 不记录该字段，Release 正文与 Actions step summary 不展示，Actions 日志中的值由 `::add-mask::` 遮蔽；站点入口保留绝对资源引用以加载 CDN 资源。部署预检从已通过 `build-info.site.indexSha256` 校验的站点入口提取绝对 `/assets/` 引用的 URL 前缀（尾斜杠归一化），输出 `site.assetBaseUrl` 供 `deploy.sh`/`publish-site.sh` 写入 `releases.json` 的 `cdnBase`；入口包含多个不同基址时拒绝部署（fail-closed），同源相对引用或无绝对基址时为 null。旧 bundle 的 `build-info` 顶层或 `site` 段 `assetBaseUrl` 继续按原有类型、格式与一致性规则读取。

### 2.2 部署步骤

```text
预检（含控制面 revision/能力守卫）→ 读取并校验 release bundle（本地暂存；`--fetch` 时先下载/暂存）
→ 部署前备份（OSS 或隔离本地归档）
→ 控制面安装/校验（逐文件 diff → 备份变更 → 原子替换 → 权限校正 → daemon-reload/重启受影响单元）
→ postgres 运行配置同步（compose 加固/资源字段漂移时在维护窗口重建一次，保留数据卷）
→ 既有 current 纳入 releases 版本目录（仅旧布局首次部署）→ 站点版本安装（不切 current）→ 数据库迁移（Expand/Contract）
→ 单槽替换（docker load + compose up -d api/worker；叠加 renderer override 时同时替换 renderer）
→ 容器与 API 回环健康门禁（含 API 契约探针）→ 原子切换站点 current
→ 终检（公网入口 `/` 与摘要、manifest、sw.js 校验；`healthcheck.sh` 附加检查不阻断）→ 成功：写部署历史 → 释放变更锁 → 保留清理（`ops gc --bundles --images`，失败只告警）
→ 失败：恢复旧控制面并自动回滚镜像与站点
```

| 步骤 | 检查或动作 | 失败处理 |
|---|---|---|
| 预检 | 环境标识、无冲突变更、磁盘水位与空间/内存/inode、数据库可连接、上一 release 可回退、secrets 中 `PUBLIC_ORIGIN` 存在且等于站点 origin（无 path/query/fragment/尾斜杠）；`--dry-run` 只读运行并输出摘要 | 不修改运行面；释放锁并记录问题 |
| 产物校验 | `SHA256SUMS`、`build-info.json`、`release.json`、tag/commit 一致、来源字段合法、迁移版本可解析；存在 `fetch.json` 时校验其分发来源与摘要绑定 | 不进入 staging；旧版本继续运行 |
| 部署前备份 | 生产：数据库与媒体全量 OSS 备份、远端校验通过，并按 OSS 种类核对 `backup.json` 记录与远端对象；未启用 OSS 的环境：隔离本地归档并自校验目录可读 | 中止部署；不进入迁移；未知备份种类拒绝 |
| 控制面安装 | 复核归档清单、`revision`/能力与摘要；目标 revision 低于已安装记录时拒绝部署（不降级）；目标 revision 高于已安装记录时允许能力缩减并记录 warning，同一 revision 能力缩减仍拒绝；安装前确认 systemd 单元引用的 API 组 gid 可在宿主解析（缺失时按固定组名创建或明确失败，不依赖手工加组）；与已安装文件逐文件比较，只备份并替换变更文件；按 bootstrap 同组占位符渲染单元并写入 `/etc/systemd/system`；校正权限/属主；安装成功后原子写 `ops/control-plane-state.json`；安装后复算并 `daemon-reload`，控制代理脚本或控制单元变化时重启该单元；同一 release 二次部署零文件与零单元变更 | 安装失败：从安装前备份恢复旧控制面、单元与版本记录；运行面未替换时只做控制面恢复，不重启容器 |
| postgres 配置同步 | 控制面安装后读取新的 compose 目标，与运行容器比较镜像、用户、cap_drop/cap_add、pids、只读根、security_opt、privileged 与 init；配置漂移时按 `compose up -d --no-deps --force-recreate postgres` 在维护窗口重建一次并等待 `pg_isready` 健康，保留数据卷；配置一致时不重启数据库 | 重建失败或重建后仍漂移：中止部署；数据库保持旧容器与数据卷，不进入迁移，人工核对 |
| 站点版本安装 | 站点目录只来自环境配置；旧布局 `current` 先经内部原语纳入 `releases/`（硬链接，保留原目录）；新版本解包、核对入口与资源摘要并登记清单，`current` 暂不切换；同版本目录已存在时按待安装归档逐文件核对，全部一致才复用，否则拒绝覆盖（不可变版本冲突）；版本记录的资源基址由部署预检从已校验入口推导（旧 bundle 读取 build-info 的 `assetBaseUrl`），安装阶段不改顶层 `cdnBase` | 删除新目录；旧站点继续服务；不可变版本冲突时拒绝覆盖 |
| 迁移 | 按版本顺序从 bundle 迁移包执行前向兼容迁移，写 `schema_migrations`（版本/名称/校验和/耗时）并持有迁移 advisory lock | 中止；已成功版本保留；旧版本继续运行；不自动向下迁移 |
| 切换窗口补码 | 迁移/回滚窗口产生的**无绑定历史**实体由 `ops labels-backfill` 在维护态按批（≤5000/批）补码（计数器续号、每批单事务、幂等、审计 `codes.issue`）；不自动补码、不在非维护态写标签域 | 补码失败该批回滚并保持维护态；有绑定历史的 retired/转移源实体不自动补码；禁止用逐实体 `POST /codes` 代替批量窗口补码 |
| 回滚前向兼容 | `ops rollback` 与自动回滚门禁从「目标镜像迁移版本 = 库当前版本」改为「目标 ≤ 库且区间迁移均已声明前向兼容」：addition/非破坏性迁移（当前 0028/0029/0030）允许回滚应用/站点、schema 不回退，记录 `db-compat.json` 与审计；目标较新或含未声明破坏性迁移时拒绝回滚（exit 4）。`ops deploy` 预检预测并 WARN 待执行迁移是否消耗旧 release 回滚能力，写入部署历史 `database.rollbackCapability` | 不执行 DB 下行；回滚目标应用依赖旧 schema 的差异由声明清单与门禁保证；forward-only 场景按前向修复处理 |
| 单槽替换 | 加载镜像并核对镜像 ID，替换 api/worker 容器；叠加 renderer override 时同时替换 renderer；postgres 由配置同步步骤单独处理；入口 Caddy 不在本栈 | 恢复到上一镜像；旧版本继续服务 |
| 健康门禁（切换前） | api 与启用的 renderer 容器健康；worker 有 healthcheck 时 `healthy`、未配置 healthcheck 时 `running`；`http://127.0.0.1:3000/healthz` 与 `/readyz` 200；未认证 `GET /api/v1/models` 返回 401 且 Problem `code=AUTH_REQUIRED`；不检查公网入口 | 自动回滚；旧版本继续服务 |
| 站点切换 | 原子更新 `site/current`，保留旧版本为 `previous` | 按站点版本契约回退（见[static-asset-versioning.md](./static-asset-versioning.md)） |
| 终检（切换后） | 复核 `site/current` 目标；通过公网 `BASE_URL` 校验 `/` 200、入口摘要与 bundle `build-info.site.indexSha256` 一致、`/manifest.webmanifest` 与 `/sw.js` 200；任一失败阻断部署并自动回滚。`healthcheck.sh` 的公开入口（`/`、manifest、`/docs`）、HTTP→HTTPS 与磁盘检查是附加证据，不阻断 | 自动回滚；生成问题记录 |
| 提交 | 写部署历史与审计，记录最终 release、回滚动作与健康结果 | 证据落盘后才释放锁 |

部署预检支持 `--dry-run`：只读取并校验 bundle、目标环境、运行面、资源与迁移版本，输出摘要后退出；不写状态/审计/历史、不加载镜像、不改 `deploy.env`、不切换站点、不重启容器。预检失败按环境/锁（退出 3）或产物/依赖（退出 4）拒绝。非 dry-run 的写路径按上表顺序执行；备份、迁移、健康与站点切换任一步失败都按失败补偿处理，不执行部分成功后的沉默继续。

`--initial` 模式把普通部署的“当前运行面检查 + 部署前备份 + 迁移查询”替换为空白主机判定、启动空 postgres 与 `db-rebuild.py` 的迁移/minimal seed 初始化，其余控制面安装、postgres 配置同步、站点安装、镜像替换、健康门禁与站点切换复用同一写路径；空白判定、失败语义与基线备份见 §2.5。

站点切换后以 `ops cdn verify` 做发布验收：核对入口资源引用指向 CDN、回源与 CDN 摘要一致、`/assets/**` 的 immutable 缓存头与缓存规则权重正确；缓存规则还必须包含 `/api/v1/cdn/` 的一年 immutable 规则。公开媒体/模型资产能力 URL 不随站点切换，部署不刷新它们；删除后的边缘失效由 `ops cdn refresh` 处置。br/gzip 压缩协商与 `Vary` 另行按响应头复核。CDN 不改域名、不切 DNS，也不属于部署写路径；它只消费按内容 hash 发布的新资源与按内容标识寻址的公开资产，因此不需要随每次部署手工刷新整站缓存。验收失败按 CDN 专题处置，不回滚已经通过健康门禁的应用与站点，除非入口资源本身引用错误。

部署预检清单：

| 检查 | 通过条件 |
|---|---|
| 环境 | 主机、域名、Compose 项目、数据卷与 secrets 路径均属于公网环境 |
| 变更锁 | 无进行中的部署/回滚/恢复/备份；残留锁已按失败恢复流程处置 |
| 发布产物 | tag 存在、`SHA256SUMS` 与 `build-info.json` 校验通过、tag 与 commit 一致、公开元数据不含站点资源基址 |
| 回滚点 | 上一 release 的镜像、站点版本与部署记录可用 |
| 资源 | 磁盘水位低于 88%（df 口径）；可用空间 ≥ max(2×bundle + 4 GiB, 12% 文件系统容量)；inode 与内存满足镜像加载、站点解包与容器重建 |
| 数据库 | 可连接、迁移版本可解析、迁移包与当前 schema 兼容 |
| 备份 | 每日备份链路健康；部署前备份可按种类校验（OSS 远端记录与对象对账，隔离归档目录可读） |
| 站点版本 | `site/current` 可解析、清单与目录一致；公网入口可达性属于服务器 ops 的端到端验收，不作为部署预检门禁 |

磁盘水位使用 df 口径 `used/(used+avail)`：75% 告警、85% 严重、88% 阻断部署。ext4 保留块与 swapfile 使“写满”早于 `used/total` 100%，因此不用文件系统总量口径判断；预检同时要求部署瞬态余量 `max(2×bundle + 4 GiB, 12%×容量)`，任一项不满足即预检失败（退出 4），不进入备份与迁移。

部署历史字段：操作者、环境、tag、commit、`build-info` 摘要、各资产摘要、备份点、迁移版本（前/后）、健康检查与冒烟结果、回滚动作、开始/结束 UTC 时间、产物来源。迁移版本口径固定：`database.before` 是写路径开始前的数据库版本（预检读取后冻结，前向迁移与 fresh 重建都不再改写它），`database.bundleLatest` 是 bundle 迁移最高版本；fresh 记录的 `freshDb.before` 与 `database.before` 必须同为重建前版本，`freshDb.after` 为重建后版本。部署历史是只追加记录，由 `ops gc` 按保留策略清理。

失败证据：失败部署保留命令结果、健康检查摘要、站点摘要、容器状态与受限日志索引；失败版本不自动删除，直到下一次成功部署或按保留策略清理；回滚动作与结果必须写入部署历史，不能只留在命令输出里。

### 2.3 受控重建部署（fresh production deploy）

当目标数据库需要回到“空 schema + 当前 bundle 迁移 + minimal seed”的可运行基线（已有运行面主机的首次基线重建、重建验收或经批准的重建窗口）时，使用同一条部署入口的显式重建模式：

```text
ops deploy --release <release-id> --fresh-db --backup-id <id> --confirm-fresh-db [--dry-run]
```

它不是一个独立的破坏性脚本，而是部署链的受控前缀；数据库重建完成后仍复用普通部署的控制面安装、站点版本安装、镜像替换、健康门禁与站点切换。

门禁顺序固定：

```text
环境/目标身份（guiwei 库与用户、Compose 项目、站点目录）
→ 变更锁（deploy 主锁 + maintenance 附加锁）
→ 备份门禁：--backup-id 必须是最近一次全量备份，verify 通过且晚于备份、RPO ≤24h、OSS 对象可读（dev 为隔离本地归档摘要复算）
→ 显式确认 --confirm-fresh-db
→ 维护态：停 api/worker，保留 postgres/renderer，写 ops/maintenance.json
→ 仅重建目标库 public schema（不删卷/容器、不影响同实例其它库）
→ 从 bundle 迁移包应用 0001..bundle 声明的最高版本（条件迁移按 EMBEDDING_ENABLED）
→ 从 bundle seed 包执行 minimal seed（单事务、幂等）
→ 校验迁移版本/条数/seed 计数
→ 控制面与站点安装（不切 current）→ 镜像加载与单槽替换 → 容器与 API 回环健康门禁（含 API 契约探针）→ 站点切换 → 终检（公网入口）
```

| 步骤 | 检查或动作 | 失败处理 |
|---|---|---|
| 目标身份 | 数据库名与连接用户必须是 `guiwei`；记录同实例其它库数量但绝不连接/修改；站点与 Compose 项目属于所选环境 | 退出 3/4，不进入维护态 |
| 备份门禁 | 指定 backup-id 是最近一次全量备份；`verified=true`、`lastVerify.status=ok`、校验时间晚于备份、两者均在 RPO（24h）内；OSS listing 中对象齐全且大小一致，或本地归档 SHA256SUMS 全部通过 | 中止；不进入维护态 |
| 变更锁 | 部署锁与维护附加锁均可用；其它变更锁被持有即拒绝 | 退出 3，不写运行面 |
| 维护态 | `maintenance pause` 停止 api/worker；保留 postgres/renderer；写状态与审计 | 尽力恢复原运行状态；失败保留 `paused` 并提示人工处置 |
| Schema 重建 | 只执行 `DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;`；不删卷/容器/其它库 | 保持维护态；数据库保留已执行版本，不自动继续 |
| 迁移与 seed | 迁移由 bundle 迁移包驱动；seed 来自 bundle `seed-<id>.tar.gz`，事务化且幂等；执行后校验迁移最高版本、条数与 seed 计数 | 保持维护态；不替换镜像、不切站点；输出 `ops restore` 与重跑 fresh 的恢复路径 |
| 后续部署段 | 与普通部署相同：控制面安装、站点安装、迁移（此时 0 pending）、单槽替换、健康、站点切换、终检 | 自动回滚按普通部署语义；fresh 失败时维护态保持，不伪造成功 |

附加约束：

- fresh 模式不重复生成“部署前备份”：指定的 `--backup-id` 已在校验范围内，重建后数据库是新的空基线，再备份不会增加恢复价值；恢复点与证据仍记录该 backup-id。
- fresh 模式不自动恢复应用写入：任一步失败后 `api`/`worker` 保持停止，站点不切换；操作者必须显式 `ops maintenance resume`（schema 重建后镜像迁移版本必须与数据库版本一致）或重跑 fresh / 执行 `ops restore`。
- `--dry-run` 输出完整计划（目标库、当前/目标迁移版本、seed 计数、步骤与失败语义），只读校验备份门禁与数据库身份，不写状态/审计/历史、不停写、不重建、不加载镜像。
- 非 fresh 部署行为不变：没有 `--fresh-db` 时不重建 schema、不执行 seed、不进入维护态。
- 模式选择：已有运行面、`site/current` 与恢复点的主机用 `--fresh-db`（必须给出 `--backup-id` 与 `--confirm-fresh-db`，在维护态中重建，失败保持维护态）；空白主机（无 `site/current`、无既有容器/数据库；不要求既有备份）用 `--initial`（无 `--backup-id`、不是维护态重建；没有回滚点，失败保留现场）。两者互斥，不能互相替代。

### 2.4 主机重建与引导

发布产物是控制面的唯一来源，但目标主机可能没有 `ops` 入口或运行面。引导顺序固定为：建立根目录 → 受控传输完整 bundle → 从控制面归档取出安装器与配置模板 → 生成宿主身份与配置 → 安装控制面与 `ops` 入口 → 初始化 → 部署（空白主机首装或已有运行面主机发布）。步骤 1–4 不依赖仓库文件，也不依赖已有运行面。

```text
1. 建立目标根目录并放入完整 bundle：
   ROOT=/srv/<实际根目录>
   install -d -m 0755 -o root -g root "$ROOT"
   经受控通道把完整 release bundle 写入 $ROOT/releases/<release-id>/：六类资产
   （app、renderer、site、migrations、control-plane、按需 seed）+ SHA256SUMS +
   build-info.json + release.json。首装必须包含 control-plane-<release-id>.tar.gz；
   `--fresh-db` 与 `--initial` 另需 seed-<release-id>.tar.gz。
   bundle 来源：已有控制面的主机在 Release 链启用时用
   ops release fetch <tag> 写入暂存目录；Release 链未启用或主机尚无 ops 入口时，
   用 ops ci 构建的本地包经受控通道传输。两种来源都按 SHA256SUMS 校验。
   完整 bundle 校验：cd "$ROOT/releases/<release-id>" && sha256sum -c SHA256SUMS。
   仅普通前向部署允许 seed 缺席时使用 sha256sum -c --ignore-missing SHA256SUMS，并显式
   断言 app、renderer、site、migrations 与 control-plane 五个归档都存在：
     for asset in app renderer site migrations control-plane; do
       test -f "$ROOT/releases/<release-id>/$asset-<release-id>.tar.gz"
     done
   `--fresh-db`/`--initial` 部署时再断言 seed-<release-id>.tar.gz 存在。
2. 从控制面归档解出安装器、身份示例与配置模板（不访问仓库文件）：
   bundle 来源见步骤 1：Release 链启用时用 ops release fetch，未启用时用 ops ci
   本地包受控传输。
   mkdir -p /var/tmp/example-bootstrap
   tar -xzf "$ROOT/releases/<release-id>/control-plane-<release-id>.tar.gz" \
     -C /var/tmp/example-bootstrap \
     ./control-plane/app/infra/prod/scripts/control-plane-install.py \
     ./control-plane/app/infra/prod/scripts/_control_plane_common.py \
     ./control-plane/app/infra/prod/ops-env-values.sh.example \
     ./control-plane/app/infra/prod/prod-vps.env.example \
     ./control-plane/app/infra/prod/backup-oss.env.example
3. 生成宿主身份与配置：
   - install -d -m 0755 /etc/example
   - install -m 0600 -o root -g root \
       /var/tmp/example-bootstrap/control-plane/app/infra/prod/ops-env-values.sh.example \
       /etc/example/ops-env-values.sh
     取消赋值行注释并填写身份键（CDN 启用时 16 个，禁用时 12 个）：
     OPS_ENV_ROOT 必须等于 $ROOT，
     OPS_ENV_PROJECT 必须等于 basename($ROOT)，production 必须
     OPS_ENV_OSS_ENABLED=1；CDN 启用时同时填写 CDN 组。
     values 文件必须先于步骤 4 就位：安装器在省略 --unit-prefix 时读取其中的
     OPS_ENV_UNIT_PREFIX，values 未提供时才需显式传 --unit-prefix。
   - set -a; . /etc/example/ops-env-values.sh; set +a
     后续步骤直接使用 values 文件中的 OPS_ENV_CONFIG_DIR 等变量。
   - install -m 0600 -o root -g root \
       /var/tmp/example-bootstrap/control-plane/app/infra/prod/prod-vps.env.example \
       "$ROOT/deploy.env"
     填全 Compose 项目、站点地址、站点/文档/secrets/媒体/数据库/ops 目录、独立卷名
     与镜像 tag（GUIWEI_IMAGE_TAG）。
   - install -d -m 0700 -o root -g root "$ROOT/secrets"
     准备 prod-db.env、prod-api.env、ai.env、renderer.env、ossutilconfig 五个文件
     （0600 root:root，不来自 bundle）。
   - install -d -m 0755 "$OPS_ENV_CONFIG_DIR"
     从归档的 ./control-plane/app/infra/prod/backup-oss.env.example 复制为
     $OPS_ENV_CONFIG_DIR/backup-oss.env（0600 root:root，OSS 非密钥配置）。
4. 安装控制面并建立 ops 入口：
   python3 /var/tmp/example-bootstrap/control-plane/app/infra/prod/scripts/control-plane-install.py \
     --bundle "$ROOT/releases/<release-id>" --release <release-id> --root "$ROOT" \
     --environment production --api-gid 1000
   ln -sfn "$ROOT/app/infra/prod/scripts/ops.sh" /usr/local/bin/ops
   chown -h root:root /usr/local/bin/ops
   安装器默认 production；省略 --unit-prefix 时从 /etc/example/ops-env-values.sh 的
   OPS_ENV_UNIT_PREFIX 读取（GUIWEI_OPS_ENV_VALUES 可覆盖路径），values 未提供时才需
   显式传 --unit-prefix。dev 安装必须显式 --environment dev；prefix 省略时回退 guiwei。
   --api-gid 取 API 容器实际 gid；当前镜像固定 1000:1000，默认 1000；宿主缺少该 gid
   映射时安装器会按固定组名创建。
5. 执行 ops --env production bootstrap --pre-deploy：只初始化目录、环境标识、ops 入口、
   systemd 单元与操作队列。未部署主机上 doctor 仍会失败，属于预期，不据此判定引导失败。
6. 部署（按主机状态选择入口）：
   已有运行面主机：先确认最近备份有效；缺失或过期先执行 ops backup 与 ops verify，
   再执行普通部署：
     ops deploy --release <release-id> --dry-run
     ops deploy --release <release-id>
   空白主机（无 site/current、无本项目容器、data/prod-pg 为空、api 端口 3000 未监听）：
   bundle 必须同时包含 control-plane 与 seed，执行首次基线：
     ops deploy --release <release-id> --initial --dry-run
     ops deploy --release <release-id> --initial
   --initial 不要求 --backup-id，不是维护态重建：启动空 postgres → db-rebuild.py
   执行 bundle 迁移与 minimal seed → 复用控制面/站点/镜像/健康/站点切换。空白判定
   任一既有运行面痕迹即退出 3；bundle 缺 control-plane 或 seed 退出 4。失败没有回滚点，
   不自动回滚，保留已安装控制面、容器、数据卷与证据并输出
   OPS_DEPLOY_INITIAL_FAILED=1；成功后自动生成一次基线备份（dev 隔离本地归档 /
   production OSS，失败只 WARN），部署记录写 initial: true。完整门禁见 §2.5。
7. 首次启用 CDN 时按 ops cdn status 的缺口执行 set-origin、set-cache、cert-issue、
   cert-deploy，再执行 ops cdn verify。
8. 网络受限时只把 build-info.json、release.json、SHA256SUMS 与
   control-plane-<release-id>.tar.gz 放入 /var/tmp/<seed>，按步骤 2 从
   /var/tmp/<seed>/control-plane-<release-id>.tar.gz 解出安装器、身份示例与
   配置模板，按步骤 3 生成 values/deploy.env/secrets/backup-oss.env，按步骤 4 安装
   控制面与 ops 入口（--bundle 指向 /var/tmp/<seed>）；随后执行
     ops --env production release fetch <tag> --mirror <url> --source-order mirror,github
   拉取完整 bundle，回到步骤 5 执行 bootstrap，再按步骤 6 部署。
   该过程目录不得位于 $ROOT/releases/<tag>/：fetch 遇到已存在的不完整 bundle 会拒绝
   覆盖，必须让它原子写入完整暂存目录。
```

引导只把 `deploy` 所需的最小入口与配置放到约定路径：身份、`deploy.env`、secrets 与 OSS 配置不来自 bundle；bundle 只提供控制面、镜像、站点、迁移包与按需的 minimal seed。步骤 2 的安装器与部署链使用同一份归档、同一套清单与路径白名单校验，不复制、不改写、不跳过校验；目标根目录必须已存在且属主为 root，安装器只写 `app/infra/prod/` 白名单路径与 systemd 单元。步骤 6 覆盖两条路径：已有运行面主机执行普通 `ops deploy`，空白主机执行 `ops deploy --initial`；两者都消费同一份 bundle 与控制面归档，空白主机首装的数据库基线、失败语义与基线备份见 §2.5。

### 2.5 空白主机首次基线（initial）

空白主机指没有本项目运行面的目标主机：`site/current` 不存在、`site/releases` 为空、本项目 `postgres`/`api`/`worker` 容器不存在（安装 renderer override 时 `renderer` 容器也不存在）、`$ROOT/data/prod-pg` 为空、api 端口 3000 未监听。此类主机没有既有镜像 tag、站点版本与数据库版本，不要求既有备份；普通部署与 `--fresh-db` 的前置不成立，使用：

```text
ops deploy --release <release-id> --initial [--dry-run]
```

`--initial` 与 `--fresh-db`、`--backup-id`、`--confirm-fresh-db` 互斥，`--dry-run` 允许；它要求 bundle 同时包含 `control-plane-<release-id>.tar.gz` 与 `seed-<release-id>.tar.gz`（缺任一退出 4），并通过与普通部署相同的环境身份、Compose、资源与变更锁预检。

门禁顺序固定：

```text
bundle 含 control-plane 与 seed（缺任一退出 4）
→ 环境/目标身份与 Compose 配置校验
→ 空白判定（site/current、site/releases、本项目 postgres/api/worker 容器、安装 override 时的 renderer 容器、$ROOT/data/prod-pg、api 端口 3000；命中退出 3）
→ 从 $SECRETS_DIR/prod-db.env 读取 POSTGRES_USER/POSTGRES_DB；两者必须是 guiwei（否则退出 3）
→ 变更锁（冲突检查；写路径获取）
→ 资源检查（磁盘水位/可用空间/inode/内存；不足退出 4）
→ 启动 postgres（compose up -d --no-deps postgres）→ 等待 healthy（180s）
→ 确认目标库 public schema 无业务表
→ db-rebuild.py：重建 public schema → bundle 迁移 0001..bundle 最高版本（条件迁移按 EMBEDDING_ENABLED）→ minimal seed（单事务、幂等）→ 校验版本/条数/seed 计数
→ 控制面安装/校验 → postgres 配置同步 → 站点版本安装（无既有 current，跳过 --adopt-current）
→ 数据库迁移（此时 0 pending）→ 媒体目录属主 → 镜像加载与单槽替换
→ 容器与 API 回环健康门禁 → 站点 current 切换 → 终检
→ 写部署历史（initial: true）→ 保留清理 → 基线备份
```

| 步骤 | 检查或动作 | 失败处理 |
|---|---|---|
| bundle 前置 | 必须同时含 control-plane 与 seed 归档 | 退出 4，不进入写路径 |
| 空白判定 | `site/current` 不存在、`site/releases` 为空、本项目 postgres/api/worker 容器不存在、安装 override 时 renderer 容器不存在、`$ROOT/data/prod-pg` 为空、api 端口 3000 未监听；只读 | 退出 3，不启动数据库、不写状态 |
| 目标库身份 | 从 `$SECRETS_DIR/prod-db.env` 读取 `POSTGRES_USER`/`POSTGRES_DB`；两者必须是 `guiwei` | 退出 3，不进入写路径 |
| 变更锁与资源 | 冲突检查后由写路径获取 deploy 锁；检查磁盘水位/可用空间/inode/内存 | 锁冲突退出 3；资源不足退出 4 |
| 数据库初始化 | 启动空 postgres；确认目标库 public schema 无业务表；`db-rebuild.py` 重建 schema、应用 bundle 迁移、执行 minimal seed 并校验计数 | 不自动回滚；保留已安装控制面、postgres 容器、数据卷与已执行版本；记录 `failed` |
| 复用部署段 | 与普通部署相同：控制面安装、postgres 配置同步、站点安装（跳过 adopt）、迁移（0 pending）、镜像替换、健康、站点切换、终检 | 无回滚点，不自动回滚；保留现场并输出 `OPS_DEPLOY_INITIAL_FAILED=1` |
| 基线备份 | 成功后 dev 调用 `ops-backup-local.sh`，production 调用 `ops-backup.sh`；作为下一次恢复点 | 只 WARN，不回滚已提交部署；恢复点按常规备份与校验流程补齐 |

失败语义：`--initial` 没有上一镜像、站点版本或数据库可回退，因此 `deploy_fail` 不执行自动回滚，也不恢复控制面（首次安装没有旧控制面可恢复）；已安装的控制面、容器、数据卷、已执行 schema 与证据目录 `ops/history/deploy-<UTC>/` 全部保留，部署历史只写 `failed` 并输出 `OPS_DEPLOY_INITIAL_FAILED=1`。initial 失败不自动重试；恢复需人工评估后按受控流程处理，不得直接删除数据卷或容器。

部署记录：`ops/deploy-history.json` 与 `ops/deploy.json` 写入 `initial: true`；`previousTag`/`previousSiteVersion` 为空，`database.before` 为 `none`，`database.bundleLatest` 为 bundle 迁移最高版本，`database.rollbackCapability.verdict` 为 `no-current-db`。

`--dry-run` 输出空白判定结果、目标库/用户、bundle 迁移版本与 seed 计数、步骤计划、失败语义与基线备份安排，不写状态/审计/历史，不启动容器、不重建数据库、不加载镜像、不切换站点。

## 3. 关键流程：迁移门禁

- 单次发布只允许新增可选结构、补充索引、兼容读写或可前向兼容的数据回填；删除字段、收紧约束、重命名列和删除旧读写路径拆到后续 release。
- 迁移包按版本顺序执行，版本连续、checksum 固定；空库安装与上一兼容 schema 升级在 `db` profile 中验证。
- 迁移使用数据库咨询锁串行化，记录版本、checksum、release tag、开始/结束时间与结果；执行程序不得连接非目标数据库。
- 迁移在应用启动前完成；迁移成功后 schema 前进，健康检查失败也不能撤销它。若旧应用与迁移后的 schema 不兼容，停止写入并转人工处置，不做向下迁移。
- 部署前必须完成 `db` profile 验证；生产迁移失败视为部署失败，保留数据库已执行到的版本并生成高严重度问题。

Expand/Contract 拆分示例：

```text
release A：新增 nullable 列或新表；旧结构保留，应用双读兼容。
release B：回填数据并核对；读路径切到新结构，旧结构仍保留。
release C：在后续发布中移除旧读写路径与旧结构，不与首次写入同批发生。
```

迁移验证拒绝：版本跳号或重复、checksum 与历史不一致、无界大表锁、无批次回填、无法在空库与上一 schema 快照上执行、执行程序连接非目标数据库。

回滚决策矩阵：

| 情况 | 选择 |
|---|---|
| 发布后功能回归，schema 仍兼容 | `ops rollback` 回到上一 release 的镜像与站点，数据库与控制面默认保持当前版本 |
| 确需整包回退控制面 | 仅在目标 release 控制面 `revision` 不低于已安装版本时使用 `ops rollback --with-control-plane`；否则拒绝（退出 4） |
| 自动回滚未完成或回滚点被误清理 | 按部署失败恢复流程处置；用 `ops release fetch` 从 Release/镜像重新取得并校验回滚点，或使用保留的本地 bundle |
| 目标 release 的镜像迁移版本低于数据库当前版本（旧应用不支持当前 schema） | 回滚命令在切换前拒绝（退出 4）并保持当前版本运行；停止写入，发布兼容修复版本或按灾难恢复流程执行 `ops restore`；禁止数据库向下迁移 |
| 数据损坏或错误删除 | 显式选择 OSS 备份执行 `ops restore`，恢复前生成安全点备份 |
| 仅站点资源回归、应用正常 | `ops rollback --release <release-id> --site-only` 切回上一站点版本，必要时同步回滚应用 |

## 4. 关键流程：健康检查与冒烟

健康检查是分层判定，任一层失败都阻止提交：

- 容器进程活性与 readiness；重启次数、OOM 与退出码无异常。
- 数据库连接、迁移版本、媒体目录可读写；任务队列可消费。
- `/healthz`、`/readyz` 与关键 API 返回预期状态码与响应 schema。
- 切换后通过公网入口校验 `/` 200、入口摘要等于 `build-info.site.indexSha256`、`manifest.webmanifest` 与 `sw.js` 200；失败阻断并自动回滚。
- renderer 内部健康与固定合成渲染样本通过；不读取用户媒体。
- 短窗口内 5xx、重启与队列错误未超过门禁阈值。

部署门禁分两段。**切换前**：容器健康、worker 运行（有 healthcheck 时为 `healthy`，未配置 healthcheck 时为 `running`，其它状态 fail-closed）、`http://127.0.0.1:3000/healthz` 与 `/readyz` 200，以及未认证 `GET /api/v1/models` 返回 401 且 Problem `code=AUTH_REQUIRED`；失败即中止，不切换站点。**切换后终检**：通过公网入口校验 `/` 200、入口摘要与 `build-info.site.indexSha256` 一致、`/manifest.webmanifest` 与 `/sw.js` 200；失败阻断并自动回滚。`healthcheck.sh` 的公开入口（`/`、`manifest.webmanifest`、`/docs`）、HTTP→HTTPS 与磁盘检查是附加证据，不阻断部署；入口证书、80/443 归属与 Caddy 续期链路不在本仓库检查范围。

关键旅程冒烟只使用只读路径、匿名探针与受控测试身份；不得访问真实用户账号、输入真实凭据或对生产数据执行写入。需要写操作验证时，使用专用测试对象并在明确清理范围内执行。

与相邻能力的协作：备份与恢复由[备份与恢复](./backup-restore.md)定义；站点版本安装与切换由[站点版本管理](./static-asset-versioning.md)定义；发布产物来源与校验由[发布与信任](./release-and-trust.md)定义；失败与健康异常按问题中心契约聚合，见[恢复与可观测设计](./recovery-observability-design.md)。部署设计只负责编排与补偿，不重复定义这些契约。

部署记录写入部署历史：操作者、环境、tag、commit、`build-info` 摘要、备份点、迁移版本、健康结果、回滚动作、开始与结束 UTC 时间、产物来源（GitHub Release 或本地构建兜底）。历史写入 `ops/deploy-history.json`，只追加并保留最近 200 条；单次运行的证据目录为 `ops/history/deploy-<UTC>/`，用于失败排障与审计，不自动删除。`ops gc` 只裁剪操作队列 `history.jsonl`（最近 500 行）并清理过程目录，不删除部署记录。

## 5. 契约与失败语义：失败补偿与回滚

| 失败位置 | 自动补偿 |
|---|---|
| 预检或产物校验 | 不修改运行面；释放锁；记录证据 |
| 部署前备份 | 中止；旧版本继续运行 |
| 站点版本安装 | 保留失败证据的同时不切换 `current`；同版本目录摘要冲突时拒绝覆盖 |
| 迁移失败 | 中止；旧版本继续运行；生成问题；人工修复迁移或按恢复流程处理 |
| fresh 备份门禁失败 | 中止；不进入维护态；旧版本与数据库不变 |
| fresh 重建/迁移/seed 失败 | 保持维护态（api/worker 停写）；不替换镜像、不切站点；输出恢复路径 |
| fresh 后健康门禁失败 | 按普通部署自动回滚；回滚目标与 schema 不兼容时保持该 release 运行并记 `forward-fixed` |
| initial 空白判定失败 | 中止；bundle 缺 control-plane/seed 退出 4，其它空白检查命中退出 3；不启动数据库、不写状态 |
| initial 数据库初始化失败 | 不自动回滚、不恢复控制面；保留已安装控制面、容器、数据卷与已执行版本；记录 `failed` 并输出 `OPS_DEPLOY_INITIAL_FAILED=1` |
| initial 其余部署段/健康/终检失败 | 无回滚点，不自动回滚；保留当前容器、站点指针与证据；记录 `failed` 并输出 `OPS_DEPLOY_INITIAL_FAILED=1` |
| initial 基线备份失败 | 部署结果保持成功；只记 WARN；恢复点按常规备份与校验流程补齐 |
| 容器替换失败 | 恢复旧控制面、上一镜像并重启；旧版本继续服务 |
| postgres 配置重建失败 | 中止部署；数据库保持旧容器与数据卷，不进入迁移；人工核对 compose/能力后重试 |
| 健康门禁失败 | 恢复旧控制面，自动回滚镜像与站点；旧版本继续服务 |
| 切换后终检失败 | 恢复旧控制面，回滚 `current` 与镜像；生成高严重度问题 |
| 自动回滚目标与 schema 不兼容 | 不回退旧镜像，恢复该 release 运行并记 `forward-fixed`；无法恢复健康时记 `needs-operator` |
| 回滚本身失败 | 自动前向恢复回滚前状态；恢复失败时停止写入、保留现场、生成需人工处置的问题；不继续清理，不猜测恢复点 |

自动回滚先恢复部署前的控制面（安装前备份）与 `deploy.env`（镜像 tag 和部署前文件模式），再回退镜像与站点；控制面恢复失败按 `needs-operator` 保留现场，不连续试错。initial 没有回滚点，不进入自动回滚与控制面恢复路径，失败只保留现场。控制面与镜像/站点都只回退到已验证的版本；数据库恢复只通过 `ops restore` 显式执行：先确认备份、生成新的安全点备份、停止写入、恢复并完成对账；应用回滚遇到 schema 不兼容时，停止写入并转人工恢复或发布兼容修复版本。

`ops rollback --release <release-id>` 是显式回滚入口：默认只回退应用镜像与站点，**保持当前控制面不变**，避免把 `ops`、部署门禁与控制面能力降级到旧 release 而阻断后续部署。目标 bundle 存在时必须先经 `deploy-preflight.py` 校验完整性，并由 `control-plane-guard.py` 计算控制面计划：默认 `preserve` 只记录目标版本；只有显式 `--with-control-plane` 才安装目标控制面，目标 `revision` 必须不低于已安装记录、归档完整；目标 revision 高于已安装记录时允许能力缩减，同一 revision 仍拒绝缩减，否则退出 4。已安装 revision 5 的主机不能回滚到 revision 4 的控制面，应用/站点回滚默认仍可用。显式安装时安装前备份当前控制面与版本记录。站点版本取 `--site-version`，省略时取清单 `previous`。切换前比对目标镜像迁移最高版本与数据库当前版本，不相等即拒绝（退出 4），不执行“试试看”的切换；回滚同样经过健康检查与公网站点终检（`BASE_URL/` 与 `manifest.webmanifest` 200），失败按回滚失败补偿处理。失败时自动前向恢复回滚前状态（仅显式安装时恢复控制面），恢复失败记 `needs-operator` 并保留现场。禁止通过回滚命令恢复数据库。目标 bundle 不含控制面归档时保持当前控制面并在证据中记录，不静默半安装。

## 6. 契约与失败语义：并发、幂等与重复触发

- 部署、回滚、恢复、备份共享宿主变更锁；第二个变更请求等待或立即返回“忙”，不覆盖第一个请求。
- 同一 tag 重复部署：控制面逐文件 diff 为零变更，复用已安装站点版本目录（归档逐文件摘要一致才复用）、已加载镜像与清单条目；`site/current` 已指向目标时不重复切换，容器不因同镜像重复重建；运行中返回当前 run；失败时只有在该步骤明确可重试时才允许再次部署。
- 不同 tag 并发请求：第二个请求不插队、不部分执行。
- GitHub Release 保留策略不删除仍被回滚引用的版本；清理前核对当前与上一 release。

## 7. 边界与扩展

- 当前部署不追求零停机；停机窗口由替换容器与重启耗时决定，预检负责确保不因资源不足扩大停机。
- 扩展触发：停机不可接受时，先评估单槽替换的最小化停机策略，再考虑多实例等更高成本方案；扩容或迁移数据库时，先定义迁移与回滚边界，不改变 `ops deploy` 与发布产物契约。
- 不引入部署状态机、跨机锁或自动数据库回滚；部署步骤的持久化记录与失败补偿由部署历史与问题记录承担。

## 8. 相关文档

[devops-platform.md](./devops-platform.md)、[release-and-trust.md](./release-and-trust.md)、[ci-release-design.md](./ci-release-design.md)、[control-plane-design.md](./control-plane-design.md)、[backup-restore.md](./backup-restore.md)、[static-asset-versioning.md](./static-asset-versioning.md)、[recovery-observability-design.md](./recovery-observability-design.md)、[production-runbook.md](./production-runbook.md)。

## 附录：部署失败补偿矩阵

| 失败阶段 | 自动行为 | 保留状态 | 人工处置 |
|---|---|---|---|
| 产物读取或摘要校验 | 终止部署，不触碰运行面 | 旧版本、旧站点、旧镜像 | 修复 Release/镜像源后用 `ops release fetch` 重新暂存，或修复暂存产物后重试 |
| 下载/暂存失败（`--fetch`） | 退出 4，暂存零残留；不进入预检写路径 | 旧版本、旧站点、旧镜像 | 检查网络/镜像/令牌环境后重试；已存在且校验通过的暂存不会被覆盖 |
| 部署前备份 | 终止部署 | 旧版本与上一恢复点 | 修复 OSS/备份链路或隔离归档目录 |
| 迁移预检 | 终止部署 | 数据库未变更 | 修复迁移或兼容声明 |
| 回滚目标与 schema 不兼容 | 拒绝回滚并保持当前版本运行 | 当前版本、旧镜像与旧站点版本 | 选择兼容 release、发布兼容修复或按恢复流程处置 |
| 迁移执行 | 停止新版本启动 | 已执行迁移、旧版本服务 | 人工恢复或修复发布 |
| fresh schema 重建/seed | 保持维护态，不切换站点 | 重建后的数据库、停写的应用、备份门禁证据 | 重跑 fresh 或 `ops restore`；不得用旧应用启动新 schema |
| initial 空白判定 | 终止；exit 3/4 | 无运行面变化 | 确认主机确实空白；已有运行面改用普通 `ops deploy` 或 `--fresh-db` |
| initial 数据库初始化 | 不自动回滚；保留已安装控制面、容器、数据卷与已执行版本 | 已安装控制面、postgres 数据、部署证据 | 人工评估后按受控流程处理；不得删卷/容器 |
| initial 健康门禁/终检 | 无回滚点，不自动回滚；保留现场并输出 `OPS_DEPLOY_INITIAL_FAILED=1` | 当前容器、站点指针、部署证据 | 人工评估后按受控流程处理；不得删卷/容器 |
| initial 基线备份 | 部署保持成功 | 已部署运行面与证据 | 恢复点按常规备份与校验流程补齐 |
| 新镜像加载/启动 | 恢复上一镜像，保留旧版本 | 旧版本、旧站点 | 查看日志后重试 |
| 健康门禁或终检 | 自动回滚镜像与站点；回滚目标不兼容时恢复该 release | 旧版本或该 release、部署历史 | 查看问题与证据 |
| 站点切换中断 | 按实际指针回切旧站点 | 旧站点、旧 current | 修复后重新部署 |
| 回滚失败 | 自动前向恢复回滚前状态；恢复失败保留现场 | 新旧容器与站点均保留 | `needs-operator` 人工处置 |

补偿动作只回退应用、镜像与站点；数据库迁移成功不回退。任何阶段失败都写部署历史、发布证据与问题状态，不以“重试成功”覆盖原失败记录。
