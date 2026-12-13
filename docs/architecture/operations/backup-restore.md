# 备份与恢复

本文回答“备份什么、存到哪里、如何校验与演练、灾难时如何恢复”；它位于数据面，向上承接[运维平台总体设计](./devops-platform.md)的备份约束，向下被[部署设计](./deployment-design.md)用作部署前门禁，被[恢复与可观测设计](./recovery-observability-design.md)用作恢复保证与证据口径。相邻文档：控制面命令见[control-plane-design.md](./control-plane-design.md)，secrets 边界见[runtime-security-design.md](./runtime-security-design.md)。

## 1. 边界与不变式

1. **OSS 是唯一全量备份存储**：公网主机不保留全量备份、基础备份、WAL 归档或 PITR 副本；本地只使用备份/恢复过程目录。未启用 OSS 的环境（dev）以隔离本地归档承担备份、校验、演练与隔离恢复预演，manifest 标注口径偏差；它不构成生产权威存储或生产 RPO/RTO 保证，生产链路仍以 OSS 为准。
2. **备份频率**：每日一次定时备份；每次部署前额外生成一个 `pre-deploy` 备份点。
3. **保留 30 天**：OSS 备份按 30 天保留；bucket lifecycle 由 `ops backup lifecycle --apply` 管理，应用侧清理与 lifecycle 使用同一 30 天口径；应用侧配置 `GUIWEI_BACKUP_OSS_RETAIN_DAYS` 默认与示例模板均为 30，与 lifecycle 受管规则不一致时备份与 lifecycle 命令输出告警，要求先同步配置；保留策略不得先删除最近唯一有效恢复点。
4. **RPO ≤24 小时**：最近有效备份与当前时间的差不超过 24 小时；超过即视为恢复能力失效并生成问题。
5. **RTO ≤4 小时**：从选定备份到服务可检查（恢复完成并通过只读健康检查）不超过 4 小时。
6. **季度演练**：至少每季度从 OSS 解冻下载并完成一次隔离恢复演练；演练失败不更新“最近成功演练”状态。
7. **恢复只经 CLI**：`ops restore` 是唯一恢复入口；管理台不提供恢复或演练入口。
8. **应用回滚不等于数据恢复**：部署失败只回退镜像与站点；数据库恢复必须显式选择备份并停机执行。
9. **备份不含 secrets 与入口配置**：secrets 由 root-only 文件独立管理，不从数据库备份恢复；宿主 Caddy 配置、入口证书、ACME 账户与 CDN 证书不由本仓库备份、保留或恢复。

## 2. 备份对象模型

一次备份由不可变 `backup-id` 标识，格式为“UTC 时间戳 + 标签 + 随机后缀”，在 OSS 前缀下独占目录：

```text
oss://<bucket>/<prefix>/<backup-id>/
  db.dump          # 一致性数据库快照（含迁移版本）
  media.tgz        # 媒体与派生文件归档
  metadata.env     # 生成时间、主机/镜像标识、迁移版本、计数与基线标记
  manifest.json    # 每个对象的名称、字节数、SHA-256、内容类型、生成时间
  SHA256SUMS       # 对象摘要清单
```

- 数据库快照使用一致性读取并记录迁移版本；媒体归档与数据库引用抽样对账，避免“数据库成功、媒体漏文件”被当成完整备份。
- **对象集合固定为上述 5 个对象**。备份过程目录分为载荷目录与辅助目录：载荷目录只保存这 5 个对象并整体上传；基线判定件、运行日志、摘要中间文件与供免解冻校验的对象清单位于独立辅助目录，不上传、不进入 `backup.json.objects`。上传前按固定集合校验载荷目录，出现多余或缺失文件即失败，避免日志或清单文件本身被当成备份对象、导致远端对账出现幻影对象。
- `manifest.json` 记录 schema 版本、迁移版本、对象大小、摘要、媒体计数与压缩方式；不包含用户姓名、物品描述、凭据或媒体内容，对象名不包含敏感家庭信息。
- OSS bucket 使用私有访问、服务端加密、TLS、最小权限与版本/删除保护；数据库与媒体归档属于敏感数据，不进入公开 Release。
- 备份对象只有数据库与媒体。CDN 证书由 certbot 签发、`ops cdn` 上传与续期，其 ACME webroot 由服务器 ops 的宿主 Caddy 响应；CDN 证书不从备份恢复，也不进入 `ops gc` 的保留集合。

