# 恢复与可观测设计

本文回答“恢复能力如何被证明、运行状态从哪里来、问题如何被记录与保留”；它位于运维平台的数据面与运行面交界，向上承接[运维平台总体设计](./devops-platform.md)的备份与状态入口，向下引用[备份与恢复](./backup-restore.md)的对象与操作步骤，并提供问题中心设计契约（当前运行面以状态快照、审计与日志承载）。相邻文档：部署备份门禁见[deployment-design.md](./deployment-design.md)，安全事件来源见[runtime-security-design.md](./runtime-security-design.md)，问题中心设计契约见[问题中心](../backend/problem-center.md)。

## 1. 边界与不变式

1. **OSS 是生产唯一全量备份存储**：公网主机不保留全量备份、基础备份或 WAL 归档，只在备份与恢复过程中使用受限目录。未启用 OSS 的环境（dev）以隔离本地归档完成对应链路，manifest 标注 `local-archive-deviation`，不作为生产恢复能力证明。
2. **恢复必须可证明**：生产备份只有经过远端校验、解冻下载、隔离恢复与数据对账，才能作为有效恢复点；dev 本地归档以摘要复算、manifest 对账与一次性实例恢复证明；上传成功不等于可恢复。
3. **恢复只经 CLI**：`ops restore` 是唯一恢复入口；管理台不提供恢复、回滚或演练入口。
4. **状态快照不是业务真相**：状态由容器、部署历史、OSS、systemd、主机采集与问题记录聚合；判断健康必须读取来源，不能只看快照。
5. **无远程告警**：系统不发送邮件、即时消息、Webhook 或短信；管理员主动查看状态快照、`ops status` 与运维日志。
6. **问题历史保留**：问题恢复后从当前列表移除，结构化历史在保留期内可查；保留期与状态语义见[问题中心](../backend/problem-center.md)。
7. **问题记录不携带敏感内容**：只记录脱敏摘要、稳定错误码与内部标识。

明确不提供（非当前设计）：PITR/WAL 持续归档、外部监控与告警平台、自动值班升级、跨主机状态汇总。

## 2. 组成与职责

### 2.1 恢复能力面

| 能力 | 命令 | 证明什么 |
|---|---|---|
| 备份 | `ops backup` | 数据库与媒体形成一致快照，上传 OSS 并完成远端校验 |
| 校验 | `ops verify` | 最近备份的远端对象、大小、清单与摘要仍然有效（不解冻） |
| 演练 | `ops drill` | 从 OSS 解冻下载，在隔离目标恢复并完成计数对账与耗时证据 |
| 恢复 | `ops restore` | 从明确指定的备份恢复目标环境，并留下审计与对账结果 |

备份对象、目录布局、校验字段、恢复步骤与 RPO/RTO 口径由[backup-restore.md](./backup-restore.md)定义；本文只定义这些能力的保证、门禁与证据要求。

### 2.2 状态采集

| 来源 | 权威字段 |
|---|---|
| 容器运行态 | 实际容器、镜像 digest、健康状态、重启次数 |
| 部署历史 | 当前与上一 release、操作者、健康结果、回滚动作 |
| OSS 备份状态 | 最近完整备份、校验时间、对象摘要、最近演练结果 |
| systemd | timer/path 状态、上次结果、下次触发时间 |
| 主机采集 | CPU、内存、磁盘、inode、时钟偏差 |

- `ops status` 由状态刷新 timer（每 5 分钟及启动后）与关键操作完成后主动生成，原子写入 `ops/`；管理台轮询快照，不直接访问 Docker socket、systemd 或 OSS 凭据。
- 快照生成失败时不覆盖上一份；管理台按 `generatedAt` 与读取错误显示“不可用/过期”，不能显示为健康空态。

状态快照字段（聚合视图，不是业务真相）：

