# 任务、运行与调度（Jobs, Runs & Events）

> 归位 GUIWEI 后端知识文档。定位：**哪些工作不能占用请求、任务怎样执行、Run 怎样暂停与恢复、失败如何发现与重放**。
> 关联：[总览](./overview.md) · [AI Harness](./ai-harness.md) · [检索与 AI](./search-and-ai.md) · [媒体与模型](./media-and-models.md) · [可观测与运维](./observability-and-ops.md) · [失败用例](./edge-cases-and-failures.md)
>
> 实现契约：任务 handler、领取 SQL、重试/死信/取消规格以[后端实现](../implementation/backend.md) §7 为准；`jobs/runs` 状态机与确认边界以[数据与接口契约](../implementation/data-and-api.md) §3.2/§7.12 为准。本文只描述任务与 Run 的概念、边界与调度语义。

需求追溯：FR-802、FR-1001–FR-1003、FR-1104、NFR-202、NFR-203、NFR-108、DR-3.2–DR-3.4、C-02、C-06、C-14、A-01、A-04。

## 1. 目的与范围

本文定义异步任务边界、队列选型、任务模型与清单、Run 状态、事务边界、调度与时区、进度推送、失败重试与重放。

不覆盖：具体任务的业务语义（见 [媒体与模型](./media-and-models.md)、[检索与 AI](./search-and-ai.md)、[AI Harness](./ai-harness.md)）、HTTP 端点契约（见 [api](./api.md)）、部署与告警（见 [可观测与运维](./observability-and-ops.md)）。

**规模约束**：单家庭、2 人、单 VPS、单 PostgreSQL、单 Worker。不做平台级任务编排。

## 2. 术语

| 术语 | 含义 |
|------|------|
| 任务（job） | 一次可执行的工作单元，有输入、重试策略、超时与终态 |
| 运行（run） | AI Harness 的生产执行单元；有状态、检查点、可恢复 |
| 运行步骤（run_step） | Run 内一次模型/工具/阶段步骤的轻量记录 |
| 幂等键 | 唯一标识一次逻辑工作，重复入队合并为同一任务 |
| 退避（backoff） | 失败后按指数 + 抖动延迟重试 |
| 死信（dead letter） | 超过重试上限后保留、等待人工处理的任务 |
| at-least-once | 至少执行一次；重复执行必须被幂等逻辑吸收 |
| 内置定时器 | Worker 内按周期触发清理/提醒的定时器；不设独立 scheduler 进程 |

## 3. 为什么需要异步

判断标准：**该工作的耗时不可控、可能失败、且失败不应阻塞用户主流程**。

| 工作 | 同步代价 | 异步收益 | 失败的用户影响 |
|------|----------|----------|----------------|
| 参考生成/模型生成/编译/渲染 | 30 秒–数分钟 | 请求快速返回、可隔离；失败按 Run 生命周期清理 | 当前已绑定模型保持不变；无可用模型时显式显示不可用 |
| AI 添加/补全/找物 | 1–8 秒 | 保持同步以满足交互延迟 | 降级手动/关键词 |
| 收纳建议 | 秒级到数十秒 | 不占 HTTP、可重试 | 基础统计/稍后重试 |
| 缩略图与图片转码 | 百毫秒–数秒，CPU 密集 | 上传快速完成、可批量 | 前端用原图先行显示 |
| 搜索索引更新 | 写路径嵌入会增加写延迟与失败耦合 | 写请求只写业务数据 + job | 搜索短暂滞后 |
| 全量重索引/重建 | 分钟级 | 可分批、可断点续跑 | 搜索降级 |
| 导出打包 | 分钟级且占用 IO | 后台生成、私有鉴权下载 | 稍后重试 |
| 低库存/临期提醒扫描 | 定时批量 | 与请求解耦、按时区触达 | 站内提醒延迟 |
| 清理/GC | 与请求无关 | 可限速、可错峰 | 存储上涨告警 |

不异步的边界：单条记录 CRUD、库存取用/补货、搜索查询本身、图片校验的轻量头部检查。不能因为「以后可能慢」就把交互路径推入队列。

## 4. 队列选型

### 4.1 结论

**PostgreSQL `jobs` 表 + 单 Worker 轮询**。