字段契约：

| 文件 | 字段 |
|---|---|
| `metadata.env` | 生成时间、环境/主机标识、镜像版本、数据库版本、迁移版本、媒体计数、备份基线标记 |
| `manifest.json` | 对象名、字节数、SHA-256、内容类型、压缩方式、生成时间、schema 版本、迁移版本、媒体计数 |
| `SHA256SUMS` | 每个对象的摘要，供下载后逐项校验 |

OSS 访问控制：私有 bucket、服务端加密、TLS、最小权限凭据；备份凭据只授予 `ops` 的备份、校验与恢复流程；bucket 开启版本或删除保护，避免误删唯一恢复点；对象名不含用户与家庭敏感信息。

### 2.1 无 OSS 环境的隔离本地归档

未启用 OSS 的环境（dev）不得伪装 OSS 备份：部署前数据点由内部 `ops-backup-local.sh` 生成到目标根目录 `backups-local/<UTC>-<label>/`，包含 `db.dump`、`media.tgz`、`metadata.env`、`manifest.json` 与 `SHA256SUMS`。归档在原子落盘前完成自校验：逐文件 SHA-256 复算、`pg_restore --list` 可读、媒体归档完整；失败保留 `.failed-*` 现场，不冒充成功。`manifest.json` 标注 `authority=local-archive-deviation`，`ops/backup-local.json` 只描述该归档，不写 `ops/backup.json`。归档默认保留最近 5 份，`ops gc --dry-run` 先列出保留/可清理项，`--no-prune` 可跳过清理；最近归档与最近成功演练/隔离恢复引用的归档始终受保护。`ops backup`、`ops verify`、`ops drill` 与 `ops restore --from-local --target isolated` 在 dev 直接消费该归档：校验复算摘要与 manifest 大小、`pg_restore --list` 可解析、媒体归档可读；演练与隔离恢复启动一次性 PostgreSQL（与运行面同镜像，独立容器/数据卷/网络）恢复后立即清理，不读写 live 数据库。该链路只用于开发环境验收与排障，不构成生产 RPO/RTO 保证；OSS 凭据就绪后必须补跑 OSS 备份→校验→演练链路。

## 3. 流程

### 3.1 备份

```text
ops backup [--label pre-deploy]
  → 获取备份锁与预检（磁盘、数据库、OSS 凭据）
  → 创建仅 root 可读写的备份过程目录
  → 一致性数据库 dump（记录迁移版本）
  → 媒体快照/归档
  → 计算摘要与 manifest
  → 上传到独占 backup-id 前缀
  → 远端 HEAD/大小/摘要校验
  → 写状态与证据 → 删除本地过程目录
```

bucket 生命周期由 `ops backup lifecycle` 管理：`--status` 只读核对受管规则（规则 ID 为 `guiwei-<环境>-backups-<天数>d`，前缀为备份前缀，`Expiration` 30 天），`--apply` 在保留其它非重叠规则的前提下幂等写回并回读核对。生命周期只让对象在 30 天后过期，不由命令删除现有备份；`--apply --dry-run` 只输出计划。备份对象上传即为 Archive 存储类，生命周期不做存储类 transition；Archive 最低存储期带来的提前删除计费不影响 30 天保留口径。ossutil 的 JSON 输出可能附带尾部耗时行；命令只提取首个完整 JSON 文档，空输出、坏 JSON 或多义输出按失败处理并写审计，不把未知回读当作“无规则”。`--status`、`--apply` 与 `--apply --dry-run` 的一致、漂移、冲突与失败结论都写审计；失败返回非零并输出可诊断错误，不静默退出。受管规则已一致时 `--apply` 为 0 变更（noop），不调用写接口。

任何一步失败都记录一次失败尝试（`lastFailure`，含失败阶段、错误与递增 attempt），既有 `lastBackup`/`lastVerify`/`lastDrill`/`retention` 成功状态保持不变，不把部分对象当作恢复点；上传与远端校验通过后才更新 `lastBackup`。上传成功但远端校验失败时保留 OSS 对象供诊断，由受控清理策略回收。上传使用唯一 backup-id，重试不得覆盖已有对象；磁盘不足时停止备份，不删除媒体或唯一恢复点。未启用 OSS 的环境执行 `ops backup` 时委托隔离本地归档实现，输出归档路径、backup-id、数据库摘要、总字节与耗时，并写 `ops/backup-local.json`；不得写入 `ops/backup.json` 或声称完成 OSS 上传。