| 字段 | 来源/语义 |
|---|---|
| `schemaVersion` / `generatedAt` | 快照 schema 与生成时间；读取方按 `generatedAt` 判断新鲜度 |
| `releases` | 站点清单投影：`current`、`previous`、`cdnBase`、`updatedAt`、`manifest`、`retention`、`items[]` |
| `backup` | 备份/校验/演练段：`lastBackup`、`lastVerify`、`lastVerifyFailure`、`lastFailure`、`lastDrill`、`retention`、`rpoHours`；dev 隔离归档另有 `lastRestore`、`authority`、`history` |
| `certificate` | CDN 证书：`domain`、`status`、`notAfter`、`daysLeft`、`lastCheckedAt`、`message`、`mode`；可为空 |
| `system` | `diskUsedPercent`（df 口径）、`diskUsedPercentTotal`、`diskAvailableBytes`、`diskUsedBytes`、`diskTotalBytes`、`diskComposition{releases{count,bytes,keep},docker{images,imagesBytes,reclaimableBytes,reclaimable}}`、`gc`、`timers[]`、`ci`、`deploy`、`deployHistory[]`、`maintenance`；磁盘不可采集时可为空 |
| `actions` | `pending`、`running`、`recent[]` |
| `warnings[]` | 快照生成过程中的告警 |

以上为快照的顶层字段；容器运行态与健康由容器运行环境直接读取，快照新鲜度由读取方按 `generatedAt` 判断。

指标口径：使用低基数标签，不包含用户 ID、物品名、文件路径或 request ID；范围包括 API 请求与延迟、任务队列、主机资源、备份年龄与校验状态、部署健康结果。首版观测面为状态快照、`ops status` 与管理台只读页；外部时序库与日志平台属于扩展项。

### 2.3 问题中心

问题中心的唯一设计契约见[问题中心](../backend/problem-center.md)：来源类型、严重性、状态、稳定指纹、保留期与只读边界。问题中心仍按该契约保留设计边界，当前不新增独立问题数据库/API/页面。管理台只读展示状态/任务/存储与告警摘要。

## 3. 关键流程

### 3.1 备份与部署门禁

部署前必须完成一次 `ops backup --label pre-deploy` 并通过校验（OSS 远端或 dev 本地归档）；未启用 OSS 的环境以隔离本地归档替代该门禁并在证据中标注偏差。每日定时备份维持 RPO 口径。部署预检与 `ops deploy` 读取最近备份的新鲜度、校验状态、环境标识与对象完整性；不满足时中止部署，而不是用“上传命令退出码为 0”代替校验。

### 3.2 校验与季度演练

`ops verify` 定期校验最近备份；`ops drill` 至少每季度执行一次：生产从 OSS 解冻下载并在隔离目标恢复，dev 校验隔离本地归档并启动一次性 PostgreSQL 恢复。演练验收：数据库可启动且迁移版本与清单一致；核心表计数与备份元数据一致、抽样引用完整；媒体摘要与数量一致；只读健康检查通过且不向外部发送业务事件；从选择备份到可检查耗时满足 RTO 口径；备份年龄满足 RPO 口径；隔离容器与目录完成清理并留有证据。演练与隔离恢复记录 `lastDrill.reconcile = {files, diffs, skipped}`：文件数来自固定清单 13 reconcile + 3 repair（缺任一则演练 FAIL，不记录 0 差异）；pre-0028 备份的标签域检查跳过时 `skipped=label-domain(pre-0028)`、pre-0024 跳过 04/05 时记录 `lifecycle-and-unique(pre-0024)`；`04_lifecycle` 以备份创建时刻作参考时间（`guiwei.reconcile_reference_time`），避免旧快照把“快照后自然到期”计为差异；演练失败不更新“最近成功演练”状态，并生成问题。

演练证据清单：backup-id、manifest 摘要、远端校验结果、解冻与下载耗时、数据库恢复耗时、计数对账结果、媒体对账结果、只读健康检查结果、RPO/RTO 实测值、清理结果。证据写入恢复记录，供 `ops status` 与演练历史查询；失败记录同样保留，不覆盖既有成功记录。

### 3.3 生产恢复

生产恢复由 Lead 明确选择 backup-id 后执行：确认备份来自公网环境且摘要有效；生成新的安全点备份；停止应用写入与 Worker；恢复数据库与媒体；校验迁移版本、核心计数与媒体引用；启动兼容该 schema 的 release；执行只读健康检查与业务抽检；恢复流量并记录操作者、备份摘要、耗时与结果。恢复失败时保持写入关闭，不自动猜测其他备份，不自动删除已恢复数据；每次尝试独立审计。

### 3.4 状态与问题生命周期

```text
来源事件 → 稳定指纹 → active（计数/最近时间更新）
         → 管理员确认 → acknowledged
         → 来源观测恢复 → resolved（移出当前列表，历史保留）
```