- 业务写与入队同事务，不需要 outbox。
- 单 Worker 单并发，不需要租约/心跳/多 Worker 协调。
- Worker 启动时把遗留 `running` 重置 `queued`，用 job id/幂等键保证不重复副作用。
- 状态与业务数据同库，可直接 SQL 查询、备份、恢复。
- 不引入 Redis、外部队列、消息中间件。

### 4.2 为什么不引入 outbox/lease/多 Worker

| 机制 | 为什么不需要 |
|------|--------------|
| outbox | 业务写与 `jobs` 同库，直接同事务插入即可；不需要二次投递 |
| lease/heartbeat | 单 Worker；崩溃后启动重置 `running` 即可恢复 |
| 多 Worker 协调 | 2 人规模不需要；未来需要时再引入租约或外部队列 |
| 消息中间件 | 当前吞吐与可靠性由 PG 足够覆盖；多一个组件多一套运维 |

## 5. 任务模型

### 5.1 状态机

```
queued ──领取──▶ running ──成功──▶ done
   ▲                │
   │                ├─可重试失败──▶ queued（退避）
   │                ├─超过重试上限──▶ dead（死信，保留载荷）
   │                └─取消/家庭注销──▶ canceled
   └─Worker 启动重置 running──────────┘
```

状态以 `jobs.status` 为准，对外（API/SSE）直接使用同一套 `JobStatus`：`queued`、`running`、`done`、`dead`、`canceled`，不做别名映射。`export_jobs`、`upload_sessions`、`clay_model_revisions.status` 等是各自资源的状态字段，不属于 `jobs` 状态空间。

- Run 状态独立：生产 Run 允许 `queued → canceled`（排队期取消直接终态，不写 `run_steps`）；正常路径为 `queued → running → done | failed | canceled`。用户预览确认与物品绑定是生成完成后的独立事务，不属于 Run 状态；`runtime` Run 只允许 `running → done | failed | canceled`。

### 5.2 数据模型

| 表 | 关键字段 | 说明 |
|----|----------|------|
| `jobs` | `id`、`family_id`、`type`、`payload`、`status`、`priority`、`idempotency_key`、`run_at`、`attempts`、`max_attempts`、`last_error`、`progress`、`stage`、`created_at`、`updated_at` | 执行队列 |
| `runs` | `id`、`job_id`、`profile`、`family_id`、`status`、`input`、`output`、`error`、`checkpoint`、`created_at`、`finished_at` | AI 生产 Run；状态机由执行契约定义 |
| `run_steps` | `id`、`run_id`、`seq`、`type`、`data`、`created_at` | 模型/工具/阶段步骤；随 Run 保留（终态 Run 90 天级联删除） |
| `job_events`（可选） | `job_id`、`seq`、`event`、`data`、`created_at` | SSE 断线重放；随任务保留（终态任务 30 天级联删除） |

- 模型生产执行状态由 `jobs`/`runs`/`run_steps` 表达；模型阶段写入 `run_steps`，模型业务视图从 `runs`/`run_steps` 派生。
- 任务载荷只放 ID 与最小参数，不放照片/文件内容。

### 5.3 幂等与重试

- 入队：`enqueue(type, payload, { idempotencyKey, runAt, familyId })`；同幂等键在未终态时返回已有任务。
- 处理器必须幂等：重复投递不重复副作用；副作用用业务幂等键/条件写吸收。
- 可重试错误（网络、超时、瞬时锁冲突）→ 指数退避；不可重试错误（校验失败、格式不支持、权限不足）→ 立即终态。
- 死信保留完整载荷与错误；重放由受控 CLI 运维入口执行并写审计，管理台任务页只读。
- 取消：`queued` 立即置 `canceled`；`running` 写入 `cancel_requested_at`，Worker 在检查点检测后置 `canceled`；终态任务取消返回 409 `JOB_NOT_CANCELABLE`。

## 6. 任务清单