`ops deploy` 的部署前备份按环境选择实现：OSS 启用的环境调用 `ops backup --label pre-deploy` 并等待远端校验；未启用 OSS 的环境调用隔离本地归档并自校验。两者都是部署写路径的阻断门禁，备份失败不进入迁移。备份生成后按种类复核恢复点：OSS 备份是 `oss://` 远端 URI，必须与 `ops/backup.json` 的最近备份记录一致（`status=ok`、`verified=true`、目标与对象数一致），再经 `ops verify` 的远端 listing 对账且只接受该备份目标的通过结论；隔离本地归档校验目录存在且可读。未知备份种类拒绝，备份 URI 不得当成本地目录。

### 3.1.1 fresh 重建的备份门禁

`ops deploy --fresh-db` 会用空 schema 重建目标数据库，因此必须由操作者显式指定恢复点 `--backup-id`，并由部署预检只读核对：

1. 该 backup-id 必须是**最近一次全量备份**（`lastBackup.remoteDir` 的目录名或 `lastLocalBackup.backupId`），不接受更早或手工拼出的备份；
2. `lastBackup.status=ok`、`verified=true`，`lastVerify.status=ok` 且校验目标与最近备份一致；
3. 备份时间与校验时间均可解析、不在未来、不早于 RPO（24 小时），且校验时间不早于备份时间；
4. OSS 环境必须能只读列举备份目录，`db.dump`、`media.tgz`、`metadata.env`、`manifest.json`、`SHA256SUMS` 齐全且大小与备份记录一致；dev 环境必须复算本地归档 `SHA256SUMS` 并确认必需文件齐全。

门禁通过后 fresh 部署仍会进入维护态并只重建目标库 schema；它不重复生成“部署前备份”，因为重建后的空基线不增加恢复价值。恢复点、验证时间与对象计数写入部署证据与历史。

重建后的恢复边界：fresh 部署只保证“新基线 + 当前 bundle 迁移 + minimal seed”可运行；如需回到重建前的数据，只能显式执行 `ops restore --from-oss --date <backup-id> --target production --yes --allow-production`。恢复会覆盖重建后的数据并回到该备份时点，其后的写入（包括 seed 之后的人工数据）都会丢失；应用回滚不会恢复数据库。

### 3.1.2 数据库基线的备份判定

`ops backup` 在生成数据库快照后读取迁移版本与关键业务计数，按固定规则决定是否允许生成恢复点；规则由 `backup-baseline.py` 唯一实现，不接受环境变量、标签或命令行开关绕过。

| 判定 | 条件 | 结果 |
|---|---|---|
| `normal` | schema 最高版本不低于 `0019`，且存在任一业务数据（Clay 模型/修订/发布、目录条目、系统模型、系统分类、用户、家庭、物品、文件） | 正常备份并标注 `baseline=normal` |
| `fresh-minimal` | schema 最高版本不低于 `0019`；业务计数全为 0；系统商品与商品条码均非 0 | 允许备份；`metadata.env`、`manifest.json` 与 `lastBackup` 标注 `baseline=fresh-minimal`，并写入基线警告 |
| 空库 | schema 达标，但所有关键计数为 0 | 拒绝生成恢复点 |
| seed 不完整 | 业务计数为 0，但系统商品与商品条码只有一侧非零 | 拒绝并给出计数诊断 |
| schema 不符 | 无有效迁移版本，或最高版本低于 `0019` | 拒绝并给出实际版本 |

`fresh-minimal` 对应“空 schema + bundle 迁移 + minimal seed”的 fresh 部署基线：它没有 Clay 模型与系统模型，但包含系统商品/条码种子，属于可运行且有恢复价值的新基线。空库与半初始化状态仍拒绝，避免把不可恢复的空转储当作恢复点；正常业务库即使没有 published 系统模型，也按 `normal` 放行，不以 `system_models=0` 单独判定为空库。`metadata.env` 记录 `baseline` 与 `baseline_warning`，`manifest.json` 记录 `baseline` 与数据库计数。

### 3.2 校验

