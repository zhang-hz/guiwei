# 问题中心

## 1. 定位与边界

问题中心是公网环境运行状态的**只读设计契约**：把安全、备份、发布、迁移、健康、CDN 证书、容量、运行时与宿主控制面异常收敛为结构化问题，供管理员主动查看。它不承担即时通知、值班升级或日志平台职责。

当前运行面**不新增独立问题数据库、API 或页面**：问题记录由状态来源（审计、部署/备份/健康证据、受限结构化日志与 `status.warnings`）聚合；独立存储、API 或页面属于扩展点。管理台只提供只读状态/任务/存储/告警摘要页，以及固定低风险操作队列（备份、校验、清理、CDN 证书续期）；发布、回滚、恢复、演练只有 CLI 入口。

## 2. 设计契约

| 维度 | 取值 |
|---|---|
| 类型 | `security`、`backup`、`release`、`migration`、`health`、`certificate`（CDN 证书）、`capacity`、`runtime`、`control_plane` |
| 严重性 | `info`、`warning`、`critical`；列表按严重、警告、提示排序，任务优先级不作为严重性 |
| 状态 | `active`（仍存在）、`acknowledged`（管理员记录知悉，仍存在）、`resolved`（观测到恢复，移出当前列表） |
| 聚合 | 稳定指纹 `kind + service + target + stableErrorCode + boundedContext`；活动期间同指纹更新最近出现时间、次数与最高严重性，不产生无界重复记录 |
| 保留 | 结构化问题记录保留 180 天；清理写入审计摘要；恢复后移出当前列表，历史仍可查 |

约束：

- 恢复状态由来源观测判定；管理员只能标记知悉，不能提交 `resolved`，也不能手工关闭仍未恢复的问题。
- 不发送邮件、即时消息、Webhook 或短信；管理员通过管理台只读视图、`ops status` 与运维日志主动查看。
- 问题详情只允许错误码、时间窗、数值指标、release/backup/request/job 标识、service、host 别名、脱敏摘要与 runbook 标识；禁止请求正文、Cookie、token、密码、AI key、完整用户资料、媒体内容、环境变量值与完整堆栈。
- 问题数据读取失败时显示能力不可用，不把空列表当作“没有问题”；问题写入失败不阻塞普通业务请求，来源写受限结构化日志并由 `ops status` 汇总补偿。

## 3. 扩展与维护

- 独立问题数据库/API/页面、跨主机集中检索、外部告警、多管理员协作确认属于扩展项；启用前必须重新定义存储、只读边界、来源接入与降级路径。
- 类型、严重性与状态的变更需同步来源映射、脱敏字段、保留策略与客户端契约；不得在运行时逐次绕过或按请求参数修改。
- 问题中心的契约只在本篇定义；其他文档引用本篇，不重复字段或生命周期定义。

## 4. 相关文档

[可观测性与运维](./observability-and-ops.md)、[恢复与可观测](../operations/recovery-observability-design.md)、[运行时安全](../operations/runtime-security-design.md)、[生产 runbook](../operations/production-runbook.md)、[边缘失败与恢复](./edge-cases-and-failures.md)。