| 任务名 | 触发 | 输入（摘要） | 幂等键 | 重试/退避 | 超时 | 说明 |
|--------|------|--------------|--------|-----------|------|------|
| `media.thumbnail` | 照片上传完成 | `{fileId, variants[]}` | `fileId` | 3 次：5s/30s/2min | 20s | 失败前端用原图 |
| `media.gc` | Worker 定时器每小时 | `{}` | 时间片 | 1 次 | 60s | 清理过程/无引用文件 |
| `clay.generate` | 用户提交新建或新 Run | 目标快照、可选参考；新 Run 从空 Source 开始 | 输入、版本与逻辑请求 | 预算内有界重试 | 系统配置 | 质量未达标待修改，离页继续 |
| `clay.review` | 工作内容自检或重试检查 | 工作内容、目标、五视图与自检版本 | 完整自检身份 | 有界重试 | 系统配置 | 不可用保留检查未完成，不能确认 |
| `clay.render` | 工作内容观察或派生资产重建 | 内容、实例参数与五视图 | 图片派生身份 | 有界重试 | 系统配置 | 版本和参数匹配，不降低画质 |
| `clay.continue` | 同一 Run 内用户补充、评价重试或预览反馈 | 当前工作 Source、新要求或重试动作 | 用户动作身份 | 步骤幂等 | 系统配置 | 继续当前 Run；预算耗尽即终止并清理，不提供续跑 |
| `clay.batch`（扩展） | 批量目标清单 | 目标与批次预算 | 批次身份 | 任务级 | 按批 | 复用同源生成与质量闭环 |
| `search.index.item` | 物品写操作 | `{familyId, itemId, itemVersion}` | `itemId` | 3 次：2s/10s/1min | 10s | 写入后 P95 ≤2s 可见 |
| `search.reindex.family` | 管理操作/索引版本升级 | `{familyId, indexVersion}` | familyId+version | 2 次 | 30min | 分批、可续跑 |
| `ai.storage_advice` | 用户请求收纳建议 | `{familyId, scope}` | 请求幂等键 | 2 次 | 60s | 只读、文字建议 |
| `ai.memory.aggregate` | Worker 定时器/审核完成 | `{scope}` | 时间片/事件 | 1 次 | 60s | 系统记忆整理 |
| `export.family` | 用户请求导出 | `{familyId, format}` | 请求幂等键 | 2 次：1min/5min | 10min | 产物 7 天有效 |
| `notify.reminder.scan` | Worker 定时器每 15 分钟 | `{types[]}` | 家庭+本地日期+类型 | 3 次：1/5/15min | 60s | 站内提醒 |
| `ops.cleanup` | Worker 定时器每日 | `{targets[]}` | 日期+目标 | 1 次 | 5min | 媒体过期/引用对账、jobs/runs/idempotency 保留、`auth-throttle`、`auth-pair`、`lifecycle-expired`、`admin-import`、`export-retention`、`items-trash`、`spaces-trash`、`family-deletion`、`notifications-retention`、`audit-retention`、`history-retention`、`render-retention`、`model-library` 十八目标全集（唯一来源 `OPS_CLEANUP_TARGETS`）；`runs-retention` 先收尾超 TTL 的 `waiting_human` Run 与终态 Run 残留再删除过期行；`admin-import`/`export-retention` 释放导入/导出 owner 文件引用并软删无引用文件（字节由 `media.gc` 宽限回收），导出历史行保留 30 天；`spaces-trash` 物理删除到期回收站柜子/收纳盒（RESTRICT 阻塞行跳过计数）；`family-deletion` 执行冷静期到期家庭物理删除（业务行/文件行级联、无家庭归属用户删除、审计）并在事务提交后删除媒体对象；`notifications-retention`（已读 90 天/未读 180 天）、`audit-retention`（365 天）、`history-retention`（移动/流水/已归还借还/AI 用量 365 天、purged 文件行 90 天）与 `render-retention`（终态任务 30 天/离线客户端 7 天）、`model-library`（终态 run 90 天、终态 target/batch 30 天；清 run 置空 `registered_by_run_id`、清 target 先删 run、清 batch 仅置空 `batch_id`，不写业务审计）按保留期分批删除；未知目标或缺端口直接失败（不静默 skipped），逐目标写 `job_events` |

### 6.1 模型任务的领域结果

job 完成不代表模型质量通过。工作内容待确认、待修改、检查未完成与执行失败分别表达。模型调用和工具重试都纳入预算；响应丢失的调用标记不确定，不承诺供应商恰好一次计费。活动 Run 保护当前工作内容；取消、覆盖、不可恢复失败或预算终止后删除工作内容，只保留终止状态与错误摘要。详见[模型生成](./model-generation.md)。

## 7. 事务边界