恢复/演练后的数据库只读对账由安装态 SQL 执行（`ops drill` 走 `restore-check.sh`，`ops restore` 隔离/生产路径同理）：控制面 13 个 reconcile（01–06 + 标签域 07a–07g）与 3 个 repair SQL（补码 + 漂移修复）必须按固定清单齐全，缺任一或出现多余文件即 FAIL（隔离恢复/演练）或拒绝进入后续步骤（生产恢复），不执行部分文件冒充通过；pre-0028 备份跳过 07a–07g、pre-0024 备份跳过 04/05 并记录 `skipped`；`04_lifecycle` 用备份创建时刻作参考时间（`guiwei.reconcile_reference_time`），旧快照不会因“快照后自然到期”结构性失败。差异只报 `check<TAB>计数` 与审计，不自动修数据（生产差异 WARN、隔离 FAIL）。既有漂移用 `ops db-repair --dry-run/--apply --yes`（维护态 + 72h 内已校验备份 + 幂等 + 双层审计，结束复跑预检必须 pending=0）修复后重跑演练。恢复计数与 `reconcile` 结果写入 `lastDrill`（`RESTORE_RECONCILE files=… diffs=… skipped=…`）作为可回看证据。

`ops verify` 校验最近备份的对象、大小、manifest 与 `SHA256SUMS`，并重新核验摘要；OSS 环境用远端 listing 对账且不解冻下载，dev 环境复算本地归档摘要并验证数据库转储可解析、媒体归档可读取。只有全部通过后才更新 `lastVerify` 与其中的 `lastVerifySuccessAt`，并绑定 backup-id、manifest 与每个对象身份；失败只追加 `lastVerifyFailure`（含目标、错误与 attempt），既有 `lastVerify` 与其成功时间保持不变。以下任一情况判定校验失败：对象缺失或不可达、大小/摘要不符、manifest schema 不受当前恢复器支持、环境标识与所选环境不符、backup-id 被标记为损坏。

### 3.3 演练

```text
ops drill --latest --yes
  → OSS：解冻并下载备份 / dev：读取隔离本地归档并复算摘要
  → 校验对象与摘要
  → OSS：在隔离库与独立媒体目录恢复 / dev：启动一次性 PostgreSQL 与隔离媒体目录
  → 对账并记录 RTO/RPO 证据
  → 清理隔离资源
```

演练验收：数据库可启动且迁移版本与 manifest 一致；核心表计数与备份元数据一致、抽样外键与引用完整；媒体摘要与数量一致、抽样引用可读；只读健康检查通过且不向外部发送业务事件；恢复耗时满足 RTO 口径；备份年龄满足 RPO 口径；隔离容器、数据卷、过程目录清理有证据。演练失败保留失败证据，不更新最近成功演练时间，并生成问题。

### 3.4 恢复

默认先恢复隔离目标：

```text
ops restore --from-oss --target isolated --yes
```

dev 未启用 OSS 时只允许从隔离本地归档恢复到一次性实例；`--target production` 一律拒绝，不触碰 live 数据库：

```text
ops restore --from-local --target isolated --yes
```

生产覆盖恢复只用于灾难恢复，必须由 Lead 明确选择备份并确认：

```text
ops restore --from-oss --target production --allow-production --yes
```

生产恢复顺序：确认目标为公网环境、备份来自公网环境且摘要有效 → 生成新的安全点备份并完成远端校验 → 确定与备份 schema 兼容的 release → 进入维护态停止应用写入与 Worker → 下载解冻并校验选定备份 → 恢复数据库与媒体 → 校验迁移版本、核心计数、媒体引用与摘要 → 按该 release 启动应用 → 执行只读健康检查与业务抽检 → 退出维护态并记录审计。恢复失败时保持写入关闭、维护态为 `paused` 并记录失败原因，不自动猜测另一个备份，不自动删除已恢复数据，不自动切回未验证状态；每次尝试独立审计。

生产恢复的 release 选择：优先使用备份 `metadata.env` 的 `image_tag`，操作者可用 `--release-tag` 显式覆盖；所选 release 所需的应用镜像（api/worker，启用 renderer override 时含 renderer）必须在本机存在，且 API 镜像迁移最高版本必须等于备份记录（也等于恢复后的数据库版本），否则在停写前拒绝恢复。恢复成功后 `deploy.env` 的 `GUIWEI_IMAGE_TAG` 同步为所选 release，后续 maintenance/status 与启动使用同一 tag；不再默认使用 `deploy.env` 当前 tag，避免 fresh 失败后“新镜像启动旧 schema”。维护态由 `ops restore` 协调：恢复前写入 `paused`，成功后写 `resolved`（`result=restored`），失败保持 `paused` 并写 `lastError`，由操作者按 runbook 修复后重试或前向部署。生产数据库已存在时，恢复使用 `pg_restore --clean --if-exists` 重建备份内对象；当前媒体目录先保留为 `data/files.pre-restore-*` 回滚点再解包。