状态刷新与问题聚合失败时，上一份快照保留但不覆盖；管理员按 `generatedAt`、`ops status --json` 与 journal 交叉确认过期/不可用。恢复或部署等关键操作完成后主动刷新状态，避免页面滞后。

刷新触发：状态刷新 timer 每 5 分钟运行一次并在启动后立即运行；部署、回滚、备份、校验、演练、恢复与 CDN 证书操作完成后主动刷新。刷新只读取来源并写快照，不修改容器、数据库或站点。状态快照只覆盖本栈与 CDN；宿主 Caddy、入口证书与其它宿主站点由服务器 ops 的观测面负责。

## 4. 契约与失败语义

| 场景 | 行为 |
|---|---|
| 备份上传成功但远端校验失败 | 该备份不构成恢复点；生成问题并阻断依赖它的部署 |
| 备份对象缺失、大小不符或摘要不符 | 校验失败；保留旧的成功事实，标记当前失败/过期 |
| 冻结对象无法解冻 | 演练失败；不更新最近成功演练；记录耗时与失败阶段 |
| 数据库能从备份启动但计数不符 | 演练失败；不标记备份可用 |
| 生产恢复中断 | 保持写入关闭并保留现场；转人工处置；不自动切换恢复点 |
| 问题写入失败 | 业务请求不阻塞；写受限日志；管理台按 `warnings` 与读取错误显示能力降级 |
| 状态快照过期或损坏 | 保留上一份但不覆盖；页面按 `generatedAt`/读取错误显示不可用；不显示健康空态 |
| 最近成功演练超过约定周期 | 生成当前问题；不把“曾经演练过”当作当前恢复能力 |
| 入口 TLS 或宿主站异常 | 不在 guiwei 状态与问题中心内；由服务器 ops 入口检查处置 |
| 问题清理 | 按[问题中心](../backend/problem-center.md)契约执行；写入清理审计摘要 |

## 5. 边界与扩展

- 当前恢复以 OSS 全量备份为唯一权威；提高 RPO 需要更高频备份或 WAL 归档，属于需要重新评估成本与复杂度的扩展，不在现有设计内。
- 引入远程告警、集中日志或多主机状态汇总时，问题类型、指纹、脱敏字段与保留规则保持不变；扩展只增加投递与检索路径，不改变问题语义。
- 问题中心如需独立数据库/API/页面，必须先定义管理台只读边界、来源接入与降级路径；在此之前问题能力由现有状态与日志承载。

## 6. 相关文档

[backup-restore.md](./backup-restore.md)、[deployment-design.md](./deployment-design.md)、[devops-platform.md](./devops-platform.md)、[control-plane-design.md](./control-plane-design.md)、[runtime-security-design.md](./runtime-security-design.md)、[production-runbook.md](./production-runbook.md)；问题中心设计契约见[问题中心](../backend/problem-center.md)，可观测性约定见[可观测性与运维](../backend/observability-and-ops.md)。

## 附录：状态来源与新鲜度

| 来源 | 关键字段 | 刷新方式 | 过期/不可用语义 |
|---|---|---|---|
| 容器运行态 | 服务名、镜像 digest、健康、重启次数 | 状态刷新 timer / 操作后主动刷新 | 不可读时标记服务状态未知，不显示为健康 |
| 部署历史 | 当前/上一 release、门禁结果、回滚点 | `ops deploy` 写入 | 历史缺失时仅保留可证明状态 |
| OSS 备份 | 最近备份、校验时间、对象摘要、演练结果 | `ops backup/verify/drill` 写入 | 超过新鲜度阈值即阻断部署 |
| systemd | 单元状态、上次结果、下次运行 | timer/path 运行态读取 | 单元缺失或失败进入问题状态 |
| 主机采集 | CPU、内存、磁盘水位（df 口径与总量口径）、inode、发布产物构成（bundle/镜像）、时钟偏差 | 状态刷新 timer | 采集失败时不猜测数值，读取方显示过期/不可用 |

状态快照是“可检查的聚合视图”，不是业务事实源。任何来源失败都保留上一份快照但不写入过期标记；管理台与 `ops status` 按 `generatedAt` 与读取错误显示过期/不可用，而不是显示空健康。