```
业务事务：
  INSERT/UPDATE 业务表
  INSERT audit_logs（同事务）
  INSERT jobs（需要异步副作用时，同事务）
COMMIT
```

- 业务写、审计、job 入队同事务；回滚则全部回滚。
- 不写 outbox；Worker 直接消费 `jobs`。
- 长任务不在请求事务内执行；生产 Run 由 API 入队时与 job 同事务创建（`status=queued`），Worker 领取后置 `running` 并记录检查点。
- 模型生产：jobs 负责执行，runs 与检查点支持阶段恢复，模型库保存当前工作内容与质量证据；预览确认、发布当前指针与物品绑定按模型库事务边界执行，发布不是所有模型写入的时机。

## 8. 调度与时区

- **不设独立 scheduler 进程**；Worker 内置定时器负责清理、提醒扫描、系统记忆整理。
- 业务提醒的调度状态存 `reminders.next_run_at`；系统级周期任务由 Worker 定时器配置维护。
- 定时器只产生任务，不做业务处理；产生任务使用幂等键（`type + 触发时间片`）防重复。
- 时区：时间戳 UTC；家庭时区存 IANA 名称；提醒按家庭本地日界计算；夏令时不存在的本地时间跳过，重复的只触发一次。
- 家庭修改时区后重算后续 `next_run_at`；已产生任务不追溯。

## 9. 进度与实时（SSE）

| 项 | 设计 |
|----|------|
| 端点 | `GET /jobs/:id/events`（`text/event-stream`）；任务必须属于有效家庭 |
| 事件类型 | `progress`（status/stage/progress/message）、`done`（产物引用）、`error`（code/stage/message） |
| 断线重放 | 事件 `id` 单调；客户端带 `Last-Event-ID`，服务端从 `job_events` 回放（随任务保留，终态任务 30 天后级联删除） |
| 心跳 | 每 15 秒注释行 |
| 降级 | SSE 不可用 → 轮询 `GET /jobs/:id` |
| 取消 | `POST /jobs/:id/cancel`；运行中为协作式 |
| 隐私 | 事件只含本任务信息与引用，不含其他家庭数据或完整错误堆栈 |

- 事件数据中的 `status` 使用同一 `JobStatus`（`queued/running/done/dead/canceled`）：终态事件为 `done`（`status=done`）或 `error`（`status=dead`），不做别名映射。

## 10. 可观测与运维

| 指标 | 含义 | 问题检测阈值（默认） |
|------|------|------------------|
| `jobs_queued` | 待执行任务数 | >500 持续 10 分钟 |
| `jobs_oldest_queued_age` | 最老待执行任务年龄 | >5 分钟 |
| `jobs_running` | 执行中任务数 | 持续 = 1 且 >15 分钟（疑似卡死） |
| `jobs_failed_rate_5m` | 失败率 | >20% 持续 5 分钟 |
| `jobs_dead_total` | 死信累计 | >0 即生成问题记录 |
| `worker_last_poll_age` | Worker 最近轮询 | >60 秒 |

Runbook：
- 队列积压：看任务类型分布，短时降低非关键任务（缩略图/索引），确认 Worker 存活。
- 死信堆积：按 `last_error` 归类，修复后按任务名重放。
- Worker 卡死：重启 Worker；启动时 `running` 重置 `queued`。
- 模型任务停在检查未完成：由用户在同一 Run 重试检查或取消；管理台只读观察。

## 11. 不变量与失败策略

| 不变量 | 检测 | 违反行为 |
|--------|------|----------|
| 业务写与 job 入队同事务 | 代码评审 + 集成测试 | 阻断发布 |
| 同一幂等键只有一个未终态任务 | 唯一索引 | 返回已有任务，不重复执行 |
| 任务处理器幂等 | 重复投递测试 | 修复处理器 |
| 终态任务有 `updated_at`、`last_error` 与结果摘要 | 状态机测试 | 修正实现 |
| 死信保留完整载荷与错误 | 运维查询 | 生成问题记录并由管理员接管 |
| 任务载荷不含敏感内容 | 代码评审 | 阻断发布 |
| 生产 AI 只用 jobs + runs + run_steps | 状态机测试 | 阻断发布 |

失败处理：可重试错误退避重试；不可重试错误立即终态并给出可读原因；外部供应商故障熔断 + 重试 + 降级；Worker 启动重置 `running` 为 `queued`，用幂等键避免重复副作用。