恢复场景矩阵：

| 场景 | 目标 | 前置 | 结果 |
|---|---|---|---|
| 例行验证 | 隔离目标 | 最近有效备份或指定备份 | 恢复并跑只读健康检查，不接流量 |
| 发布前确认 | 隔离目标 | 部署前备份点 | 证明该备份可恢复 |
| 灾难恢复 | 公网目标 | Lead 确认、安全点备份、停机 | 覆盖数据库与媒体，恢复流量 |
| 数据误删 | 公网目标 | 明确备份、影响评估、停机 | 回到选定备份时点，其后写入丢失 |
| fresh 重建后需要回退 | 公网目标 | 重建前已校验的 backup-id、停机 | 覆盖重建后的数据，回到重建前备份时点 |

RPO/RTO 测量：RPO = 当前时间 − 最近有效备份生成时间（通过校验且经过恢复验证）；RTO = 从选定备份到服务可检查的耗时，包含解冻、下载、恢复与健康检查。演练与恢复记录必须写入实测值，不得用目标值代替实测值。

备份对象对账：`db.dump` 的可恢复性由演练证明；媒体计数与数据库中的媒体引用抽样比对；`manifest.json` 与 `SHA256SUMS` 必须一一对应，缺失或多余对象都判失败；生成时间、校验时间与演练时间分别记录，不能用其中一个替代另一个。

备份与部署的关系：部署前备份用于数据恢复，发布产物用于应用与站点回滚；两者不能互相替代，也不从同一发布目录分发。

演练与保留的关系：季度演练使用的备份必须在保留期内且仍可解冻；保留清理不得删除最近成功演练依赖的备份。恢复点被清理后，其演练结论不再代表当前恢复能力。

## 4. 契约与失败语义

**部署门禁**：OSS 启用的环境要求最近一次完整备份在 36 小时内、已通过远端校验且对象完整；同时部署流程自身必须生成并校验一个 `pre-deploy` 备份点。未启用 OSS 的环境以隔离本地归档替代 `pre-deploy` 门禁，并在证据中标注口径偏差。只检查对象存在或上传命令退出码不构成门禁通过。

| 场景 | 行为 |
|---|---|
| 备份在采集开始前失败（凭据/锁/预检） | 不生成恢复点；不修改状态文件，既有成功状态不变 |
| 备份在采集开始后失败 | 只记录 `lastFailure`（阶段/错误/attempt）；既有成功状态不变 |
| 上传中断 | 不接受部分对象；失败记录独立于成功状态；重试不覆盖已有对象 |
| 远端校验失败 | 备份不可用；保留对象供诊断；记录 `lastFailure` 并阻断依赖它的部署 |
| 校验失败 | 只追加 `lastVerifyFailure`；既有 `lastVerify` 与成功时间不变；依赖该校验的 fresh 门禁拒绝 |
| manifest/摘要被篡改 | 校验、演练、恢复与部署门禁全部拒绝 |
| 解冻失败 | 演练失败，记录失败阶段与耗时；不更新成功时间 |
| 数据库 dump 损坏 | 校验/恢复失败；不触碰目标库 |
| 媒体归档缺文件 | 对账失败；不标记完整备份 |
| 磁盘不足 | 停止备份或恢复；生成问题；不删除受保护对象 |
| 恢复中断 | 保持写入关闭并保留现场；转人工处置，不自动切换恢复点 |
| 隔离本地归档失败 | 部署在迁移前中止；保留 `.failed-*` 现场；不用部分归档代替部署前数据点 |

## 5. 保留与清理