## 12. 备选与取舍

| 决策 | 候选 | 选择 | 理由 | 重访条件 |
|------|------|------|------|----------|
| 队列基础设施 | PostgreSQL jobs / Redis+BullMQ / 云队列 | **PostgreSQL jobs** | 事务内入队、零额外组件、SQL 可观测 | 吞吐/多实例消费/毫秒调度成为瓶颈 |
| Worker 拓扑 | 单 Worker / 多 Worker / 分池 | **单 Worker 单并发** | 2 人规模足够，部署最简 | 任务类型互相干扰或积压 |
| 一致性机制 | outbox / 直接入队 / CDC | **同事务直接入队** | 单库、单 Worker，无需补偿 | 多实例/跨系统投递 |
| 调度实现 | 独立 scheduler / Worker 定时器 / 外部 cron | **Worker 内置定时器** | 少一个进程；单 Worker 无重复触发 | 多 Worker 或调度复杂化 |
| 进度通道 | SSE / WebSocket / 轮询 | **SSE + 轮询降级** | 单向进度足够；实现简单 | 需要双向实时协同 |
| AI 生产状态 | `model_jobs` / `runs` / 两者并存 | **`runs` + `run_steps`** | 一套执行、一套 AI 生产、轻量步骤 | 出现独立模型任务视图需求 |

## 13. 边界与扩展点

> 以下为能力边界与扩展触发条件，不进入当前实现依据；重访条件见[架构决策](../decisions.md)。

1. `jobs` 物理实现：自研 PostgreSQL 表轮询 + `SELECT ... FOR UPDATE SKIP LOCKED`，不引入 pg-boss/Graphile；迁移归属 `packages/backend/jobs`。
2. Worker 单并发是否按任务类型分池（模型类/网络类）。
3. 任务 90 天归档后是否仍需支持历史重放。
4. 提醒补偿窗口（默认 2 小时）是否符合家庭作息。
5. 模型 Run 按目标、工作 Source、编译、渲染和检查等可恢复阶段保存检查点，步骤写入须在完成后进行；恢复复用有效产物，具体检查点字段见模型详细契约。
6. `job_events` 保留由 SSE 断线续传决定：随 `jobs` 级联删除（终态任务保留 30 天），不做独立的 24 小时清理。

## 14. 交叉引用

- 模块与进程模型：[overview](./overview.md)；表结构与索引：[persistence](./persistence.md)；端点契约（含 SSE）：[api](./api.md)
- AI Run/Profile/工具：[ai-harness](./ai-harness.md)；索引任务与 embedding：[search-and-ai](./search-and-ai.md)；模型处理步骤：[media-and-models](./media-and-models.md)
- 告警、备份与容量：[observability-and-ops](./observability-and-ops.md)；失败目录：[edge-cases-and-failures](./edge-cases-and-failures.md)；测试门禁：[testing-and-quality](./testing-and-quality.md)

## 附录：任务类型与资源预算速查

| 任务类型 | 触发 | 资源与隔离 | 失败与重试 |
|---|---|---|---|
| `clay.generate` / `clay.continue` | 用户提交生成/补充 | 模型调用预算 4 轮/≤1000 次/≤30 分钟；工作内容独立 | 技术失败进入修正；评价不可用标记检查未完成 |
| `clay.review` | 六阶段中的评价或重试检查 | 多模态调用；与创作上下文隔离 | 不可用保留检查未完成，不确认 |
| `clay.render` | 五视图渲染与派生图 | 渲染器独立容器；输入尺寸/时长受限 | 渲染失败不伪造图像，按失败处理 |
| 搜索索引 | 业务写入后事件 | 索引队列；可重放 | 指数退避；死信由 CLI 重放 |
| 媒体派生 | 上传完成 | 缩略图/转码队列；资源上限 | 失败标记媒体不可用，不覆盖原文件 |
| 备份/校验/演练 | systemd timer 或 `ops` | 宿主脚本；OSS 与过程目录 | 失败生成问题，不刷新成功时间 |

预算约束：模型调用与工具调用计入同一 Run 预算；任务重试不重新计费到其他 Run；超限终止并清理工作数据，只保留终止状态与脱敏摘要。任务状态与模型质量状态分离：任务完成不代表质量通过。