- OSS 备份保留 30 天；dev 隔离本地归档保留最近 5 份。30 天保留由 bucket lifecycle（`ops backup lifecycle --apply`）与应用侧清理共同保证；应用侧 `GUIWEI_BACKUP_OSS_RETAIN_DAYS` 与 `backup-oss.env.example` 默认值均为 30，`backup.json.retention.days` 由该配置写入，配置漂移时命令输出告警；`--status` 只读核对受管规则，`--apply` 幂等写回并回读，不删除现有备份对象；`ops gc` 只处理本地过程目录与站点版本，不删除 OSS 备份对象。清理前执行 dry-run，核对最近成功备份数量与年龄、最近成功演练/隔离恢复依赖的备份、正在进行的恢复/演练/部署引用、对象是否处于解冻处理中、是否违反最短保留天数。
- `ops gc` 只删除保留策略之外且未被活跃任务引用的备份与过程目录；最近归档与最近成功演练/隔离恢复引用的归档始终保留。不删除当前/上一 release 引用的站点版本、数据库卷、媒体目录或唯一恢复点。
- 本地备份/恢复过程目录必须有 owner、创建时间、run ID 与 TTL，任务结束后删除；清理动作写入审计摘要。

保留检查在清理前执行 dry-run：最近成功备份数量与年龄、最近成功演练依赖的备份、进行中的恢复/演练/部署引用、对象解冻状态、最短保留天数。任何一项不满足时暂停清理并生成问题。

| 场景 | 行为 |
|---|---|
| 备份锁冲突 | 等待当前备份完成；不并发写同一 OSS 前缀 |
| OSS 对象被误删 | 校验失败并生成问题；从版本/删除保护恢复，或接受 RPO 损失并记录 |
| 恢复目标仍有写入 | 拒绝执行生产恢复，先停止应用写入与 Worker |

## 6. 边界与扩展

- 不提供 PITR/WAL 持续归档与多副本异地存储；提高 RPO 或降低丢失窗口需要重新评估备份频率、存储成本与恢复验证，不能在未验证的情况下宣称更强保证。
- 新增备份对象（例如模型资产或额外媒体目录）必须同时定义 manifest 字段、校验方式、演练对账与恢复顺序，不改变现有 backup-id 目录语义。
- 恢复目标扩展到第二环境时，备份与恢复命令仍以 `--target` 区分目标，环境隔离与确认规则不变。

## 7. 相关文档

[recovery-observability-design.md](./recovery-observability-design.md)、[deployment-design.md](./deployment-design.md)、[control-plane-design.md](./control-plane-design.md)、[runtime-security-design.md](./runtime-security-design.md)、[devops-platform.md](./devops-platform.md)、[production-runbook.md](./production-runbook.md)。

## 附录：备份对象与清单字段

| 对象 | 内容 | 关键校验 |
|---|---|---|
| `db.dump` | PostgreSQL 一致性逻辑备份 | 文件大小、SHA-256、迁移版本、可恢复性 |
| `media` 归档 | 媒体与派生文件 | 对象数、每对象大小与摘要、引用抽样 |
| `metadata.env` | 生成时间、数据库版本、迁移版本、媒体计数、起止时间、环境标识 | 字段完整性、环境一致、时间不越界 |
| `manifest.json` | 每个对象的名称、字节数、SHA-256、内容类型、生成时间、schema 版本、压缩方式 | 覆盖全部对象、无重复、无遗漏 |
| `SHA256SUMS` | 对象摘要清单 | 逐文件复算、与 manifest 一致 |

恢复前至少完成：环境标识核对、manifest schema 受支持、对象数量与大小一致、逐对象摘要通过、数据库可启动且迁移版本与 manifest 一致、媒体引用抽样可读。任何一项不满足即拒绝恢复并保留现场。

## 附录：恢复检查清单

恢复前：

- 已明确 backup-id、来源环境与恢复目标（隔离/生产覆盖）；生产覆盖有安全点备份与停写确认。
- manifest 与 `SHA256SUMS` 均受当前恢复器支持；对象数量、大小与摘要全部通过。
- 目标主机资源、磁盘、inode 与数据库版本满足恢复要求。

恢复后：

- 数据库可启动，迁移版本与 manifest 一致；核心表计数与备份元数据一致。
- 媒体对象数量、大小与摘要一致；抽样引用可读。
- 应用使用兼容 schema 的 release 启动；只读健康检查与关键业务抽检通过。
- 已记录起止时间、RTO、恢复路径、操作者与差异；失败时保持写入关闭并保留现场。
- 清理恢复过程对象；不删除 OSS 备份对象与审计记录。
