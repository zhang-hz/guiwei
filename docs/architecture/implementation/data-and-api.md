# 数据与接口契约（Data & API Contracts）

本文回答归位 GUIWEI 服务端“数据如何组织、接口如何暴露、失败如何表达”：PostgreSQL 数据约束与状态机、枚举、家庭设置 schema、HTTP 端点、错误码、幂等/分页/上传/SSE，以及 16 个管理台视图的服务端契约。它位于实现级契约层，是服务端数据语义与 HTTP 契约的唯一详细来源；逐列 DDL 以迁移文件与[生成字典](../backend/schema.generated.md)为准。它向上承接[系统架构](../system-architecture.md)、[后端设计](../backend/index.md)与[领域模型](../backend/domain-model.md)，相邻文档：模块、事务与 Worker 见[后端实现](./backend.md)，前端消费与页面映射见[前端实现](./frontend.md)与[UI 契约矩阵](./ui-contract-matrix.md)，模型语义见[模型系统](../backend/model-system.md)与 [Clay 模型生成器详细设计](./clay-model-generator-design.md)；模型库端点、事务、发行链与 Profile 切换的完整语义以[模型库实现级详细设计](./model-library.md)为唯一详细来源，本文只保留端点组索引、全局约定与错误码注册。运维命令与发布流程见[运维与交付](../operations/README.md)。

> 权威层级：[需求分析](../requirements-analysis.md)与[后端开发需求](../backend/requirements.md) > 架构知识 > 本文件 > 概念说明。端点与错误码只在本文件展开一次；DDL 由 `packages/backend/migrations/` 与[生成字典](../backend/schema.generated.md)表达；其他文档引用而不复制。
>
> 机器契约高于文字示例：`packages/shared` 的 Zod schema 是唯一机器可读契约源，OpenAPI 由它生成。本文件定义语义、约束与边界；若共享 schema 与本文件不一致，以评审通过的 schema 为准并同步回本文件。模型格式与 IR 字段的权威见[模型格式](../backend/model-format.md)与[Clay 模型生成器详细设计](./clay-model-generator-design.md)。

---

## 1. 边界与不变式

### 1.1 本文件负责与不负责

| 本文件负责 | 本文件不负责（见） |
|---|---|
| 表分组与数据约束语义（逐列 DDL 见[生成字典](../backend/schema.generated.md)与迁移文件） | 表的业务语义与不变量清单（[领域模型](../backend/domain-model.md)） |
| 枚举、状态机与状态迁移合法性 | 事务步骤编排与锁顺序（[后端实现](./backend.md)） |
| 家庭设置与部署配置的 JSON 形状 | 配置项运行方式与部署（[运维与交付](../operations/README.md)） |
| 端点路径、权限、请求/响应 DTO 语义与端点级边界（模型库端点语义见[模型库详细设计](./model-library.md) §11） | 模块 service 签名与 UoW 编排（[后端实现](./backend.md)） |
| 错误码注册表、Problem+JSON、幂等/分页/上传/SSE 语义 | 前端文案、缓存与页面映射（[前端实现](./frontend.md)、[UI 契约矩阵](./ui-contract-matrix.md)） |
| 16 个管理台视图的服务端契约 | 管理台壳层、键盘与布局（[管理台实现](./admin-console.md)、[UI 布局体系](./ui-layout-system.md)） |

**依据**：需求分析、后端开发需求与共享 schema。[架构决策登记](../decisions.md)只用于追溯历史，不作为当前契约依据。

### 1.2 全契约不变量

1. **服务端是业务事实的唯一权威**：身份、家庭、权限、结构、摆放、库存、检索索引、文件、模型、AI 用量、任务与审计都由服务端持有；客户端只持有确定性副本与缓存。
2. **家庭作用域不可跨越**：业务读写必须携带 `family_id`；跨家庭资源统一返回不存在，不泄露存在性、计数或元数据。
3. **容量只展示，不裁决**：任何写入都不因容量被拒绝，也不产生容量错误；`capacity_points` 只用于展示与估算。
4. **一个物品只有一个有效位置**：直接位于格位或位于某个收纳盒内；没有有效放置祖先时派生为“待归位”，待归位不是可写状态列。
5. **库存只能通过原子处理器变更**：取用、补货、盘点写流水；不接受负库存；库存型物品的剩余量由批次汇总同步；并发使用行锁与版本。
6. **写操作可重放**：可变实体带 `version`，条件写使用 `If-Match`；创建类与库存类操作使用幂等键；冲突返回 409 与当前资源，不做自动合并。
7. **异步任务不占用 HTTP 生命周期**：长任务写 `jobs`，Worker 单并发执行；模型生产写 `runs`/`run_steps` 与工作内容；进度经 SSE，断线可续传。
8. **AI 只产建议**：AI 结果经 schema 校验后作为草稿、建议或质量证据返回；用户确认后才写业务数据；AI 不确认、不审核、不直接写物品绑定、不发布；AI 新建物品的模型绑定由物品域在创建成功后 best-effort 执行。
9. **模型只有一种运行格式**：受限 Clay TSX Source 编译为 Clay Scene IR v2；客户端、后台渲染、测量与视觉自检只消费 IR，客户端不编译、不执行 Source；不保存 GLB、外部网格、贴图或几何引擎内容。
10. **revision 只增不改，预览确认与当前指针同事务**：模型内容以不可变 revision 登记；家庭模型由成员预览确认，同一事务内批准 revision、设置当前发布指针并切换被生成物品的绑定；系统模型由管理员审核并发布；模型库只保留当前指针，没有目录条目、发布记录或快照。
11. **失败可解释且不静默降级**：外部能力（AI、商品目录、联网搜索）失败不阻塞录入、查看与关键词找物；错误使用 RFC 9457 + 稳定错误码，前端按错误码映射文案。运行时 AI 不得以 `degraded`/`fallback` 的 200 成功形状掩盖失败。
12. **问题中心当前没有独立存储面**：问题来源、指纹、状态与保留期是设计契约；当前运行面不新增独立问题表、API 或页面，管理台只提供只读状态、任务、存储页与固定低风险队列操作。

---

## 2. 术语与全局约定

| 项 | 约定 |
|---|---|
| 数据库 | PostgreSQL 17；最低前提 PG ≥15（唯一索引 `NULLS NOT DISTINCT` 语义）；扩展 `citext`、`pg_trgm`；`vector` 只在启用语义检索时安装；UUIDv7 由应用生成 |
| 主键 | `uuid PRIMARY KEY`；时间有序 UUIDv7；模型 revision 身份使用 `(model_id, content_digest)`；物品绑定指向精确 revision，模型硬删除前必须解除绑定 |
| 时间 | 全部 `timestamptz` 存 UTC；展示按家庭时区；家庭时区权威为 `families.settings.timezone`，`users.timezone` 只作为个人客户端默认展示，不参与提醒与日期派生；日期型（有效期、购买日）用 `date`；`created_at/updated_at` 默认 `now()` |
| 单位 | 尺寸 `numeric(6,1)` cm；容量 `numeric(5,1)` 件位；数量 `numeric(12,2)` 且业务约束为整数（库存/批次）；金额 `int` 分；件数展示由共享函数折算 |
| 命名 | 表/列 `snake_case`；外键 `*_id`；布尔 `is_*`；数组 `*s`；枚举 `text + CHECK`，应用层 Zod 枚举与之同步 |
| 租户 | 业务表 `family_id NOT NULL`；系统级表（`library_state`、`profiles`、`system_memory` 等）允许 `NULL`，在表注释中逐表标注 |
| 软删 | `deleted_at timestamptz NULL`；业务查询默认过滤；唯一约束使用 partial index `WHERE deleted_at IS NULL` |
| 版本 | 可变聚合 `version int NOT NULL DEFAULT 1`；更新必须命中 `id + version`；HTTP 用 `ETag: W/"<version>"` / `If-Match` |
| JSONB 边界 | 只存整体读写、不参与跨行查询与唯一约束的结构：`cabinets.structure`、`containers.compartments`、`model_revisions.assets`（资产清单）、`model_targets.spec`、`model_runs.error_summary`、`items.attributes`、物品实例展示参数、`families.settings`、通知/提醒的规则与载荷；需要过滤、排序或唯一性的一律列化 |
| 图片 | 原图与派生图都是 `files` 行；业务只存 `file_id`；列表只消费服务端生成的内容寻址 URL |
| 共享包 | `packages/shared` 是 schema 唯一机器可读源：`enums.ts`、`error-codes.ts`、`schemas/`（请求/响应与 DTO）、`pure/`（纯函数）；OpenAPI 3.1 由 schema 生成 |
| 工作内容 | 内容生产链 Run 内尚未登记为候选 revision 的 Source、IR v2、测量、五视图与评价证据；由内容生产链拥有，不进入模型库表 |
| 预览确认 | 家庭成员对候选 revision 的审核通过动作：同一事务内批准 revision、设置当前发布指针并绑定被生成物品；系统模型由管理员审核与发布 |
| 当前发布 revision | `Model.current_revision_digest` 指针；为空即草稿；没有目录条目、发布记录或快照 |

**共享包模块清单**（每个文件导出 Zod schema 与 TS 类型，命名与端点矩阵一一对应）：

```text
packages/shared/src/
  enums.ts                  # 全部枚举常量与 Zod enum（§3 唯一来源）
  error-codes.ts            # 错误码、警告码、AI 失败分类与 Problem schema（§8）
  schemas/common.ts         # Id/Cursor/Version/Problem/Page/Empty 等基础 schema
  schemas/auth.ts family.ts spaces.ts containers.ts items.ts inventory.ts
  schemas/catalog.ts search.ts ai.ts media.ts models.ts clay.ts clay-ir.ts notify.ts jobs.ts home.ts admin.ts
  pure/cabinet/             # generateCells/parseCellKey/validateStructure/diffStructure
  pure/placement/           # layoutContainerStack/resolveStackPlacement/容量估算
  pure/inventory/           # stockState/FEFO/单位换算/低库存派生
  pure/catalog/             # validateBarcode/归一化/商品字段映射
```

---

## 3. 数据与状态结构

### 3.1 枚举一览

| 枚举 | 取值 | 用于 |
|---|---|---|
| `UserStatus` | `active` `suspended` `deleted` | `users.status` |
| `FamilyStatus` | `active` `pending_deletion` `deleted` | `families.status` |
| `Role` | `owner` `admin` `editor` `viewer`；`child` 仅历史数据兼容，API 不接受，权限等同 viewer | `family_members.role` |
| `InviteRole` | `editor` `viewer` | `invitations.role`、创建邀请 |
| `ChallengePurpose` | `register` `login` `recovery` | `auth_challenges.purpose` |
| `ApiRole` | `owner` `admin` `editor` `viewer` | DTO 与权限矩阵；API 不接受 `child` |
| `ItemStatus` | `stored` `lent` `lost` `discarded` `donated` `wishlist` | `items.status` |
| `ItemMoveReason` | `move` `structure_migration` `container_delete` `split` `inbox_restore` `bulk_import` | `item_moves.reason` |
| `CellKind` | `shelf` `drawer` `hanging` | `cells.kind`、结构行 kind |
| `ContainerKind` | `box` `basket` `divider` `stack` | `containers.kind` |
| `CabinetTemplate` | `wardrobe` `drawer_unit` `wall_cabinet` `bookshelf` `shoe_rack` `custom` | `cabinets.template` |
| `StockAction` | `in` `out` `adjust` | `stock_logs.action` |
| `FileKind` | `item_photo` `item_photo_display` `item_photo_thumb` `cabinet_photo` `room_cover` `avatar` `reference_source` `model_asset` `import_csv` `export_archive` | `files.kind`；`reference_source` 只用于模型生成参考照片；`model_asset` 承载 revision 预览、证据、IR 与发行资产 |
| `UploadMode` | `api_stream` `api_resumable` `presigned` | `upload_sessions.mode`；当前实现 `api_stream`，其余为扩展点 |
| `UploadStatus` | `open` `completed` `aborted` `expired` | `upload_sessions.status` |
| `ModelScope` | `system` `family` | `models.scope`；系统与家庭是完全归一化模型的属性差异 |
| `ModelReviewStatus` | `pending` `approved` `rejected` | `model_revisions.review_status`；审核当前状态，不是发布状态 |
| `ModelTargetStatus` | `queued` `running` `review_pending` `done` `failed` `cancelled` | `model_targets.status` |
| `ModelBatchStatus` | `open` `running` `done` `failed` `cancelled` | `model_batches.status` |
| `ModelRunStatus` | `queued` `running` `succeeded` `failed` `cancelled` | `model_runs.status`；模型库工作台可见状态 |
| `ModelAssetRole` | `preview_hero` `preview_front` `preview_right` `preview_back` `preview_left` `cover` `evidence` `ir` | revision 资产清单角色 |
| `CatalogProductScope` | `system` `family` `third_party_cache` | `catalog_products.scope` |
| `CatalogProductStatus` | `active` `deprecated` `merged` | `catalog_products.status` |
| `JobStatus` | `queued` `running` `done` `dead` `canceled` | `jobs.status`；`queued` 是唯一排队状态 |
| `JobType` | `media.thumbnail` `media.gc` `clay.generate` `clay.render` `clay.review` `clay.continue` `search.index.item` `search.reindex.family` `ai.storage_advice` `ai.memory.aggregate` `export.family` `notify.reminder.scan` `ops.cleanup` | `jobs.type`，与 DDL CHECK 同源 |
| `RunKind` / `RunStatus` | kind：`runtime` `production`；status：`queued` `running` `waiting_human` `done` `failed` `canceled` | `runs.kind/status` |
| `RunStepType` | `model` `tool` `human` `stage` | `run_steps.type` |
| `RunWaitReason` | `family_preview` `human_approval` `sampling_review` `model_action` | 内容生产链执行内部的等待原因；不进入模型库目录或发布状态 |
| `AiCapability` | `add_item` `complete_item` `storage_advice` `find.parse` `find.answer` `web.search` `model.author` `clay.review` `system.memory` | `ai_usage.kind`、`ai_quotas.kind`、`ai_cache.capability` |
| `AiCallStatus` | `ok` `error` `rate_limited` `disabled` `blocked` | `ai_usage.status` |
| `AiMode` | `draft` | AI 成功响应模式；共享 schema 中的历史兼容值不产生运行时语义 |
| `SearchMode` | `hybrid` `keyword` `fuzzy` `empty` | 检索结果模式；AI 找物成功时仍可为 `hybrid`/`empty`，不得是关键词降级 |
| `CatalogLookupStatus` | `hit` `miss` `unavailable` | 商品目录解析状态 |
| `ModelResolveStatus` | `exact` `unavailable` | 物品精确模型内容读取结果；不可用时显式报错，不静默替换 |
| `ModelSuggestionReason` | `tool_not_used` `no_candidate` `low_confidence` `invalid_model` | `POST /ai/model-suggestion` 空建议的稳定原因；不是错误码 |
| `NotificationKind` | `low_stock` `expiring` `expired` `inbox` `system`；`borrow_due` `seasonal` 为扩展值，当前不产生 | `notifications.kind` |
| `NotificationState` | `unread` `read` `dismissed` `handled` | `notifications.state`；`dismissed` 触发免打扰窗口 |
| `ReminderType` | `low_stock` `expiring` `expired` `inbox`；`borrow_due` `seasonal` 为扩展值，当前不产生 | `reminders.type` |
| `ExportFormat` / `ExportStatus` | format：`json_zip` `csv`；status：`queued` `processing` `ready` `failed` `expired` | `export_jobs.format/status` |
| `AuditResult` | `success` `failure` | `audit_logs.result` |
| `SceneDetail` | `summary` `full` | `GET /cabinets/:id/scene?detail=` |
| `StackPreset` | `side_by_side` `one_over_two` `two_over_one` `one_over_four` `two_by_two` | 叠放预设（`buildStackPreset`） |

- 枚举以共享 `enums.ts` 为唯一机器可读源；DDL 的 CHECK 与 API Zod 必须同源生成，不允许文档、DDL、代码三套取值。
- `POST /ai/model-suggestion` 不新增 `AiCapability`：模型建议的 AI 用量记入 `add_item`，配额与限流按该能力结算；`ModelSuggestionReason` 只表达空建议原因，不进入错误码注册表。
- 兼容值（`child`、`AiMode` 的历史取值等）只用于读取历史数据或解析旧客户端请求，不产生新的业务语义。

### 3.2 状态机

**jobs**（执行队列；单 Worker 单并发）

```text
queued ──claim──▶ running ──done──▶ done
  ▲                 ├─retryable──▶ queued（退避，attempts+1）
  │ 启动恢复        ├─attempts≥max──▶ dead
  └─────────────────┴─cancel──▶ canceled（queued 立即；running 仅在检查点）
```

- 启动恢复只把 `running` 重置为 `queued`；不存在 `pending`。
- 取消请求写 `jobs.cancel_requested_at`；`queued` 立即 `canceled`，`running` 由 Worker 在检查点消费后置 `canceled`；终态不可逆。
- `dead` 保留 `payload` 与 `last_error`，只能通过离线数据管理 CLI 重放（重放生成新 job 或重置为 `queued` 并清零 attempts，规则见[后端实现](./backend.md) §7）。

**runs**（AI 执行单元）

```text
queued ─┬─▶ running ─┬─▶ done
        │            ├─▶ failed
        │            ├─▶ canceled
        │            └─▶ waiting_human ──approve/reject/cancel──▶ running | done | failed | canceled
        └─▶ canceled（仅生产 Run：排队期取消直接终态，不写 run_steps）
```

- `queued → canceled` 仅生产 Run：所属 `job` 在排队期被取消时，Run 与 job 同事务置 `canceled`，不写 `run_steps`；`kind=runtime` 的 Run 没有排队态。
- `kind=runtime` 的 Run 只有 `running → done | failed | canceled`，不写 `run_steps`，不进入 `waiting_human`。
- `waiting_human` 仅生产 Run。家庭预览确认使用 `POST /models/:modelId/preview-confirm`；继续修订使用 `POST /models/runs/:runId/continue`；检查重试使用 `POST /models/runs/:runId/check`；取消使用 `POST /models/runs/:runId/cancel`。普通非模型任务仍使用 `POST /jobs/:id/cancel`。
- 模型 revision 的审核与家庭预览确认使用模型库端点（`POST /models/:modelId/revisions/:contentDigest/review` 与 `POST /models/:modelId/preview-confirm`）；系统模型由管理员在模型库工作台审核并发布，不存在离线审批入口。Run 完成不等于质量通过，质量结论、审核当前状态与发布指针分别表达。

**模型库聚合（模型、revision、target/batch/run、审核）**

```text
Model: 草稿（current_revision_digest = NULL）──发布/家庭预览确认──▶ 已发布（当前指针非空）
       已发布 ──发布另一 revision──▶ 已发布（指针移动）
       任一状态 ──硬删除（零引用）──▶ 行消失

Revision.review_status: pending ──审核/预览确认──▶ approved / rejected
                         approved / rejected 可被重审覆盖，不保留变更记录

Target: queued → running → review_pending → done / failed / cancelled
Batch:  open → running → done / failed / cancelled
Run:    queued → running → succeeded / failed / cancelled
```

- 模型没有状态枚举：草稿/已发布由当前指针派生；没有归档、废弃、取消发布、下架或恢复。
- revision 内容不可变；审核状态是 revision 行上的当前元数据，同一决定重复提交是 no-op，并发决定后到者 409。
- 工作台记录是操作数据，不进入目录与发行物；终态 target/run/batch 可按保留期清理，清理不改变 revision、当前指针与绑定。
- 家庭模型的预览确认在同一事务内完成审核通过、设置当前指针与物品绑定；系统模型由管理员审核并发布。发布是移动当前指针，没有目录条目、发布记录或快照。
- 完整状态机、写序列与失败语义见[模型库实现级详细设计](./model-library.md) §4。

**upload_sessions**：`open → completed | aborted | expired`（`complete` 在事务内校验哈希后置 `completed`；过期由清理任务置 `expired`）。

**export_jobs**：`queued → processing → ready → expired`；失败 `failed`。

**notifications**：`unread → read | dismissed → handled`（`read/dismissed` 可由用户操作；`handled` 由派生规则或用户确认）。

- `dismissed` 表示用户忽略：进入默认 7 天免打扰窗口，窗口内同一实体不重复提醒，不新增通知状态。窗口内派生条件变化（库存变化、批次更新、新增待归位等）或窗口到期时，由服务端提醒扫描用新的窗口索引重新生成通知，状态回到 `unread`。

**sessions / invitations / items**：会话 `active → revoked | expired`；邀请 `active → accepted | expired | revoked | exhausted`；物品 `stored → lent → stored`、`stored → lost → stored`、`stored → discarded | donated`、`wishlist → stored`（位置与状态正交，借出/丢失不改位置）。

---
## 4. 表结构与 DDL 来源

> 逐列 DDL 不在本文重复，避免同一事实维护两份。按用途取来源：
>
> - **建表与变更语句**：`packages/backend/migrations/NNNN_<slug>.sql`，编号即执行顺序；已应用记录的唯一来源是 `schema_migrations`，历史由 git 提供。迁移规则与检查单见[迁移检查单](../backend/migration-checklist.md)。
> - **运行库结构快照**：由 `node scripts/db/schema-export.mjs` 从 `pg_catalog` 只读生成到[生成字典](../backend/schema.generated.md)，含表、列（类型/可空/默认值/注释）、主键/唯一/外键/CHECK 约束（含 `NOT VALID` 状态）与索引；`--check` 与提交快照逐字节比较，`ops test --profile db` 在空库迁移与幂等复跑后执行该检查。
> - **完整 DDL 文本**：需要时用 `pg_dump --schema-only` 对目标库只读现查，不复制进文档。
>
> 表分组与模块所有权摘要见[持久化](../backend/persistence.md) §3；约束语义与迁移原则见[数据库架构原则](../backend/database-principles.md)、[数据库不变量](../backend/database-invariants.md)。
>
> 约定：主键 `id uuid`；业务表 `family_id NOT NULL`（系统表允许 `NULL`）；时间列为 `timestamptz`（UTC）；软删为 `deleted_at timestamptz NULL`；索引命名 `ix_<table>_<columns>`、`uq_<table>_<columns>`、`ck_<table>_<rule>`。

### 4.1 身份、家庭与偏好（`auth` / `families` 模块拥有）

表：`users`、`auth_challenges`、`auth_pair_requests`、`auth_login_attempts`、`passkeys`、`password_credentials`、`recovery_codes`、`account_recovery_grants`、`sessions`、`families`、`family_members`、`invitations`、`user_preferences`。

建表与变更：`0002_auth_family.sql`、`0020_auth_throttle.sql`、`0024_auth_pair_and_webauthn.sql`、`0025_account_identity.sql`。表结构与约束以[生成字典](../backend/schema.generated.md)对应表为准。

### 4.2 空间与摆放（`spaces` 模块拥有）

表：`rooms`、`cabinets`、`cabinet_structure_revisions`、`cells`、`containers`。

建表与变更：`0003_spaces.sql`（历史 `cell_key` 回填由 `0012_data_backfill.sql` 处理）。位置引用使用 `(id, family_id)` 复合外键，删除前必须在同一事务内解除引用。

### 4.3 物品、库存、分类与导入（`items` / `inventory` 模块拥有）

表：`items`、`item_photos`、`item_moves`、`item_events`、`item_favorites`、`categories`、`tags`、`item_tags`、`borrow_records`、`item_inventory`、`item_lots`、`stock_logs`、`item_import_batches`、`item_import_batch_items`。

建表与变更：`0004_items_inventory.sql`、`0013_items_quantity_allow_zero.sql`、`0014_items_manufacturer_model.sql`、`0027_categories_tags_borrow_import.sql`、`0041_item_color_hex.sql`。库存不变量与流水语义见[持久化](../backend/persistence.md) §4 与[库存与商品](../backend/inventory-and-catalog.md)。

`items.color` 的持久化契约是大写 `#RRGGBB`。颜色名称、别名与分组以共享 `pure/named-color.ts` 为唯一来源：创建、PATCH、CSV 导入（经同一创建事务）与集合拆分继承都按物品命名色表视图 `ITEM_COLOR_TABLE` 把已知中文 label、单字中文与英文别名归一为规范 hex；`米色` 归一到常驻 `#D9C6A6`，旧数据 `#D8C7A4` 保留原值并同样显示为米色；未知非空文本原样保留，不清空、不拒绝。`0041_item_color_hex.sql` 是纯数据迁移：只把历史色名与 hex 大小写归一到规范值（历史米色映射为兼容标签 `#D8C7A4`），不修改 `version`、`updated_at` 或其它列/表，未知颜色保持不变；重复执行结果一致。`ITEM_COLOR_TABLE` 是命名色板的物品视图（curated 8 设计色、常驻 8 色、共用常用 6 色与旧数据米色标签），收纳盒柔和色等非物品命名颜色不进入该视图。

物品与收纳盒共用同一命名色板定义：常驻 8 色为白色 `#F5F0E6`、米色 `#D9C6A6`、灰色 `#9A958C`、黑色 `#2B2B2B`、棕色 `#7A5233`、红色 `#B24C43`、蓝色 `#4F7090`、绿色 `#5E7A5A`；两端共用的常用色为橙色 `#C7712F`、黄色 `#C9A227`、紫色 `#7E6A96`、粉色 `#C98F96`、金色 `#B08A3E`、银色 `#B9BEC2`；物品设计色为鼠尾草 `#7D8F72`、陶土 `#C9805C`、赭黄 `#D2A24C`、雾蓝 `#6F8199`、紫藤 `#9786A8`、豆沙 `#C08479`、暖白 `#EFE8DA`、炭灰 `#5C6068`；收纳盒柔和色为浅咖 `#C9B6A0`、灰绿 `#B9C3B4`、豆沙 `#C08479`、灰蓝 `#8FA2B8`、卡其 `#C2B49A`；`#D8C7A4` 只作为旧数据米色标签保留。常驻 8 色与共用常用色两端相同，物品设计色与收纳盒柔和色分别属于对应实体的更多分组。颜色选择器常驻 8 色始终可见，更多颜色按「常用色 / 物品设计色 / 收纳盒柔和色」分组展开，默认不全部平铺；不提供任意 HEX/自定义取色。旧自定义值不改写、不清空，在选择器当前槽显示「自定义颜色」且不回显 hex；物品详情等既有标签读取按各自色表视图把已知色值与色名映射为中文 label，对未知自定义文本保持原值回退（收纳盒标签对未知颜色隐藏）。3D 预览只把合法 hex 作为实例主色覆盖（见[Clay 生成器](clay-model-generator-design.md) §5.4）。

### 4.4 检索索引（`search` 模块拥有）

表：`item_search_index`（全文/trigram 索引；语义检索的 `embedding` 列与 HNSW 索引由条件迁移 `0011_search_embedding.sql` 在 `EMBEDDING_ENABLED=1` 时添加，关闭时不存在）。

建表与变更：`0005_search.sql`（条件迁移见上）。索引管线见[检索与 AI](../backend/search-and-ai.md)。

### 4.5 商品目录（`catalog` 模块拥有）

表：`catalog_products`、`product_barcodes`、`catalog_lookup_cache`。

建表与变更：`0006_catalog.sql`、`0026_backend_contracts.sql`、`0040_catalog_showapi_cache.sql`。

- `catalog_products` 以 `scope` 区分系统、家庭与第三方缓存；第三方缓存行固定 `scope='third_party_cache'`、`source_ref='showapi:<barcode>'`。`0040` 增加 `source_image_url text NULL`、`source_image_fetched_at timestamptz NULL`、`manufacturer text NULL`、`description text NULL`，并建立 `uq_catalog_products_third_party_source_ref` 部分唯一索引（`WHERE scope='third_party_cache' AND source_ref IS NOT NULL`）。源图 URL 与抓取时间只服务服务端图片准备与新鲜度判断，不进入客户端 DTO。
- 第三方正缓存永久有效、无版本历史：同一 `source_ref` 始终一行，刷新时整条覆盖商品字段与 `source_image_url`/`source_image_fetched_at`，并推进 `version` 供条件写；不设过期时间，不保留历史版本，也不安排后台补录。
- `catalog_lookup_cache` 只保存未收录负缓存，`expires_at` 固定 7 天；正缓存不写该表，也不存在正缓存的过期或清理语义。
- 商品目录只承载商品资料、条码映射与第三方缓存，不承载模型目录或发布状态；模型目录是[模型库](./model-library.md)的当前态查询投影，没有独立表。
- 迁移改变表结构后，[生成字典](../backend/schema.generated.md)、OpenAPI、共享 DTO 与 `docs/reference` 由生成脚本重新产出，不手改这些生成物。

### 4.6 媒体、模型库、渲染客户端与上传（`media` / `models` / `ai` 模块拥有）

- 媒体域：`files`、`file_refs`、`upload_sessions`、`upload_parts`、`media_file_migrations`、`admin_import_uploads`。
- 模型库：`models`、`model_revisions`、`model_targets`、`model_batches`、`model_runs`、`library_state`。
- 内容生产链与渲染：`clay_render_clients`、`clay_render_tasks`、`model_sessions`、`tool_artifacts`。
- 内容生产链执行内部记录（工作内容、检查点与阶段）由内容链所有，不在模型库表内复制。

模型库表的键、约束与索引以[模型库实现级详细设计](./model-library.md) §3 为契约；媒体表建表与变更见 `0007_models_media.sql`、`0018_clay_render_client_leases.sql`、`0023_client_render_dispatch.sql`、`0026_backend_contracts.sql`、`0049_media_webp_migration.sql`。`upload_sessions.final_sha256` 记录服务端规范化后的最终内容摘要；`media_file_migrations` 记录历史展示原图旧→新映射与永久保留依据。`file_refs` 是多态引用，引用保护与 GC 见[媒体与模型](../backend/media-and-models.md)。

### 4.7 任务、Run、AI 与系统表（`jobs` / `ai` / `audit` 基础设施拥有）

表：`jobs`、`runs`、`run_steps`、`job_events`、`profiles`、`profile_tool_switches`、`system_memory`、`ai_usage`、`ai_quotas`、`ai_cache`、`idempotency_keys`、`reminders`、`notifications`、`push_subscriptions`、`export_jobs`、`audit_logs`。

建表与变更：`0008_jobs_ai_system.sql`、`0010_jobs_cancel_requested.sql`、`0026_backend_contracts.sql`。执行状态只在 `jobs`/`runs` 表达；审计与业务变更同事务写入。

### 4.8 数据约束与迁移顺序

1. **复合唯一键与外键策略**：`cells`、`containers` 增加 `UNIQUE (id, family_id)`，供位置类复合外键引用；`containers.cell_id` 与 `items` 的 `cabinet_id`/`cell_id`/`container_id` 复合外键一律 `ON DELETE RESTRICT`。删除柜体、格位或容器前，service 必须在同一事务内先把物品/容器的位置列置空并写 `item_moves` 与审计，不允许用 `SET NULL` 把 `family_id` 置空；物理清理只在无引用时执行。
2. **初始迁移拆外键**：结构以迁移文件为目标 schema；初始迁移先建表、CHECK 与索引，再统一添加全部外键，避免建表顺序的前向引用。迁移执行顺序即迁移目录排序，结构变更检查见[迁移检查单](../backend/migration-checklist.md)。
3. **embedding 条件迁移**：`item_search_index.embedding`/`embedding_model` 不进入默认迁移；启用语义检索时由条件迁移添加列与 HNSW 索引，关闭时列与索引不存在，能力关闭时不启用该列与索引。
4. **模型引用必须指向可用内容**：物品绑定的 `model_revision_digest` 与 revision 资产清单必须指向存在的 revision；revision 身份是 `(model_id, content_digest)`，是绑定、渲染与发布所需的内容身份。模型库发布前校验 revision 的审核状态、RuntimeProfile 与资产完整性；模型硬删除前由引用守卫确保无绑定与活跃工作台记录。
5. **容量只展示**：`capacity_points` 是配置/估算值，任何表都没有“容量占用”列；`usedPoints` 只出现在 DTO。
6. **批次统一**：`item_lots` 对所有物品开放；库存型物品 `item_inventory.remaining = Σ item_lots.quantity`（无批次行时允许直接记账，见 §7.7）。`PATCH lot quantity=0` 的语义是删除该批次并写 `adjust` 流水。
7. **状态唯一来源**：任务执行状态只在 `jobs`/`runs`；模型发布指针只在 `models.current_revision_digest`；审核状态只在 `model_revisions.review_status`；内容生产链内部的工作内容与阶段状态不表达发布，也不进入目录。
8. **软删与唯一约束**：所有业务唯一索引带 `WHERE deleted_at IS NULL`；唯一键含可空列的必须写 `NULLS NOT DISTINCT`（`idempotency_keys`、`notifications`、`ai_cache`、`item_lots`、`categories`）。模型库不使用软删：删除即行消失，唯一约束直接生效。
9. **只追加表**：`stock_logs`、`item_moves`、`item_events`、`audit_logs`、`run_steps`、`job_events` 在应用层禁止 UPDATE/DELETE（保留策略允许整批删除）。模型库没有只追加业务表：审核状态与当前指针是当前值，工作台终态记录按保留期清理。
10. **cellKey 全局唯一**：`cell_key` 含柜体短 id（`cab-<cabShort>-s<sectionId>:r<rowId>:c<slot>`），`UNIQUE (cell_key) WHERE deleted_at IS NULL` 全局唯一；URL 与批量载荷只传单个 `cellKey`，service 从 key 前缀解析柜体并校验家庭作用域。
11. **单一事实源**：家庭时区权威在 `families.settings.timezone`，`families` 顶层 `timezone` 如存在只作为写入快捷方式，禁止双写；`cabinets.generator_version` 是结构 JSON `generatorVersion` 的镜像列，由 service 写入并做一致性校验；`items.last_moved_at` 随位置变更更新。
12. **分类/标签实体化与导入批次**：分类/标签以实体目录为唯一读取来源（系统分类只读、家庭分类/标签可维护），物品写入的 `categoryId`/`tagIds` 必须属于系统或当前家庭，否则 422 且不静默丢弃；历史 `attributes.categoryLabel/tagLabels` 文字在扩张迁移中幂等回填为实体层级与关联。同一物品最多一条未归还借出记录由部分唯一索引保证；CSV 导入以 `item_import_batches` 记录批次与逐行物品版本，`(family_id, content_hash)` 唯一保证同内容只导入一次。
13. **文件去重范围**：`files.storage_key` 与 `uq_files_sha_committed` 当前为全局唯一（单家庭部署）。同家庭秒传命中复用 `files` 行；跨家庭相同 `sha256` 上传返回 409 `CONFLICT` 且不泄露 `fileId`。历史展示原图 WebP 迁移遇到跨家庭同摘要时，换用不同 WebP effort 生成等价独立文件，绝不复用其他家庭文件行。启用多家庭前必须迁移为 family-scoped 唯一索引（`(family_id, sha256)` 与相应 `storage_key` 策略），该迁移不属于当前模型。
14. **第三方商品缓存是永久单行**：`catalog_products(scope='third_party_cache')` 以 `source_ref='showapi:<barcode>'` 标识外部来源，部分唯一索引保证同一来源每商品一行；正缓存不设过期时间、无版本历史，刷新整条覆盖字段与源图信息。`catalog_lookup_cache` 只保存未收录负缓存（7 天）；外部失败不写负缓存，避免失败被当成“未收录”。

### 4.9 标签域（`labels` 模块拥有）

表：`code_namespaces`、`codes`、`code_bindings`、`label_templates`、`label_prints`；建表与回填：`0028_codes_labels.sql`；模板升级 60×40：`0047_label_60x40.sql`；打印历史清空：`0048_label_print_history_reset.sql`；新增 40×30 系统模板：`0050_label_40x30.sql`。

- `code_namespaces`：每家庭一行 4 位前缀 + item/container 序列计数器（1–999999，1000000 为耗尽哨兵；只增不复用、不轮换）。
- `codes`：码实例，码串=`gw_label_format(namespace,type,serial)` 由 CHECK 与共享纯函数同语义；状态 `active→retired` 终态；码行永不删除。
- `code_bindings`：绑定历史只关闭不删除（`transferred|retired|entity_purged`），两个部分唯一索引保证每码/每实体至多一个开放绑定；实体硬删由 `AFTER DELETE` 触发器退役码并关闭绑定，软删不触发。
- `label_templates`：系统模板 `family_id IS NULL` 只读，共 4 套内置名（`item-standard-40x30`/`container-standard-40x30` 为 40×30 默认解析目标，`item-standard-60x40`/`container-standard-60x40` 保留）；家庭模板原地编辑、每家庭每 kind 至多一个默认；打印记录 `label_prints.template_id` 删除时 SET NULL、快照保留。模板画布仅支持 40×30（320×240 dots，默认）与 60×40（480×320 dots）；尺寸与介质预设必须成对（`media-40x30-gap`/`media-60x40-gap`）；其它尺寸与自定义尺寸不是当前契约。
- 系统模板四套均为标准版式，字段口径一致：名称 8pt/最多 4 行、位置 6.5pt/最多 2 行；收纳盒 `meta.enabled=true`，只显示 `containerColorLabel` 从收纳盒命名色表识别出的中文色名（颜色缺失/未知隐藏且不提示，不显示件数），物品 `meta.enabled=false`（家庭名可选、默认关闭）。默认解析：家庭该 kind 默认优先（已有 60×40 家庭默认继续保持），无家庭默认时取 40×30 系统模板；系统模板列表按更新时间排序，但默认选择按固定内置名/尺寸解析，不依赖排序。复制模板保留源尺寸；新建与无默认的场景默认使用 40×30。
- 收纳盒颜色契约：共享 `pure/named-color.ts` 是命名颜色与分组的唯一来源，`CONTAINER_COLOR_TABLE` 是收纳盒视图（常驻 8 色 + 共用常用 6 色 + 收纳盒柔和色 浅咖/灰绿/豆沙/灰蓝/卡其 + 旧数据米色标签 `#D8C7A4`）；收纳盒历史六色继续可选（米色为常驻 `#D9C6A6`）。`containerColorLabel` 只识别收纳盒视图中的命名颜色（含别名）与旧数据标签，物品设计色等非收纳盒颜色返回 `null`，未知/空也返回 `null`，绝不回显 hex；颜色选择器不提供任意 HEX/自定义取色，旧自定义值在选择器当前槽显示「自定义颜色」。
- 渲染几何：`url-v1` 二维码为 v5-Q、37×37 模块、每边 2 模块静区、载荷上限 60 字节（生产 URL 49 字节），独立边距 12 dots、盒左上角 `(12,12)`；两尺寸共用 profile，仅按画布适配模块点径：40×30 为 3 dots/模块、静区 6 dots、盒 123 dots，60×40 为 5 dots/模块、静区 10 dots、盒 205 dots；文本安全边保持 16 dots。60×40 standard 的文本槽位位于 QR 右侧文本列（`x=225`、宽 239），全部槽位按名称→位置→meta→分隔线→footer 在列内紧凑堆叠（名称顶部 22，间隔 4 dots，按实际行数计高）。40×30 standard 的右列为 `x=143`、宽 161，名称/meta 在右列，位置/分隔线/footer 在 QR 下方通栏（`x=16`、宽 288，起点取 `max(QR 盒下沿+6, 右列底+4)`，名称顶部 18）。shortCode 通栏居中、字号 5.5pt、槽高 19 dots、`y=H−35`，文本区下界 `H−36`，不与文本重叠。极简版式两尺寸均为 QR 左 + 右侧文本列，只显示名称：名称在 QR 可见符号顶..`H−37` 的右列内按实际 1–4 行垂直居中；短码同上。空余高度不均分为行距。
- 标签位置短路径（实体行 `locationShort` 与扫码结果 `location.path`）由服务端生成「房间 · 柜体 · 可读位置」：物品在盒内取盒名，物品/容器在格位取共享 `formatCellLabel` 按真实 `cabinet.structure` 的分区数、行格数与行类型生成的可读格位；无有效放置时 `locationShort` 为 `null`、扫码路径显示「待归位」；不输出 raw `cellKey`。标签读取端一次 JOIN 取格位元数据与柜体结构，不产生 N+1。
- 标签位置槽位：字段快照只对 location 把位置分隔符 U+00B7 两侧空格收紧为紧凑形态（`书房 · 收纳柜 · 左区 · 第 3 层 · 右` → `书房·收纳柜·左区·第 3 层·右`），`truncateToLines` 与 `displayWidths` 按收紧后的文本计算，仍可自然换行至最多 2 行；`locationShort` 与扫码路径保持 ` · ` 原样。`sameFieldContent` 按紧凑形态后的快照文本逐字比较，不兼容旧式带空格写法。
- 位置打印模式（`LabelLocationPrint`：`auto`/`off`/`full`/`relative`，请求缺省 `auto`）只影响预览、渲染、批量预检/生成与打印记录内容，不写入模板 `spec` 或实体位置，不新增表/列/迁移。`auto` 按放置解析：物品在任一收纳盒（顶层盒或子盒）为 `relative`，不在盒内（直接格位或待归位）为 `off`；收纳盒恒为 `relative`。完整位置为「房间 · 柜体 · 可读格位 · 容器链（由外到内）」，只包含祖先收纳盒；相对位置有容器祖先时从最外层收纳盒开始，子盒只作路径片段、不能作根，无容器祖先时与完整位置相同；任何模式在无有效放置时位置为空。位置文本不包含实体自身名称，格位文案与实体行共用 `formatCellLabel`。
- 位置打印的空值语义由字段快照入口统一：选择 `off` 或 `auto` 解析为 `off` 时 location 置空且不产生 `LABEL_TEXT_HIDDEN`，也不进入缺字预检；显式 `full`/`relative` 在无有效放置时沿用「位置为空，已隐藏该行」警告。位置槽位仍按模板 `spec.fields.location` 启用与排版，不删除字段、不重排字段顺序；不打印时位置文案留空。标签模板编辑器的示例预览不绑定真实实体，忽略 `locationPrint`，保持既有示例字段。
- 标签实体投影（`LabelEntityRow`）在格位/盒名之外携带 `containerChain`：物品为直接容器 + 父盒，收纳盒为父盒（一层嵌套，由外到内，不含实体自身）。该链只供位置打印路径派生；实体行 `locationShort`、码列表与扫码路径的生成口径不变。
- 标签共享字体：CJK 静态子集覆盖 GB2312 全量 7445 字、可打印 ASCII 95 字与位置分隔符 U+00B7（`gb2312.txt` 保持纯 GB2312）；mono 归档专用于短码度量与绘制。字形预检只按 CJK 子集 cmap 判定，短码 ASCII 亦由该子集覆盖，不回退 mono 或系统字体；缺字以 `LABEL_FONT_MISSING_GLYPH` 阻断预览与渲染。
- `label_prints`：动作记录只追加（exported/shared/stuck），逐码冻结模板/字段快照、变体、renderKey、尺寸与 rendererVersion；实际打印的位置文本已冻结在 `fields_snapshot` 中，记录不保存位置打印模式。`code_id` 复合外键 RESTRICT 保护记录；应用层无 UPDATE/DELETE 代码路径。迁移 `0048` 一次性清空升级前的全部打印记录；`0050` 不再次清空或改写记录。打印记录功能、表、API 与页面全部保留，当前记录视图读写 40×30 与 60×40 两种 `LabelTemplateSpec` 格式（既有 60×40 记录与快照继续可读），不解析其它旧尺寸/旧介质/旧版快照。
- 实体展示状态由服务端派生（互斥 `retired > stuck > exported > unprinted > noCode`）并叠加 `contentUpdated`；`contentUpdated` 按全部可选位置模式重算当前字段快照，任一模式与最近导出/分享记录一致即视为未更新，不以默认模式作唯一比较口径（记录中不属于任一当前模式的位置文本按内容变化处理）。码与模板数据永久保留，产品不提供家庭硬删（唯一硬删路径是两个 e2e 清理脚本，按码域→业务→家庭→用户固定顺序）；打印记录功能保留，升级由 0048 清空旧记录，之后的新记录不提供业务删除入口。
- **补码执行面**：`scripts/db/repair/backfill_label_codes.sql`（纯 SQL，参数经 GUC `guiwei.backfill_apply`/`guiwei.backfill_source`/`guiwei.backfill_batch_limit` 注入）只为**没有任何绑定历史**的实体补码（切换窗口旧镜像创建；与 07c 同口径）；有绑定历史但当前无开放绑定的 retired/转移源实体是合法状态，不自动补码、只在输出 `skipped_needs_code` 计数。序列从命名空间计数器续号（`max(serial)+1` 兜底），不再按无码行从 1 重排，因此老码家庭窗口补码不会撞唯一约束；单批上限默认 5000（`--batch-limit` 可调），`ops labels-backfill --apply` 按 `remaining_candidates` 循环到 0；缺 `code_namespaces` 行时 apply 前 `RAISE` 拒绝（fail-closed），dry-run 输出 `missing_namespaces`。迁移 0028 的回填同样只处理缺绑定实体并推进计数器。
- **锁序与并发**：写路径与硬删触发器统一 `codes`（按 id 升序 `FOR UPDATE`）→ `code_bindings`；转移先锁目标实体 `FOR KEY SHARE`、再按 id 升序锁码行，锁后重读来源/目标绑定；并发抢绑同一目标时由部分唯一索引兜底并映射 409 `CODE_INCONSISTENT`（不冒泡 500）。自转移与重复提交在服务端不可区分，统一按幂等 200（不写不审计），UI 不提供当前实体为转移目标。
- **列表/汇总口径**：`GET /codes` 为实体口径（含无码/软删行，DTO 带 `entityDeleted` 标记回收站），无关键词/展示态过滤时按 `(created_at,id)` keyset 把分页下推到 DB（每类型 limit+1 归并），单实体标签行按主键直取；`GET /codes/summary` 的 `codes.active/retired` 是**家庭级码行计数**（SQL `GROUP BY state` 真值，含换新码历史与硬删历史码），与实体 scope 筛选无关。
- **打印门禁口径**：`label_prints` 的 `disabledReason` 区分 `retired` / `entity_deleted`（回收站可恢复后重打）/ `entity_missing`（已硬删，历史只读）。
- **介质校准**：`media.print.widthMm/heightMm` 是「标称 mm × (1 + permille/1000)」的指引实际输入值（1 位小数），`*CorrectionPermille` 是校准唯一来源；服务端 `spec-policy`、渲染器 spec 校验与前端指引共用共享纯函数 `calibratedMmFromDots`，校准值不参与 `renderKey`/渲染字节。
- **控制面 SQL 完整性**：`ops doctor`/`ops drill`/`ops restore`（以及 `ops labels-backfill`/`ops db-repair` 的前置）用固定清单校验安装态 13 个 reconcile SQL + 3 个 repair SQL，缺失/多余任一文件即 FAIL（不执行部分文件冒充「0 违规」）。
- **既有漂移修复**：`scripts/db/repair/repair_{file_refs_orphans,expired_rows}.sql` 分别对应 01 悬空引用与 04 有界数据/保留期历史（通知/审计/移动/流水/已归还借还/AI 用量/purged 文件行/渲染终态对象）；由 `ops db-repair --dry-run/--apply --yes` 执行（维护态 + 72h 内已校验备份、幂等、SQL/宿主双层审计、结束复跑预检必须 0）。

## 5. 家庭设置与部署配置 schema

### 5.1 `families.settings`（JSONB，Zod 校验，唯一来源：`packages/shared/src/schemas/family.ts`）

```ts
export const FamilySettings = z.object({
  timezone: z.string().default('Asia/Shanghai'),                    // IANA 名称
  capacity: z.object({
    defaultProfile: z.enum(['shelf', 'drawer', 'hanging', 'box', 'basket', 'divider', 'stack']).default('shelf'),
    points: z.record(z.string(), z.number().min(0)).default({}),    // kind → 默认件位
  }).default({}),
  ai: z.object({
    enabled: z.boolean().default(true),                             // 家庭级开关；部署级关闭优先；成员可用性在 family_members.ai_enabled
  }).default({}),
  catalog: z.object({
    enabled: z.boolean().default(true),                             // 第三方目录可用性（部署级开关优先）
  }).default({}),
  inventory: z.object({
    lowRatio: z.number().min(0).max(1).default(0.25),               // 低库存派生比例
    expiringWarnDays: z.number().int().min(1).max(180).default(30),  // 临期提醒窗口（家庭时区自然日）
    expiredLotPolicy: z.enum(['warn', 'block']).default('warn'),    // 提示策略，不是容量裁决
    lotsEnabledByDefault: z.boolean().default(false),
  }).default({}),
  notifications: z.object({
    lowStock: z.boolean().default(true),
    expiring: z.boolean().default(true),
    inbox: z.boolean().default(true),
    borrowDue: z.boolean().default(true),
    dismissQuietDays: z.number().int().min(0).max(30).default(7),   // dismissed 后免打扰窗口
    quietHours: z.object({ start: z.string(), end: z.string() }).nullable().default(null),
  }).default({}),
  appearance: z.object({
    mood: z.enum(['porcelain', 'studio', 'dusk']).default('porcelain'),
    glass: z.enum(['full', 'reduced', 'opaque']).default('full'),
    reduceMotion: z.boolean().default(false),
  }).default({}),
});
```

- 家庭级开关只做“受限”：部署级 `AI_ENABLED=0` 时家庭无法开启；目录同理。模型库不设家庭级生成开关：家庭作用域写由所属家庭具备写权限的成员执行，部署级 `MODEL_GENERATION_ENABLED` 关闭时生成命令返回 503。
- `families.settings` 变更走 `PATCH /family`，`If-Match` 版本为 `families.version`；变更写审计 `family.settings.update`。
- 容量配置来自该设置与 `cells/containers.capacity_points` 覆盖，不参与任何写入裁决。

### 5.2 部署配置注册表

部署配置的键、类型、默认值、层级与所属模块以[后端实现](./backend.md) §9 为准；本节只固定 JSON 形状：`families.settings` 如上，其余 env 都是字符串、整数或布尔标量，由共享 `EnvSchema` 与启动校验共同约束。

- AI 网关 env 段由共享 `AiEnvSchema` 校验；密钥只在 API/Worker 进程，不下发前端，不写入发布产物与日志。
- Provider 回退默认关闭。若部署显式启用，响应与日志必须标注实际 Provider 与回退事实；运行时 AI 不得用回退掩盖失败，模型生成不得以回退替代明确的检查未完成或待修改状态。

---

## 6. HTTP 全局约定

### 6.1 基础

| 项 | 约定 |
|---|---|
| Base URL | `https://<domain>/api/v1`；业务 API、PWA 与 SSE 同源；公开 CDN 能力 URL 允许跨源无凭据读取 |
| 认证 | `__Host-guiwei_sid` Cookie（HttpOnly、Secure、SameSite=Lax、Path=/）；服务端会话；模型与 AI 密钥永不下发 |
| 内容类型 | 请求/响应 `application/json; charset=utf-8`；上传 `application/octet-stream`；SSE `text/event-stream`；错误 `application/problem+json` |
| 命名 | JSON 一律 `camelCase`；时间 ISO-8601 UTC（`YYYY-MM-DDTHH:mm:ssZ`）；日期 `YYYY-MM-DD`；尺寸 cm；容量件位；金额分 |
| 请求头 | `X-Request-Id`（客户端可传 ULID；缺省服务端生成）、`Idempotency-Key`、`If-Match`、`If-None-Match`、`Accept`；非 GET/HEAD 请求还必须携带与 `PUBLIC_ORIGIN` 一致的 `Origin`（或同源 `Referer`） |
| 响应头 | `X-Request-Id`、`ETag`、`Idempotent-Replayed`、`RateLimit-Limit/Remaining/Reset`、`Retry-After`、`Deprecation`/`Sunset`（废弃期） |
| 校验 | 请求 Zod `strict()`：未知字段 422；响应 schema 由共享包校验；客户端忽略未知字段 |
| 体积 | 请求体不设应用层上限；单文件上传上限由部署配置 `UPLOAD_MAX_BYTES` 决定（默认 100MiB，且不高于共享契约的 100MiB 绝对值；头像前端预检 5MiB）；当前不接收 GLB/扫描参考 |
| 端无关 | 不返回导航、布局或设备字段；iPhone / iPad / PC 消费同一 DTO |
| 查询布尔参数 | 只接受 `0/1/true/false`（共享 `BooleanQuery`，其余 422）；示例统一写显式值，如 `?trash=1`、`?inbox=1` |
| 响应状态码 | 资源创建 201、动作/计算 200、无响应体成功 204、上传 201、异步导出 202 |

- **204 与 `EmptyResponse` 边界**：成功且无响应体的操作用 204（删会话/登出/移除成员/撤销邀请/转移 owner/取消注销/删除空房间/彻底删除物品或容器/停用商品/删除第三方缓存/中止上传）；`EmptyResponse`（`{ok:true}`）只保留给兼容或扩展场景，当前端点不需要。客户端不得依赖 204 的响应体，也不得把 204 当 200 解析 JSON。

### 6.2 Problem+JSON 与扩展字段

```ts
// packages/shared/src/schemas/common.ts
export const FieldError = z.object({ path: z.string(), message: z.string() });

export const Problem = z.object({
  type: z.string().url(),
  title: z.string(),
  status: z.number().int(),
  code: ErrorCode,                                     // §8 注册表
  detail: z.string(),
  instance: z.string().optional(),
  requestId: z.string(),
  errors: z.array(FieldError).optional(),              // VALIDATION_FAILED / 领域 422
  current: z.unknown().optional(),                     // 409 CONFLICT：当前资源摘要
  currentVersion: z.number().int().optional(),         // 409 CONFLICT
  remaining: z.number().optional(),                    // STOCK_INSUFFICIENT
  requested: z.number().optional(),                    // STOCK_INSUFFICIENT
  fallback: z.enum(['manual', 'keyword', 'basic_stats']).optional(), // 兼容字段；当前不产生，前端不得据此自动进入替代路径
  retryAfter: z.number().int().nonnegative().optional(), // 429
  challengeState: z.enum([                              // 仅 AUTH_CHALLENGE_INVALID
    'not_found', 'expired', 'consumed', 'purpose_mismatch', // 可换新挑战重试
    'verify_failed', 'credential_duplicate',                // 确定性失败，不自动重试
  ]).optional(),
});
```

- 错误响应不得含堆栈、SQL、供应商原文或其他家庭的存在性信息。
- 前端只按 `code` 映射文案；`detail` 只用于开发与兜底。
- `challengeState` 只随 `AUTH_CHALLENGE_INVALID` 出现，用于区分「换新挑战可重试」与「确定性失败」；前端不得解析 `detail` 判断失败原因。
- 不允许“成功形状的降级”：AI 失败、模型检查不可用、模型内容不可用都必须返回明确错误或明确的 Run 状态，而不是 200 + `degraded`/`fallback`/空结果。

### 6.3 幂等

| 项 | 规则 |
|---|---|
| 头 | `Idempotency-Key`：客户端生成 ULID 或字符串 16–128；必填端点见 §7.17 |
| 作用域 | `(familyId, userId, endpoint, key)`；`idempotency_keys` 唯一索引 `NULLS NOT DISTINCT`。`userId` 始终取会话用户：bootstrap 会话无家庭时 `familyId=NULL` 仍按用户隔离，不得退化为匿名命名空间；公开匿名端点两者均为 `NULL` |
| 请求哈希 | 规范化 JSON（键排序、无空白）SHA-256；与首次不一致 → 409 `IDEMPOTENCY_KEY_REUSED` |
| 重放 | 同键同哈希：返回首次状态码与响应体，附 `Idempotent-Replayed: true`；不重复执行副作用 |
| 保留 | 24 小时；过期由 `ops.cleanup` 清理 |
| 与版本 | 幂等命中优先于 `If-Match` 校验（重放不报冲突）；未命中才进入版本与领域校验 |
| 同事务 | 幂等记录与业务写同事务写入；跨模块 UoW 复用同一事务 |

### 6.4 ETag、If-Match 与缓存读

| 项 | 规则 |
|---|---|
| 形态 | 版本化资源 `ETag: W/"<version>"`；内容寻址资产 `ETag: W/"<sha256 前 16 hex>"` |
| 并发写 | 可变资源 `PATCH/PUT/DELETE` 必须 `If-Match`；缺失 428 `PRECONDITION_REQUIRED`；不匹配 409 `CONFLICT`（附 `current` 与 `currentVersion`） |
| 缓存读 | `GET /cabinets/:id/scene`、`GET /locations/tree`、`GET /items`、`GET /items/:id`、`GET /notify/notifications` 支持 `If-None-Match` → 304（无响应体，保留 ETag 与缓存头） |
| ETag 资源 | 所有带 `version` 的单资源响应返回 `W/"<version>"`；聚合读返回内容哈希 ETag。写回必须带 `If-Match` |
| 缓存头 | `Cache-Control: private, no-cache`（浏览器复验）；离线只读由 Service Worker 缓存读响应 |
| 内容寻址 | 图片与模型 revision 资产（IR、预览、证据）内容 URL 不可变；公开能力 URL 进入共享 CDN 并长期缓存，私有路由保持 `private`；业务数据不进入共享 CDN |
| 软删除/恢复 | 软删（DELETE）与恢复（POST restore）都递增 `version` 并在响应中返回新版本；恢复后的写入使用新 `If-Match` |

### 6.5 分页、排序与筛选

```ts
export const CursorQuery = z.object({
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const BooleanQuery = z.union([z.boolean(), z.literal('0'), z.literal('1'), z.literal('true'), z.literal('false')])
  .transform(v => v === true || v === '1' || v === 'true');
export const Page = <T extends z.ZodTypeAny>(item: T) => z.object({
  items: z.array(item),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
  total: z.number().int().nonnegative().optional(),   // 仅管理台/通知列表展示，不参与翻页
});
```

- 游标：`base64url(JSON { k: [排序键值..., id] })`；服务端校验游标与筛选组合，非法 400 `INVALID_CURSOR`。
- 查询布尔参数统一用 `BooleanQuery` 显式解析，禁止 `z.coerce.boolean()`（字符串 `"0"` 在 JavaScript 中为真值）。
- 排序白名单：物品 `updatedAt`（默认倒序）、`createdAt`、`name`、`lastUsedAt`；柜子/房间 `sortOrder`；容器 `sortOrder,placementLayer,placementColumn`；通知 `createdAt`；模型 `updatedAt,name`。
- 搜索端点 `limit ≤50`；管理台表格 `limit ≤100` 且可带 `total`（仅展示用途）。
- 非法枚举或未知布尔 → 422；未知参数按 schema `strict()` 拒绝。

### 6.6 权限标签

| 标签 | 允许角色 | 行为 |
|---|---|---|
| `公开` | 未登录 | 仅挑战、邀请预校验/接受、扫码配对 start/status、健康检查、公开 CDN 媒体/模型资产能力 URL |
| `成员` | owner/admin/editor/viewer | 读全部家庭数据；viewer 可读可用 AI（若获授权） |
| `编辑` | owner/admin/editor | 业务写：物品/结构/容器/库存/照片/批次；收藏是成员级个人动作，不在编辑权限内（viewer 也可收藏） |
| `管理` | owner/admin | 成员、邀请、家庭设置、导出、回收站彻底删除、批量、模型库系统作用域治理 |
| `owner` | owner | 所有权转移、家庭注销 |
| `仅自己` | 任意已登录 | 会话列表/吊销、个人偏好 |

- 只读成员写请求 → 403 `FORBIDDEN`；跨家庭资源统一 404 `NOT_FOUND`；`child` 历史数据按 viewer 处理且不出现在成员管理 UI。
- 系统模型的写接口对普通成员返回 403；系统模型的审核、发布、提升、删除与发行物导入导出只由管理员在模型库工作台执行，不存在 Web 之外的离线审批或发布入口。
- 模型库家庭作用域写（创建、生成、预览确认、发布、删除本家庭模型并绑定）由所属家庭具备写权限的成员执行，不使用 `管理` 标签；只读成员的模型库写请求返回 403。

### 6.7 限流与配额

| 端点组 | 限额（默认） | 键 | 超限 |
|---|---|---|---|
| 密码登录 | 固定窗 900s；账号失败 10 次且来源 IP ≥2；账号+IP 10 次；来源 IP 30 次；账号锁定按 2 的幂退避（基础 30s、封顶 900s） | 账号；账号+IP；来源 IP | 429 `RATE_LIMITED` + `Retry-After`；成功清零 |
| Passkey 认证 | 与密码登录共享窗口/阈值；已知账号检查账号+IP，发现式仅按 IP；登录 finish 的 `AUTH_CHALLENGE_INVALID` 计入失败，注册 finish 不计入 | 账号+IP；来源 IP | 429 `RATE_LIMITED` + `Retry-After` |
| 恢复码/重置 | 不因密码账号锁定而阻断（保留自助恢复）；失败仍按账号+IP/IP 计数 | 账号+IP；来源 IP | 429 `RATE_LIMITED` + `Retry-After` |
| 邀请预校验/创建/接受 | 预校验 30 次/分钟（来源 IP）；创建 10 次/分钟（IP+会话）；接受 10 次/分钟（会话成员或来源 IP） | 来源 IP；IP+会话；会话成员 | 429 `RATE_LIMITED` + `Retry-After` |
| PC 扫码登录 | `start` 10 次/分钟/IP 且同 IP 同时 pending ≤3；`status` 60 次/分钟/IP；`inspect` 20 次/分钟/IP+会话；`approve`/`deny` 各 10 次/分钟/IP+会话 | 来源 IP；IP+会话 | 429 `RATE_LIMITED` + `Retry-After` |
| 恢复码/换新 Passkey | 5 次/小时 | 来源 IP | 429 `RATE_LIMITED` + `Retry-After` |
| 账号安全写 | 改密、恢复码轮换、登出全部各 5 次/分钟；撤销 Passkey 10 次/分钟 | 会话成员 | 429 `RATE_LIMITED` + `Retry-After` |
| 上传会话 | 创建 30 次/分钟/主体，并发 3/家庭 | 会话成员或来源 IP；家庭 | 429 |
| 搜索 / AI 找物 | 搜索 30 次/分钟（用户）；AI 找物 10 次/分钟（家庭） | 用户；家庭 | 429 `RATE_LIMITED` + `Retry-After` |
| 标签：扫码 resolve | 120 次/分钟 | 会话成员（无家庭维度） | 429 `RATE_LIMITED` + `Retry-After` |
| 标签：手输 resolve | 20 次/分钟（独立 operation key） | 会话成员 | 429 `RATE_LIMITED` + `Retry-After` |
| 标签：预览 | 120 次/分钟 | 会话成员 | 429 `RATE_LIMITED` + `Retry-After` |
| 标签：单件渲染 | 60 次/分钟 | 会话成员 | 429 `RATE_LIMITED` + `Retry-After` |
| 标签：批量渲染 | 10 次/分钟 | 会话成员 | 429 `RATE_LIMITED` + `Retry-After` |
| 标签：码/模板写 | 30 次/分钟 | 会话成员 | 429 `RATE_LIMITED` + `Retry-After` |
| 标签：记录写 | 60 次/分钟 | 会话成员 | 429 `RATE_LIMITED` + `Retry-After` |
| 结构校验/应用 | 30 次/分钟（用户）；10 次/分钟（家庭） | 用户；家庭 | 429 `RATE_LIMITED` + `Retry-After` |
| 导出 | 3 次/小时 | 家庭 | 429 |
| AI 能力 | `ai_quotas`；模型生成使用独立配额 | 家庭+能力+月 | 429 `QUOTA_EXCEEDED` |
| 存储配额 | 单家庭媒体 20GB（可配） | 家庭 | 429 `QUOTA_EXCEEDED` + `Retry-After` |

- 429 响应必须带 `Retry-After` 头与 Problem 体 `requestId`；限流 `code=RATE_LIMITED`，配额耗尽 `code=QUOTA_EXCEEDED`；Problem 体 `retryAfter` 与响应头一致。
- 端点级限流只对路由显式声明 `rateLimit` 的操作生效；认证域当前未声明端点级限流的操作是账号读取端点。数据库失败计数覆盖密码登录、Passkey 登录、恢复码流程、修改密码与恢复码轮换，不覆盖注册 finish、邀请接受与 Passkey 撤销。
- 登录退避状态写 `auth_login_attempts`（数据库行锁），路由级进程内限流只是第一道闸；账号锁定要求失败阈值与不同来源 IP 数下限同时满足，单一 IP 只能触发账号+IP 锁定。客户端 IP 由服务器 ops 的宿主 Caddy 覆盖 `X-Forwarded-For`/`X-Real-IP` 后，经 `127.0.0.1:3000` 传入。

### 6.8 上传协议

```http
POST /api/v1/media/uploads
{ "fileName": "IMG_2048.jpg", "mime": "image/jpeg", "sizeBytes": 3145728, "sha256": "hex…", "kind": "item_photo" }
→ 201 { "uploadId": "up_…", "mode": "api_stream", "maxBytes": 20971520, "expiresAt": "…",
        "contentUrl": "/api/v1/media/uploads/up_…/content" }

PUT /api/v1/media/uploads/up_…/content
Content-Type: application/octet-stream   # 大小必须与声明一致；服务端流式写过程文件
→ 200 { "uploadId": "up_…", "receivedBytes": 3145728 }

POST /api/v1/media/uploads/up_…/complete    # Idempotency-Key 必填
{ "sha256": "hex…" }
→ 201 { "fileId": "fil_…", "kind": "item_photo", "state": "committed",
        "derivatives": { "displayFileId": "fil_…", "thumbFileId": "fil_…", "status": "ready" } }
```

- 校验链：会话（登录/家庭/角色/配额）→ 声明（文件名清洗、MIME 白名单、大小、kind）→ 字节（魔数/解码）→ 哈希（声明 vs 服务端）→ 归档（内容寻址 + `file_refs` + 审计）。
- 文件名只用于展示：拒绝路径分隔符、`.`/`..`、NUL 与控制字符、超长（>255 字符）；客户端文件名不参与存储路径，存储键由 sha256 生成。
- 拒绝审计：创建/写入/完成阶段失败都追加 `upload.rejected`（`result=failure`、稳定 `failure_code`），摘要含阶段与声明类型/大小/文件名字符数，不含文件名原文、字节内容或磁盘路径。
- 图片：用户上传最终存为 WebP（q≈0.82、长边 ≤2560、不裁切），服务端规范化去 EXIF/GPS 并按方向纠正；已合规 WebP（长边 ≤2560）不二次压缩。物品照片另生成 `item_photo_display`（1600w WebP）与 `item_photo_thumb`（400w WebP）。
- 条码商品图：`POST /catalog/barcode/prepare` 的来源图原样归档，跳过 WebP 规范化，`files.source='catalog_barcode'` 且 `meta.barcodeSource=true`；固定文件名 `product-image.{jpg,png,webp,avif}` 作为历史来源证据。
- 秒传与去重：`sha256` 与 `storage_key` 全局唯一；同家庭命中已 committed 的 `sha256` 时直接复用 `files` 行，返回已有 `fileId` 与派生资产，不重复计配额；跨家庭相同内容返回 409 `CONFLICT`，响应不含 `fileId`。服务端规范化后以最终内容摘要去重，`complete` 重试按 `final_sha256` 找回同一文件；请求 `sha256` 仍校验实际上传字节。
- MIME 白名单：`image/jpeg`/`image/png`/`image/webp`/`image/avif`；HEIC/HEIF 不在请求白名单，声明为白名单但字节为不支持格式时 `complete` 返回 415 `UNSUPPORTED_FORMAT`。
- 断点/分片：当前只实现 `api_stream`；`api_resumable` 与预签名上传是扩展点，客户端按 `mode` 分支预留。
- iOS PWA：上传要求前台；页面隐藏时提示“请保持页面在前台”；失败可重试同一会话。

### 6.9 SSE

```http
GET /api/v1/jobs/job_123/events
Accept: text/event-stream
Last-Event-ID: 42

event: progress
id: 43
data: {"jobId":"job_123","status":"running","stage":"rendering","progress":72,"message":"渲染五视图"}

event: done
id: 57
data: {"jobId":"job_123","status":"done","stage":"done","progress":100,"result":{"modelId":"mdl_…","contentDigest":"sha256:…"}}

event: error
id: 58
data: {"jobId":"job_123","status":"dead","stage":"rendering","code":"MODEL_GENERATION_FAILED","message":"生成失败"}
```

- 事件类型只有 `progress/done/error`；心跳为注释行 `: ping`（15s）。
- 取消终态：任务在排队、运行或等待人工阶段被取消时，终态以 `done` 事件发送，`data.status="canceled"`、不带 `code`；`error` 事件只用于失败（`status="dead"`，带已注册错误码）。
- `id` 为 `job_events.seq`；`Last-Event-ID` 从该 seq 之后续传；超过保留期（24h）从当前进度继续，不补历史。
- 鉴权与会话一致；任务必须属于当前家庭；终态事件后服务端关闭连接。
- SSE 只承载任务、导出与模型进度；业务数据失效用 ETag + 聚焦重取，不推送。
- 客户端不支持 SSE 时轮询 `GET /jobs/:id`（1–2s 退避）。

### 6.10 图片与缩略图访问

- DTO 中 `url`/`thumbUrl` 直接由服务端生成：配置 `CDN_BASE_URL` 时为 `${CDN_BASE_URL}/api/v1/cdn/media/:fileId/content`，空值时为同源 `/api/v1/media/:fileId/content`；`<img src>` 直接消费，无需 blob 下载，客户端不拼接基址。
- 公开能力 URL 响应头：`Cache-Control: public, max-age=31536000, immutable`、`ETag: W/"<sha256前16>"`（支持 `If-None-Match` 304）、`Content-Disposition: inline`、`Access-Control-Allow-Origin: *`（无凭据，允许 GET/HEAD）、`Cross-Origin-Resource-Policy: cross-origin`、`X-Content-Type-Options: nosniff`。
- 未配置 CDN 或私有读取（导出归档、参考源、导入文件）保持 `GET /api/v1/media/:fileId/content`：会话 + 同家庭作用域，未认证 401、跨家庭 404；响应 `Cache-Control: private, max-age=31536000, immutable`、同一 ETag、`nosniff`；导出为 `attachment`。
- 模型资产：公开路由 `/api/v1/cdn/model-assets/:sha256` 与私有 `/api/v1/model-assets/:sha256` 使用同一内容摘要 ETag；公开路由不校验会话与模型可见性，按摘要读取已提交资产并拒绝 `export_archive`/`import_csv`/`reference_source`；私有路由保留可见性校验。
- 历史展示图片迁移生成新 `fileId` 并迁移当前业务引用；旧 `fileId`、旧字节与旧派生图保留，旧私有/公开 URL 继续返回旧内容。迁移不通过覆盖旧字节实现，旧文件由 `media_file_migrations` 的 `applied` 记录保护。
- 缩略图档位固定在服务端：卡片/列表用 400w `item_photo_thumb`；详情用 1600w `item_photo_display`；模型预览与五视图由 revision 资产清单提供，按内容摘要寻址。
- 不再被任何业务引用后源站立即 404；CDN 边缘可能保留至 TTL，`ops cdn refresh` 提供按 URL 失效能力。能力 URL 不写入应用日志与审计。
- 不暴露磁盘路径。

### 6.11 失败与替代路径边界

| 能力 | 失败行为 | 不允许 |
|---|---|---|
| AI 草稿/补全/找物/模型建议 | 返回明确的 Problem+JSON；用户可主动改用手动或关键词；模型建议失败不阻塞物品保存 | 200 `degraded`/`fallback`、自动切换 Provider、自动进入手动流程、把无建议当 AI 成功 |
| 模型生成 | 每个阶段失败返回结构化问题；模型库把 Run 置为失败并记录错误码；评价不可用标记检查未完成并允许同一 Run 重试检查 | 自动放行、降级为模板/占位模型、把任务完成当成质量通过 |
| 模型内容 | 目录/manifest 读取返回稳定不可用状态；运行时明确报“模型不可用” | 静默替换占位、其他 revision 或近似模型 |
| 商品目录 | 第三方失败返回 200 `status=unavailable`（`fallback=manual`）或保留永久缓存旧字段，不阻塞手动录入；一次逻辑查询失败即停，不自动再查 | 编造商品信息、把缓存旧数据当成新查询、超过一次自动重试或对 429/4xx 重试 |
| 商品图准备 | 缓存无图、URL 过期、下载或校验失败时返回 `warning` 与无图，不阻塞物品创建 | 编造图片、以下载失败阻塞保存、把源图 URL 下发给客户端 |
| 检索 | 关键词/模糊检索可用；AI 失败不影响普通检索 | 把关键词结果伪装成 AI 结果 |
| 媒体派生 | 缩略图任务失败时回退展示原图或明确占位 | 伪造派生资产、覆盖原文件 |

---
### 6.12 写请求来源与 CSP 报告

写请求（POST/PUT/PATCH/DELETE）在 API 传输层先于鉴权与请求体解析执行统一校验：

| 检查 | 规则 | 拒绝 |
|---|---|---|
| `Origin` | 与 `PUBLIC_ORIGIN` 的规范化 origin 完全相等；缺失时回退 `Referer` 的 origin | 403 `FORBIDDEN` |
| 重复/畸形头 | 重复 `Origin`/`Referer`/`Content-Type`/`Sec-Fetch-Site`、`null`、userinfo、路径/查询、scheme/端口不一致 | 403 `FORBIDDEN` |
| `Sec-Fetch-Site` | 存在时只接受 `same-origin`/`none` | 403 `FORBIDDEN` |
| 内容类型 | JSON 写端点只接受 `application/json`（可选 `charset=utf-8`）；`PUT /media/uploads/:id/content` 只接受 `application/octet-stream` | 415 `UNSUPPORTED_FORMAT` |
| 请求体 | 声明有体（`Content-Length`/`Transfer-Encoding`）但缺 `Content-Type` | 415 `UNSUPPORTED_FORMAT` |

- 拒绝事件写 `audit_logs` 动作 `security.csrf.rejected`，摘要含 `method`、`path`、`reason`（稳定原因码），不含 Origin/Referer 原文、Cookie、令牌与请求体。
- 该层不解析会话、不校验 Host；Cookie 会话仍由 `SameSite=Lax`、HttpOnly/Secure 与业务鉴权保护。
- 非浏览器客户端必须显式携带 `Origin`；当前不提供 Bearer Token 旁路。

`POST /api/v1/security/csp-report` 接收浏览器 CSP 违规报告：

| 项 | 约定 |
|---|---|
| 内容类型 | `application/csp-report` 或 `application/reports+json`；其它类型 415 |
| 请求体 | ≤16KB；单请求最多处理 10 条违规；经典 `{ "csp-report": {...} }` 与 Reporting API 数组均接受 |
| 响应 | 204（浏览器不重试）；非法 JSON 同样 204 且不写业务审计 |
| 限流 | 30 次/分钟/来源 IP；超限 429 `RATE_LIMITED` + `Retry-After` |
| 记录 | 日志 + `audit_logs` 动作 `security.csp.violation`；只保留指令、被拦截资源路径、文档路径与处置，去 query/fragment 与控制字符，不记录 `script-sample` 原文 |
| 边界 | 无状态诊断端点，不受写请求 Origin 校验约束（页面在跨源/被拦截场景也需要上报）；不写业务数据 |

上传拒绝（创建/写入/完成）追加 `upload.rejected` 审计：`result=failure`、稳定 `failure_code`、摘要含阶段、声明类型/大小与文件名字符数，不含文件名原文、字节内容与磁盘路径。

## 7. 端点契约

> 端点按模块分组。发送方与接收方以共享 schema 为准；本节的 DTO 字段列表只列实现必须遵守的语义与约束，不重复 Zod 定义。权限标签见 §6.6，错误码见 §8，幂等与 `If-Match` 必填见 §7.17。
>
> 路径中的 `:id` 是服务端生成的 UUID；`:cellKey` 是全局唯一的不透明位置键。所有列表默认按家庭作用域过滤，跨家庭读取返回 404。

### 7.1 认证（`auth`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| POST | `/auth/register/begin` | 公开 | `RegisterBeginRequest` | `RegisterBeginResponse` |
| POST | `/auth/register/finish` | 公开 | `RegisterFinishRequest` | `SessionResponse` |
| POST | `/auth/invite/:token/accept` | 公开（可带登录态） | `InviteAcceptRequest` | `SessionResponse` |
| POST | `/auth/passkey/begin` | 公开 | `PasskeyBeginRequest` | `PasskeyBeginResponse` |
| POST | `/auth/passkey/finish` | 公开 | `PasskeyFinishRequest` | `SessionResponse` |
| POST | `/auth/login/password` | 公开 | `PasswordLoginRequest` | `SessionResponse` |
| POST | `/auth/recovery/passkey/begin` | 公开 | `RecoveryPasskeyBeginRequest` | `RecoveryPasskeyBeginResponse` |
| POST | `/auth/recovery/change` | 公开 | `RecoveryChangeRequest` | `SessionResponse` |
| POST | `/auth/pair/start` | 公开 | `PairStartRequest` | `PairStartResponse`（二维码 PNG data URL、一次性轮询凭证、用户码；`Cache-Control: no-store`） |
| GET | `/auth/pair/status/:pairId` | 公开（需 `X-Pair-Poll-Token`） | `PairStatusParams` | 202 `PairPendingResponse` 或批准后 `SessionResponse`（设置会话 Cookie） |
| POST | `/auth/pair/inspect` | 成员 | `PairInspectRequest` | `PairInspectResponse`（PC 上下文 + `device_approve` step-up 挑战） |
| POST | `/auth/pair/approve` | 成员 | `PairApproveRequest` | `PairApproveResponse` |
| POST | `/auth/pair/deny` | 成员 | `PairDenyRequest` | 204 |
| POST | `/auth/pair/claim` | 成员 | `PairClaimRequest` | `PairClaimResponse`（用户码兜底：PC 上下文 + `device_approve` 挑战） |
| PATCH | `/auth/profile` | 仅自己（已登录） | `ProfilePatchRequest` | `ProfilePatchResponse`（显示名） |
| GET | `/auth/invite/:token` | 公开 | `InviteTokenParams` | `InvitePreviewResponse` |
| GET | `/auth/session` | 仅自己（已登录） | `EmptyRequest` | `SessionResponse` |
| GET | `/auth/sessions` | 仅自己（已登录） | `EmptyRequest` | `SessionListResponse` |
| DELETE | `/auth/sessions/:id` | 仅自己（已登录） | `SessionIdParams` | 204 |
| POST | `/auth/logout` | 仅自己（已登录） | `EmptyRequest` | 204 |
| POST | `/auth/password/change` | 仅自己（已登录） | `ChangePasswordRequest` | 204（同时吊销其它会话） |
| GET | `/auth/passkeys` | 仅自己（已登录） | `EmptyRequest` | `PasskeyListResponse` |
| DELETE | `/auth/passkeys/:id?recoveryCode=` | 仅自己（已登录） | `PasskeyIdParams` + `DeletePasskeyQuery` | 204（最后认证因子保护） |
| POST | `/auth/sessions/revoke-all` | 仅自己（已登录） | `RevokeAllSessionsRequest` | `SessionRevokeAllResponse` |
| POST | `/auth/recovery-codes/rotate` | 仅自己（已登录） | `RotateRecoveryCodesRequest` | `RecoveryCodesResponse`（明文仅在创建响应中返回） |

> 权限口径：`GET /auth/session`、`GET /auth/sessions`、`DELETE /auth/sessions/:id`、`POST /auth/logout`、账号安全端点与 `POST /family` 在运行面按 `authenticated` 放行（不要求家庭作用域）；OpenAPI 生成物中这些操作仍标为 `member`，标签尚未同步。

关键 DTO 与约束：

- `RegisterBeginRequest { inviteToken?, displayName? }` → `RegisterBeginResponse { challengeId, options, bootstrap, expiresAt }`。部署尚无家庭且不带邀请时 `bootstrap=true`；已有家庭后无邀请返回 403 `BOOTSTRAP_CLOSED`。
- `RegisterFinishRequest { challengeId, credential, displayName, loginId }`；`InviteAcceptRequest` 可合并注册、凭证、成员与会话；新用户路径都要求 Passkey，密码是可选兜底；已登录但无家庭的用户（含注册 finish 后尚未建家庭的半注册用户）接受邀请时只带会话与空 body，服务端以会话 `userId` 加入，忽略请求体中的登录标识/密码，匿名已有账户仍校验登录标识+密码。
- `SessionResponse { session, user, family, features, recoveryCodes?, recoveryCodesRemaining? }`。`family` 为当前活动家庭摘要；`features { aiEnabled, aiAvailable, catalogEnabled, modelStudio }` 只表达部署与家庭开关的组合结果，不替代权限判断。
- WebAuthn 失败统一返回 401 `AUTH_CHALLENGE_INVALID`，Problem 附 `challengeState`：`not_found`/`expired`/`consumed`/`purpose_mismatch` 可换新挑战重试；`verify_failed`/`credential_duplicate` 为确定性失败。内部原因只进服务端日志，不进响应。
- 恢复码为 10 组 26 位 Base32（约 130 bit，展示时按 4 位分组），规范化后用 Argon2id 文本哈希存储；历史 8 位 SHA-256 码兼容校验，迁移时为未使用旧码设置创建时间 + 90 天过期；明文只在注册完成、受邀接受与轮换的响应中出现一次，刷新或关闭后不可再次读取；一次性消费，使用后吊销该用户全部旧会话；轮换需当前密码或一组未使用恢复码，旧的无二次验证端点已删除。
- `PasskeySummary` 不返回公钥；`DeletePasskeyQuery.recoveryCode` 在删除最后一个认证因子时必填。`deviceName` 是展示名回退链（用户标签 → 认证器默认名 → 认证器类型描述）的结果，未命名凭据由 `label=null` 表达，前端据此提供「命名」动作。
- `AccountResponse`（`GET /auth/account`）同时承载身份摘要、登录方式与登录设备，是账号页的唯一数据源：`timezone` 为展示用家庭时区（无家庭回退个人时区）；`sessions[]` 在 `deviceLabel` 之外提供 `deviceName`/`deviceKind`；`recovery` 在兼容字段 `codesRemaining`/`legacyCodesRemaining` 之外提供 `availableCount`（未使用且未过期）、`legacyAvailableCount`/`modernAvailableCount`（格式拆分的可用子集）、`format`（none/legacy/modern/mixed）与 `expiresAt`/`legacyExpiresAt`。旧格式是可用总数的子集，不接受把两个数字并排相加。
- `SessionListResponse.items` 同样提供 `deviceName`/`deviceKind`；会话签发时 `device_label` 写入「浏览器 · 系统」摘要（扫码登录写入配对标签），历史原始 UA 标签由客户端用共享纯函数归一展示，不直出。
- 恢复码换新 Passkey：`begin` 只校验恢复码有效性与未使用、不消费，受 5 次/小时/来源 IP 限流；`change` 在事务内消费并可选登记新 Passkey，必填幂等键。
- PC 扫码登录：`start` 生成 5 分钟票据与 8 位 Base32 用户码，同一 IP 同时 pending ≤3；`status` 用一次性轮询凭证查询，批准后在同一事务内消费票据并签发新会话；`inspect`/`approve`/`deny` 需成员会话，`approve` 绑定二维码 secret、用户码与 `device_approve` 挑战并要求 UV；二维码 secret 只在 URL fragment，所有响应 `no-store`。相机被拒时手机可用 `POST /auth/pair/claim` 以用户码定位 pending 票据并取得同一 `device_approve` 挑战（挑战绑定 pairId + 用户 id），随后批准/拒绝的 `PairApproveRequest`/`PairDenyRequest` 可省略 `qrSecret`；用户码不是 bearer token，按会话 + IP 限流并记录领取失败审计。
- 邀请限流：`GET /auth/invite/:token` 30 次/分钟/IP；`POST /family/invitations` 10 次/分钟（IP+会话）；接受邀请 10 次/分钟；新用户接受时重复 `loginId` 返回 409 `CONFLICT`。
- 账号安全：修改密码与恢复码轮换需要当前密码或一组未使用恢复码二选一；WebAuthn 断言不作为该二次验证；密码修改成功吊销除当前会话外的其它会话并轮换当前 token；恢复码 `change` 成功后吊销该用户全部旧会话并签发新会话；恢复码轮换使旧码全部失效并返回 10 组新明文，不自动吊销会话。
- 登录/Passkey/恢复码入口受数据库固定窗限流与短期锁定；账号锁定要求失败阈值与不同来源 IP 下限同时满足，成功认证清账号与账号+IP 计数；恢复码入口不受密码账号锁定阻断，保留自助恢复路径。
- 会话空闲上限 `SESSION_TTL_DAYS`、绝对上限 `SESSION_ABSOLUTE_DAYS`；角色变更、移除成员、改密、撤销 Passkey、恢复码重置在各自事务内吊销相关会话。HTTPS 部署 Cookie 为 `__Host-guiwei_sid`（Secure/HttpOnly/SameSite=Lax）；`SESSION_COOKIE_SECURE=false` 仅本机 HTTP 开发使用 `guiwei_sid`。

### 7.2 家庭、成员、邀请与偏好（`family` / `me`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| POST | `/family` | 仅自己（已登录且尚无家庭；必带幂等键） | `CreateFamilyRequest` | `FamilyResponse`（`FAMILY_EXISTS` 409） |
| GET | `/family` | 成员 | `EmptyRequest` | `FamilyResponse` |
| PATCH | `/family` | 管理（If-Match） | `PatchFamilyRequest` | `FamilyResponse` |
| GET | `/family/members` | 成员 | `EmptyRequest` | `MemberListResponse` |
| PATCH | `/family/members/:id` | 管理 | `PatchMemberRequest` | `MemberResponse` |
| DELETE | `/family/members/:id` | 管理（同事务吊销其全部会话） | `MemberIdParams` | 204（last owner 409） |
| POST | `/family/invitations` | 管理 | `CreateInvitationRequest` | `InvitationCreatedResponse` |
| GET | `/family/invitations` | 管理 | `InvitationListQuery`（`status=pending|all`、`limit` 1–100） | `InvitationListResponse` |
| DELETE | `/family/invitations/:id` | 管理 | `InvitationIdParams` | 204 |
| POST | `/family/leave` | 成员 | `EmptyRequest` | 204（owner 409 `LAST_OWNER_REQUIRED`，成功后 `activeFamily` 清空） |
| POST | `/family/ownership-transfer` | owner + 幂等 | `OwnershipTransferRequest` | 204（目标升 owner、原 owner 降 admin，写审计与家庭通知） |
| POST | `/family/transfer-owner` | owner | `TransferOwnerRequest` | 204（兼容别名，已废弃；新代码用 `/family/ownership-transfer`） |
| POST | `/family/deletion-request` | owner | `EmptyRequest` | `DeletionRequestResponse`（30 天冷静期） |
| DELETE | `/family/deletion-request` | owner | `EmptyRequest` | 204 |
| POST | `/family/export` | 管理 | `ExportFamilyRequest` | `ExportJobResponse`（202） |
| GET | `/family/export/:exportJobId` | 管理 | `JobIdParams`（路径参数 `exportJobId`） | `ExportJobResponse`（用 `exportJobId`；进度用 `taskJobId` 走 `/jobs/:id/events`） |
| GET | `/me/preferences` | 仅自己 | `EmptyRequest` | `PreferencesResponse` |
| PATCH | `/me/preferences` | 仅自己 | `PatchPreferencesRequest` | `PreferencesResponse` |

关键 DTO 与约束：

- `Family { id, name, timezone, version, status, deletionScheduledAt, settings, memberCount, createdAt }`；`timezone` 是 `settings.timezone` 的读取快捷方式，禁止双写。
- `POST /family` 必带 `Idempotency-Key`（16–128 字符），作用域按会话 `userId`（bootstrap 会话无家庭时 `familyId=NULL` 也不退化为匿名）；同键同体重放首次响应。客户端对一次逻辑建房复用同一键，把 409 `FAMILY_EXISTS` 视为首次请求已提交并刷新会话。已有成员关系时服务端返回 409 `FAMILY_EXISTS`。
- `InvitePreviewResponse { familyName, role, valid, reason, expiresAt, inviterName }`；`reason` 仅 `expired`/`exhausted`/`revoked`，不返回剩余次数、token 或成员清单。接受邀请时，已在本家庭的重复提交返回 410 `INVITE_INVALID`（detail 说明已是成员），跨家庭邀请 404；客户端以幂等键重试，由幂等记录重放。
- `PatchFamilyRequest { name?, timezone?, settings? }`；`settings` 深合并，未提供键不变；写入 `settings.timezone` 时同步顶层快捷方式。
- `Member { id, userId, displayName, nickname, role, aiEnabled, isSelf, joinedAt, initial, color }`；成员头像/颜色由显示名首字符与稳定色派生，不单独存列。
- `CreateInvitationRequest { role, ttlDays, maxUses }`；`InvitationCreatedResponse.token` 明文仅在创建响应中返回；邀请接受合并注册与会话。
- `InvitationListQuery { status:'pending'|'all'（默认 pending）, limit:1–100（默认 50） }`：默认只返回待处理（未撤销/未用尽/未过期）；`status=all` 才返回终态历史。`InvitationListResponse { items, total, pendingCount, hasMore }`：`total` 为家庭全部记录数、`pendingCount` 为待处理数（供「待处理 N · 历史 M」摘要），`hasMore` 表示当前筛选是否被 limit 截断。邀请终态自 `expires_at` 起保留 30 天，由 `ops.cleanup` 的 `lifecycle-expired` 目标清理；页面默认不展示历史，也不提供手动删除。
- `ExportJobResponse { taskJobId, exportJobId, format, status, progress, stage, downloadUrl, expiresAt, rowCount, error }`；`taskJobId` 对应 `jobs.id`，`exportJobId` 对应 `export_jobs.id`，两者不可混用。
- `ExportFamilyRequest { format:'json_zip'|'csv', includePhotos }`；`PreferencesResponse { preferences:{ recentSearches[], notificationPrefs:{ mutedKinds[] } } }`；`PatchPreferencesRequest` 为前者的 partial。
- 退出家庭与所有权转移：`POST /family/leave` 成功后成员历史保留、`activeFamily` 清空；owner 离开前必须先转移。`POST /family/ownership-transfer` 幂等键必填，仅 owner 可调用，目标必须是本家庭其它有效成员。
- 家庭注销是扩展边界：端点与冷静期契约保留，当前客户端不渲染入口；冷静期内写操作返回 409 `FAMILY_DELETION_PENDING`。

### 7.3 空间：房间（`spaces`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| GET | `/rooms?trash=1` | 成员（`trash=1` 需管理） | `RoomsQuery` | `RoomListResponse` |
| POST | `/rooms` | 编辑 | `RoomWriteRequest` | `RoomResponse` |
| PATCH | `/rooms/:id` | 编辑（If-Match） | `RoomWriteRequest.partial()` | `RoomResponse` |
| DELETE | `/rooms/:id` | 编辑 | `RoomIdParams` | 204（非空 409 `ROOM_NOT_EMPTY`） |
| POST | `/rooms/reorder` | 编辑 | `ReorderRequest` | `RoomListResponse` |

- `RoomWriteRequest { name, icon?, color?, sortOrder?, coverFileId?, note? }`；`Room { id, name, icon, color, sortOrder, coverFileId, note, version, createdAt, updatedAt }`。
- 整组重排：`ids` 表示全量顺序，必须与当前家庭房间集合完全一致；缺失、重复或非本家庭 id 返回 409 `CONFLICT`，不降级为 422，不泄露其他家庭资源。
- 房间删除要求为空；`trash=1` 只作为管理侧保留参数，房间不提供回收站页面。

### 7.4 柜体、结构、场景与位置树（`spaces`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| GET | `/cabinets?roomId=&trash=1` | 成员（`trash=1` 需管理） | `CabinetsQuery` | `CabinetListResponse` |
| POST | `/cabinets` | 编辑 | `CabinetWriteRequest` | `CabinetResponse` |
| GET | `/cabinets/:id` | 成员 | `CabinetIdParams` | `CabinetResponse` |
| PATCH | `/cabinets/:id` | 编辑（If-Match） | `CabinetPatchRequest` | `CabinetResponse` |
| DELETE | `/cabinets/:id?strategy=inbox` | 编辑（If-Match） | `DeleteCabinetQuery` | `CabinetDeleteResponse` |
| POST | `/cabinets/:id/restore` | 管理（回收站恢复） | `CabinetIdParams` | `CabinetRestoreResponse` |
| POST | `/cabinets/:id/copy` | 编辑 + 幂等 | `CopyCabinetRequest` | `CabinetResponse` |
| GET | `/cabinets/:id/scene?detail=full` | 成员（ETag） | `SceneQuery` | `SceneResponse` |
| POST | `/cabinets/:id/structure/validate` | 编辑 | `StructureValidateRequest` | `StructureValidateResponse` |
| PUT | `/cabinets/:id/structure` | 编辑（If-Match + 幂等） | `StructureApplyRequest` | `StructureApplyResponse` |
| GET | `/cabinets/:id/revisions` | 成员 | `CabinetIdParams` | `RevisionListResponse` |
| GET | `/cabinets/:id/items?groupBy=cell` | 成员 | `CabinetItemsQuery` | `CabinetItemsResponse` |
| GET | `/locations/tree?withContainers=1` | 成员（ETag） | `LocationsQuery` | `LocationTreeResponse` |

结构契约：

- `CabinetStructure { schema:'guiwei.cabinet/2', generatorVersion, template, dimsCm:{w,h,d}, sections[], doors, material, options }`；`dimsCm` 的 `w/h` 为 30–300 cm、`d` 为 15–100 cm；`sections[{ id, widthRatio, rows[{ id, heightRatio, kind:'shelf'|'drawer'|'hanging', slots:1–4, capacity?:1–20 }] }]`；`doors { type:'none'|'hinged'|'sliding', count:1–4, handle:'edge'|'bar'|'knob'|'none', openAngleDeg?:60–120 }`；`material { carcass, front: 'cream'|'oak'|'walnut'|'ash', handle:'metal'|'wood'|'none' }`；`options { showBackPanel, skirtingCm:0–20 }`。
- 校验：分区宽度比例和、行高度比例和均为 1±0.001；分区 1–4 个、每分区行 1–12 个、行总数 ≤20、格位总数 ≤200；`hanging` 行 `slots=1`；`sections[].id`/`rows[].id` 匹配 `^[a-z0-9_-]{1,16}$` 且不可复用已删除 id。
- `StructureValidateResponse { ok, errors[], cells:{ kept, added, removed }, impact:{ itemsMovedToInbox, containersMovedToInbox, itemsUnaffected }, warnings[], previewCells[] }`；`StructureApplyResponse { cabinet:{ id, structureRevision, version }, cells[], migration:{ kept, added, removed, movedToInbox, containersMovedToInbox, reportRevision, warnings } }`。
- `LocationTreeResponse { rooms[{ id, name, sortOrder, cabinets[{ id, name, template, structureRevision, cells[{ ..., label, containers[{ id, name, depth, itemCount, children[{ id, name, depth, itemCount }] }] }] }] }], inbox:{ itemCount, containerCount } }`；`cells[].containers` 只列顶层容器摘要，`children` 只列直接子盒摘要并以空数组兜底；`CabinetDeleteResponse { deletedCabinetId, version, movedItems, movedContainers }`；`CabinetRestoreResponse { cabinet, itemsToReposition }`。
- `CabinetDTO { id, roomId, name, template, structure, structureRevision, generatorVersion, version, coverFileId, sortOrder, note, deletedAt, createdAt, updatedAt }`。
- `SceneResponse { cabinet, cells[], containers[], items[], counts, generatedAt }`；`detail=summary` 只返回骨架与计数；`detail=full` 才包含容器与物品。`cells[].capacity` 是展示值，不是写入裁决。
- 场景 ETag = 柜体 `version` + `structureRevision` + 物品/容器最大 `updatedAt` + counts 的内容哈希；`If-None-Match` 命中返回 304。
- `DELETE /cabinets/:id` 只接受 `strategy=inbox`：物品/容器进入待归位，绝不级联删除；软删进入 30 天回收站，恢复后物品需要重新定位的计数由 `CabinetRestoreResponse.itemsToReposition` 返回。
- `POST /cabinets/:id/copy` 只复制结构与柜体属性（新柜、新 cell id/key、同 key 规则），不复制收纳盒与物品；名称缺省加“副本”后缀。
- 结构修订历史只读；结构变更必须在同一事务内写 `cabinet_structure_revisions`、迁移格位/物品位置并写审计。
- 柜子彻底删除与清空回收站是扩展边界，当前不提供 Web 入口。

### 7.5 格位与容器（`spaces`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| GET | `/cells/:cellKey` | 成员 | `CellKeyParams` | `CellDetailResponse` |
| GET | `/cells/:cellKey/containers` | 成员 | `CellKeyParams` | `ContainerListResponse` |
| POST | `/cells/:cellKey/containers` | 编辑 + 幂等 | `CreateContainerRequest` | `CreateContainerResponse` |
| PATCH | `/cells/:cellKey/containers/order` | 编辑 + 幂等 | `ReorderContainersRequest` | `ContainerListResponse` |
| GET | `/containers?inbox=1&cabinetId=` | 成员（`trash=1` 需管理） | `ContainersQuery` | `ContainerListResponse` |
| GET | `/containers/:id` | 成员 | `ContainerIdParams` | `ContainerDetailResponse` |
| PATCH | `/containers/:id` | 编辑（If-Match） | `PatchContainerRequest` | `ContainerResponse` |
| DELETE | `/containers/:id?strategy=move_to_parent` | 编辑（If-Match） | `DeleteContainerQuery` | `ContainerDeleteResponse` |
| DELETE | `/containers/:id/purge` | 管理（不可逆） | `ContainerIdParams` | 204 |
| PATCH | `/containers/:id/placement` | 编辑（If-Match） | `PlacementRequest` | `ContainerResponse` |
| POST | `/containers/:id/move` | 编辑（If-Match + 幂等） | `MoveContainerRequest` | `ContainerMoveResponse` |
| POST | `/containers/:id/restore` | 管理（回收站恢复） | `ContainerIdParams` | `ContainerResponse` |

- `ContainerDTO { id, cabinetId, cabinetName?, cellKey, cellLabel?, parentContainerId, kind, name, color, capacity, compartments, placement:{layer,column,units}, depth, version, itemCount, childCount, deletedAt }`。
- `CreateContainerRequest { kind, name, color?, parentContainerId?, placement?, capacityPoints?, compartments? }`；`PatchContainerRequest { kind?, name?, color?, capacityPoints?, compartments?, sortOrder? }`；`ReorderContainersRequest { ids[] }`；`PlacementRequest { layer, column, units }`；`MoveContainerRequest { to:{ cellKey } | { inbox:true } }`。
- `CreateContainerResponse { container, cell }`；`ContainerMoveResponse { container, movedItems, movedContainers, cell }`；`ContainerDeleteResponse { deletedContainerId, movedItems, movedContainers }`；`ContainerDetailResponse { container, children[], items[] }`；`CellDetailResponse { cell, containers[] }`。
- 容器位置契约：顶层容器写入 `cell_id`、`parent_container_id = NULL`；子盒写入 `cell_id = NULL`、`parent_container_id = 父容器`、`depth = 1`。子盒不保存格位引用，`ContainerDTO.cellKey` 取直接父容器所在格位；按格位查询容器只返回顶层容器，待归位筛选只包含无格位且无父盒的容器。
- 创建子盒通过 `CreateContainerRequest.parentContainerId` 指定父盒；父盒必须是请求格位上的顶层容器，父盒不存在、位于其他格位或自身是子盒时返回 404 `NOT_FOUND` 且不写入。`CreateContainerResponse.cell.containerCount` 只统计该格位顶层容器，创建子盒不增加该计数。
- `CreateContainerRequest` 的 `placement` 可省略，缺省由服务端按叠放规则分配；`capacityPoints` 只影响展示。
- 容器整体移动：顶层盒连同直接子盒与全部内部物品迁移；跨柜时同步子盒与活动物品的 `cabinet_id`，容器内物品 `cell_id` 保持为空；子盒自身移动到格位时脱离父盒成为目标格位顶层盒；移动到待归位时被移动容器清空 `cell_id`、子盒保持嵌套（子盒自身移动时脱离父盒），内部物品保留 `container_id` 与 `cabinet_id` 上下文。`ContainerMoveResponse.movedItems` 计全部随行活动物品（含子盒内），`movedContainers` 计直接子盒。
- 容器删除总是软删进入 30 天回收站；`strategy` 只决定内容物去向：`move_to_parent`（默认）下，顶层盒的直达物品回到原格位成为格位物品，直接子盒提升为同格位顶层盒并分配不冲突的叠放槽位（保留被删盒原槽位供回收站恢复，其余取该层空闲列，其它顶层盒槽位不变）；子盒删除时直达物品回到父盒。`inbox` 下，直达物品进入待归位，直接子盒提升为待归位顶层盒，子盒内物品随子盒保留。`ContainerDeleteResponse.movedItems/movedContainers` 只计被删盒直接持有的物品与直接子盒；`purge` 不可逆，存在子容器或物品引用时返回 409 `CONFLICT`。
- 容器嵌套最多一层：`parentContainerId != null` 即 `depth=1`；子容器不能继续作为父容器，不存在三层。
- `PATCH /containers/:id` 只更新传入的容器属性（名称/类型/颜色/容量覆盖/内部隔板/排序）；顶层盒与子盒均可修改，子盒继续通过父盒派生位置。父盒、深度、格位与叠放坐标不在该请求内，位置调整分别走 `placement` 与 `move`。`kind` 只接受共享 `ContainerKind`（`box`/`basket`/`divider`/`stack`），非法值按请求校验失败（422 `VALIDATION_FAILED`）；`capacityPoints: null` 表示恢复类型默认；版本不匹配为 409 `CONFLICT`。
- `PATCH /containers/:id/placement` 只改单个容器的叠放坐标，不校验容量；`PATCH /cells/:cellKey/containers/order` 做整组顺序重排，`ids` 必须与当前顶层集合一致，否则 409 `STACK_CONFLICT`。
- `GET /cells/:cellKey` 的格位详情由场景 DTO 派生，不新增独立存储。

---
### 7.6 物品、照片、历史（`items`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| GET | `/items?status=&roomId=&cabinetId=&containerId=&cellKey=&category=&categoryId=&tag=&tagId=&favorite=&low=&expiring=&borrowed=&inbox=&trash=&q=&sort=&cursor=&limit=` | 成员（`trash=1` 需管理） | `ItemsQuery` | `ItemListResponse` |
| POST | `/items` | 编辑 + 幂等 | `CreateItemRequest` | `ItemResponse` |
| GET | `/items/:id` | 成员（ETag） | `ItemIdParams` | `ItemResponse` |
| PATCH | `/items/:id` | 编辑（If-Match） | `PatchItemRequest` | `ItemResponse` |
| DELETE | `/items/:id` | 编辑（If-Match） | `ItemIdParams` | `ItemDeleteResponse`（软删，含递增 version） |
| POST | `/items/:id/move` | 编辑（If-Match + 幂等） | `MoveItemRequest` | `ItemMoveResponse` |
| POST | `/items/:id/split` | 编辑 + 幂等 | `SplitItemRequest` | `SplitItemResponse` |
| PATCH | `/items/:id/favorite` | 成员 | `FavoriteRequest` | `FavoriteResponse` |
| POST | `/items/:id/borrow` | 编辑 + 幂等 | `BorrowRequest` | `BorrowResponse` |
| POST | `/items/:id/return` | 编辑 + 幂等 | `ReturnRequest` | `ReturnResponse` |
| GET | `/borrows?status=active\|overdue\|returned\|all&cursor=&limit=` | 成员 | `BorrowRecordsQuery` | `BorrowRecordsResponse`（含物品与借出人摘要，`overdue` 服务端派生） |
| GET | `/categories` | 成员 | — | `CategoryListResponse`（系统分类 + 家庭分类，含引用计数与路径） |
| POST | `/categories` | 编辑 + 幂等 | `CreateCategoryRequest` | `CategoryResponse` |
| PATCH | `/categories/:id` | 编辑 | `PatchCategoryRequest` | `CategoryResponse`（系统分类 403） |
| DELETE | `/categories/:id` | 编辑 | `CategoryIdParams` | 204（子分类上移、物品变为未分类） |
| GET | `/tags` | 成员 | — | `TagListResponse`（家庭标签，含引用计数） |
| POST | `/tags` | 编辑 + 幂等 | `CreateTagRequest` | `TagResponse` |
| PATCH | `/tags/:id` | 编辑 | `PatchTagRequest` | `TagResponse` |
| DELETE | `/tags/:id` | 编辑 | `TagIdParams` | 204（物品关联随之移除） |
| GET | `/items/:id/history?cursor=&limit=` | 成员 | `HistoryQuery` | `HistoryResponse`（投影 item_events + item_moves + stock_logs + borrow_records） |
| POST | `/items/:id/restore` | 管理 | `ItemIdParams` | `ItemResponse` |
| DELETE | `/items/:id/purge` | 管理 | `ItemIdParams` | 204（不可逆） |
| POST | `/items/:id/photos` | 编辑 + 幂等 | `AddPhotosRequest` | `PhotosResponse` |
| PATCH | `/items/:id/photos/:photoId` | 编辑 | `UpdatePhotoRequest` | `PhotosResponse` |
| DELETE | `/items/:id/photos/:photoId` | 编辑 | `PhotoParams` | `PhotosResponse` |
| PATCH | `/items/:id/model` | 编辑（If-Match） | `PatchItemModelRequest` | `ItemResponse` |

`ItemDTO` 的字段分组：

| 组 | 字段 |
|---|---|
| 身份 | `id`、`name`、`description`、`categoryId`、`categoryPath`、`tags[]` |
| 数量/状态 | `quantity`、`unit`、`status` |
| 信息扩展 | `brand`、`barcode`、`manufacturer`、`modelName`、`color`、`material`、`dimensionsCm`、`attributes`、`packaging`、`specs[]` |
| 购买/有效期 | `purchaseDate`、`purchasePriceCents`、`currency`、`warrantyUntil`、`expiresAt` |
| 位置 | `cabinetId`、`roomId`、`cellKey`、`containerId` |
| 模型 | `model { modelId, revisionDigest, thumbUrl, manifestUrl, overrides, resolvedStatus }`；`manifestUrl` 指向该精确 revision 的不可变 manifest，不随模型新 revision 漂移 |
| 媒体/关系 | `photos[]`、`isFavorite`、`activeBorrow`（当前未归还借出记录摘要，服务端派生 `overdue`） |
| 库存/批次 | `inventory`、`lots[]` |
| 历史/回收站 | `lastUsedAt`、`lastMovedAt`、`splitFromItemId`、`deletedAt`、`purgeAt`、`deletedBy` |
| 版本 | `version`、`createdAt`、`updatedAt` |

关键请求与边界：

- `CreateItemRequest` 的必填只有 `name`；位置三选一 `cellKey`/`containerId`/`inbox`，缺省 `inbox`；照片、批次、库存初值可在创建时一起提交；`photoFileIds` 第一张为主图。数量 `quantity` 为 1–9999 的整数，`unit` 默认“件”；`attributes` 是扩展对象的整体读写；`specs[]` 每项 `{label,value}`。
- 颜色：`color` 持久化为大写 `#RRGGBB`。服务端在创建、PATCH、导入与拆分写路径按物品命名色表视图把已知颜色名（label、单字中文与英文别名）归一为规范 hex，`米色` 归一到常驻 `#D9C6A6`；未知非空文本原样保存。展示层按物品命名色表视图把已知色输出中文 label；颜色选择器不提供任意 HEX/自定义取色，旧自定义值保留并在选择器当前槽显示「自定义颜色」且不回显 hex；物品详情等既有标签读取对未知自定义文本保持原值回退；3D 预览只把合法 hex 作为实例主色覆盖，非法覆盖被忽略并保留模型自带配色。
- `PatchItemRequest` 不负责位置、照片、库存与批次；这些走各自端点，避免 DTO 漂移。`quantity` 只允许无库存语义的物品修改；库存型物品返回 422 `QUANTITY_MANAGED_BY_INVENTORY`。
- `POST /items/:id/move` 必须带 `If-Match: W/"<item.version>"`；`{to:{inbox:true}}` 清空位置并派生为待归位；响应中的 `capacity` 只是展示值。
- `POST /items/:id/split` 拆分集合物品；请求 `{splitCount:1–999}`，响应 `{sourceItem, newItems[]}`；库存型物品或数量不足返回 422 `ITEM_NOT_SPLITTABLE`；拆出的物品继承位置、分类、照片引用与模型绑定，历史通过 `split_from_item_id` 关联。
- `ItemDeleteResponse { ok:true, version, deletedAt }`；`ItemMoveResponse { item, from:{cabinetId,cellKey,containerId}, capacity, version }`；`PhotosResponse { photos[] }`；`HistoryResponse { items[], nextCursor, hasMore }`。
- 照片：`sortOrder=0` 为主图；删除主图后最小 `sortOrder` 自动提升；`isPrimary=true` 会把该照片置 0 并整体重排；每物品含主图合计 ≤10，超出 422 `PHOTO_LIMIT_EXCEEDED`，不做部分写入。条码商品图由 `POST /catalog/barcode/prepare` 取得 `imageFileId`，客户端把它排在 `photoFileIds` 最后；服务端只按提交顺序写 `item_photos`，商品图与其他照片同受主图规则与合计上限约束，可删除。条码来源标记载于 `files.source` / `files.meta.barcodeSource`，不新增照片表列。
- 历史投影：`item_events`（created/status_changed/model_changed/lot_changed/inventory_changed）+ `item_moves`（moved）+ `stock_logs`（库存明细）+ `borrow_records`（lent/returned）；`split` 由 `item_events` 载荷与 `split_from_item_id` 派生。只读权限为成员，保留期随物品生命周期（≥1 年）。
- 状态写入：`stored/lost/discarded/donated/wishlist` 可经 `PATCH status`；`lent` 只能经借出端点设置；归置回 `stored`。
- 借出/归还（MVP）：借出请求可填家庭成员借出人或家庭外姓名（二选一）、数量（≤物品当前数量）、约定归还时间（不得早于当前时间）与备注；借出把状态置 `lent` 并写借出记录/状态事件/审计，归还写归还人/归还时间并把状态置回 `stored`。同一物品最多一条未归还记录（部分唯一索引），重复借出返回 409；无未归还记录归还返回 409。`GET /borrows` 支持未归还/逾期/已归还/全部筛选，逾期由服务端按当前时间派生。
- 模型绑定：`PATCH /items/:id/model` 接受 `modelId`、精确 `revisionDigest` 与 `overrides { primaryColor, displaySizeCm, rotation }`；`revisionDigest` 必须是该模型当前发布 revision。服务端只读取该精确 revision 的 manifest 与资产，内容缺失、RuntimeProfile 不符或资产损坏时返回 `resolvedStatus='unavailable'` 与稳定错误，不回退到其他 revision、占位或其他模型。修复必须重新发布并重新绑定。AI 新建路径可在创建成功后对预选模型执行一次 best-effort 绑定：复用同一模型的精确 revision 校验与 `PATCH /items/:id/model` 语义，绑定失败保留原绑定或未绑定、不回滚已创建物品；手动新建不自动选择模型。
- 回收站：`trash=1` 仅管理角色可用；普通成员调用 403。`purge` 不可逆；柜子 purge 与清空回收站是扩展边界。

### 7.7 库存与批次（`inventory`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| GET | `/items/:id/inventory` | 成员 | `ItemIdParams` | `InventoryResponse` |
| GET | `/items/:id/inventory/logs?cursor=&limit=` | 成员 | `InventoryLogsQuery` | `InventoryLogsResponse` |
| POST | `/items/:id/inventory/take` | 编辑 + 幂等（If-Match） | `StockTakeRequest` | `StockMutationResponse` |
| POST | `/items/:id/inventory/restock` | 编辑 + 幂等（If-Match） | `StockRestockRequest` | `StockMutationResponse` |
| POST | `/items/:id/inventory/adjust` | 编辑 + 幂等（If-Match） | `StockAdjustRequest` | `StockMutationResponse` |
| PATCH | `/items/:id/inventory` | 编辑（If-Match） | `PatchInventoryRequest` | `InventoryResponse` |
| GET | `/items/:id/lots` | 成员 | `ItemIdParams` | `LotListResponse` |
| POST | `/items/:id/lots` | 编辑 + 幂等 | `CreateLotRequest` | `LotListResponse` |
| PATCH | `/items/:id/lots/:lotId` | 编辑（If-Match） | `PatchLotRequest` | `LotListResponse` |
| DELETE | `/items/:id/lots/:lotId` | 编辑（If-Match） | `LotParams` | `LotListResponse` |
| GET | `/items/:id/lots/fefo-suggestion?amount=` | 成员 | `FefoQuery` | `FefoSuggestionResponse` |
| POST | `/items/:id/inventory/repack` | 编辑 + 幂等（扩展端点保留） | `RepackRequest` | `StockMutationResponse` |

- `InventoryDTO { itemId, total, remaining, unit, lowThreshold, effectiveThreshold, low, version, updatedAt }`；`LotDTO { id, batchNo, expiresAt, quantity, note, version, createdAt, updatedAt }`。
- `StockMutationResponse { item, inventory, log, lowStock, version }`；`StockLog { id, action, amount, note, requestId, byMember, at }`。
- `StockTakeRequest { amount:1–999999, note? }`；`StockRestockRequest { amount:1–999999, batchNo?, expiresAt?, note? }`；`StockAdjustRequest { remaining:0–999999, note, lotCounts?:[{ lotId, quantity }] }`；`PatchInventoryRequest { lowThreshold:0–999999|null }`；`CreateLotRequest { batchNo?, expiresAt?, quantity:1–999999, note? }`；`PatchLotRequest { batchNo?, expiresAt?, quantity?:0–999999, note? }`。
- 库存型物品的 `remaining` 必须等于 `item_lots.quantity` 之和；无批次行时允许直接记账（首次写批次时把当前剩余转为初始批次并写 `adjust` 流水）。
- 非库存型物品也可维护批次（仅信息记录，不产生低库存逻辑）；`PATCH lot quantity` 对库存型物品等价于批次调整并写流水；`quantity=0` 删除该批次并写 `adjust`。
- `take` 并发：行锁库存行 + 版本校验；超量 409 `STOCK_INSUFFICIENT`（不截断）；并发冲突 409 `STOCK_CONFLICT`。`restock` 可带 `batchNo`/`expiresAt` 生成或合并批次。
- `adjust` 是盘点语义：`remaining` 为目标剩余量，可带 `lotCounts[]` 指定各批次数量；服务端校验总和一致，写一条或多条流水，共享同一 `requestId`。
- `repack` 是扩展端点，当前客户端不渲染入口。

### 7.8 商品目录与条码（`catalog`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| GET | `/catalog/resolve?barcode=` | 编辑 | `ResolveQuery` | `ResolveResponse` |
| POST | `/catalog/barcode/prepare` | 编辑 | `BarcodePrepareRequest` | `BarcodePrepareResponse` |
| GET | `/catalog/products?scope=&q=&cursor=&limit=` | 成员 | `CatalogProductsQuery` | `CatalogProductListResponse` |
| POST | `/catalog/family-products` | 编辑 + 幂等 | `FamilyProductRequest` | `CatalogProductResponse` |
| PATCH | `/catalog/family-products/:id` | 编辑（If-Match） | `FamilyProductRequest.partial()` | `CatalogProductResponse` |
| DELETE | `/catalog/family-products/:id` | 管理 | `ProductIdParams` | 204（status=deprecated） |
| DELETE | `/catalog/third-party-products/:id` | 管理（If-Match） | `ProductIdParams` | 204（硬删除） |
| POST | `/catalog/products/:id/merge` | 管理 + 幂等（扩展） | `MergeProductsRequest` | `CatalogProductResponse` |
| POST | `/catalog/import` | 管理 + 幂等（扩展） | `CatalogImportRequest` | `JobOrCountResponse` |
| GET | `/catalog/export` | 管理（扩展） | `EmptyRequest` | `ExportJobResponse` |
| GET | `/catalog/snapshots` | 管理（扩展） | `EmptyRequest` | `SnapshotListResponse` |

- `CatalogProduct { id, scope, name, brand, manufacturer, description, category, specs[], packaging, color, sizeCm, suggestedStock, suggestedPlace, tags[], barcodes[], status, mergedIntoId, version }`；`manufacturer`、`description` 可空（`manufacturer` ≤80 字、`description` ≤2000 字）。DTO 不暴露 `source_image_url`/`source_image_fetched_at`，源图只由服务端准备接口消费。
- 解析顺序固定为本地目录（家庭商品 → 系统商品）→ `third_party_cache` 永久缓存 → ShowAPI。一次扫码弹窗对应一次逻辑查询，最多 2 次 HTTP 尝试：首次失败后仅对网络错误、超时与 5xx 自动重试 1 次；429 与其它 4xx 不重试。失败即停，弹窗不提供再次查询，只保留“手动生成物品”或重新扫码；AddItem 不调用本端点。缓存命中且源图 URL 新鲜（抓取时间距今约 24 小时内）时 0 次外呼。
- 第三方缓存命中但源图 URL 缺失或超过约 24 小时：同一次逻辑查询内调用 ShowAPI，成功则整条覆盖商品字段与 `source_image_url`/`source_image_fetched_at`；失败保留旧字段、无图并仍返回 `hit`，不把刷新失败表述为新查询。正缓存永久、不设过期时间、无版本历史，刷新覆盖单行，不保留旧版本。
- 无正缓存时先查未收录负缓存（7 天）：命中则直接 `miss`，0 次外呼；未命中才请求 ShowAPI。ShowAPI 命中写永久正缓存与条码映射；未收录写 7 天负缓存并返回 `miss`；网络/超时/5xx 重试后仍失败返回 200 `status=unavailable`，不写负缓存、不自动再查。`fallback` 只允许 `manual`，不产生 AI 替代。
- `ResolveResponse` 不新增图片字段：响应只含 `barcode`、`format`、`status`、`product`、`fallback`、`message`；商品图由 `POST /catalog/barcode/prepare` 单独准备。
- `BarcodePrepareRequest { barcode }`（条码规范与 `ResolveQuery` 相同）→ `BarcodePrepareResponse { barcode, imageFileId, width, height, warning }`，其中 `imageFileId`/`width`/`height` 可为 null、`warning` 为可空字符串。端点只读 `third_party_cache` 与 `product_barcodes`，不调用 ShowAPI：仅当缓存商品存在、`source_image_url` 非空且 `source_image_fetched_at` 在约 24 小时新鲜窗口内才下载；URL 缺失、过期、下载失败或校验拒绝时返回 200，`imageFileId`/`width`/`height` 为 null，`warning` 为可读原因（不是错误码，不进入 `WARNING_CODES`），不阻塞物品创建。重复调用按媒体内容寻址复用已提交文件。
- 商品图下载限制：只允许 http/https，DNS 解析后拒绝私网、回环、链路本地与云元数据地址；重定向逐跳执行同一校验（最多 3 跳）；连接与读取超时合计 ≤5 秒；响应体 ≤10 MB；MIME、扩展名与魔数一致，只接受 JPEG/PNG/WebP/AVIF，拒绝 SVG 与其他格式；解码失败即终止。通过校验的图片经媒体服务原样归档为 `item_photo`（不做 WebP 规范化，仍生成派生图，写条码来源标记），返回归档后的 `fileId` 与像素宽高；图片作为物品照片最后一张，用户后续照片插在它前面，可删除，并与其它照片合计受 ≤10 张上限约束。
- 目录开关：部署级 `CATALOG_ENABLED`、家庭 `settings.catalog.enabled` 与目录凭据同时就绪才允许调用 ShowAPI；关闭或未配置时不发起外呼，家庭商品、系统商品与永久缓存仍可读，无缓存时返回 `unavailable`（`fallback=manual`）。
- `DELETE /catalog/third-party-products/:id` 只接受 `scope='third_party_cache'`，必须带 `If-Match: W/"<version>"`（缺失 428、不匹配 409）；单事务硬删除商品行与 `product_barcodes`，清理这些条码的负缓存并写审计 `catalog.third_party_product.delete`。删除后下一次解析重新请求 ShowAPI；已创建物品与家庭商品持有各自快照，不受影响；第三方缓存不提供编辑或恢复。
- `FamilyProductRequest { barcode?, name, brand?, manufacturer?, description?, category?, specs[], packaging?, color?, sizeCm?, suggestedStock?, suggestedPlace?, tags[] }`；家庭商品目录为当前能力：创建/编辑=`编辑`（owner/admin/editor），停用/合并=`管理`（owner/admin）；商品目录不携带库存/价格，物品保存时对目录做快照。
- 商品合并与批量导入导出是扩展边界，管理台当前不渲染对应入口。

### 7.9 检索（`search`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| GET | `/search?q=&roomId=&cabinetId=&containerId=&category=&tag=&status=&favorite=&limit=&cursor=` | 成员 | `SearchQuery` | `SearchResponse` |
| GET | `/search/suggest?q=&limit=` | 成员 | `SuggestQuery` | `SuggestResponse` |

- `SearchHit { itemId, name, category, thumbUrl, status, location:{ roomId, roomName, cabinetId, cabinetName, cellKey, containerId, pathText }, deepLink, score, matchReason, matchedTerms[] }`；`location.pathText` 由服务端共享函数生成，客户端直接展示。
- `SearchResponse { items, nextCursor, hasMore, mode, usedAI, suggestions }`；零结果时 `suggestions` 可来自最近搜索、别名或分类，`mode=empty` 不伪造结果。
- 当前检索通道为关键词 + trigram 模糊；`aliases`/`pinyin_full`/`pinyin_initials` 索引列与 `matchReason=alias/pinyin/semantic` 是契约预留值，扩展时按索引回填方案启用。
- 检索结果只来自本家庭；搜索端点 `limit ≤50`；建议词最多 5 条。

### 7.10 AI 能力（`ai`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| POST | `/ai/recognize` | 成员（AI 可用） | `RecognizeRequest` | `RecognizeResponse`（200 仅真实草稿；失败 Problem+JSON） |
| POST | `/ai/model-suggestion` | 成员（AI 可用） | `ModelSuggestionRequest` | `ModelSuggestionResponse`（200 建议或空建议 + reason；AI 失败 Problem+JSON） |
| POST | `/ai/items/complete` | 成员（AI 可用；扩展端点保留） | `CompleteItemRequest` | `CompleteItemResponse` |
| POST | `/ai/storage-advice` | 成员（AI 可用；扩展端点保留） | `StorageAdviceRequest` | `StorageAdviceResponse`（202 job；非 AI 基础统计必须显式标注） |
| POST | `/ai/search` | 成员（AI 可用；失败 Problem+JSON，不自动降级） | `AiSearchRequest` | `AiSearchResponse`（200 仅真实 AI 结果） |
| GET | `/ai/usage` | 成员 | `EmptyRequest` | `AiUsageResponse` |
| POST | `/ai/voice` | 成员（AI 可用；扩展端点保留） | `VoiceRequest` | `VoiceResponse` |

- `RecognizeRequest { fileId, hint? }` → `RecognizeResponse { mode, fallback, draft, usedAI }`；成功时 `mode='draft'`、`draft` 非空、`usedAI=true`、`fallback=null`（`fallback` 只作兼容字段，不得承载替代路径）。`RecognizedDraft` 含名称、分类、颜色、尺寸、规格、包装、标签、置信度、位置建议及 warnings，全部是建议，不直接写入物品；`RecognizedDraft` 不含 `modelSuggestion`，模型建议由独立端点与 DTO 承载。条码分支以 prepare 返回的商品图作为 `fileId`、以名称/品牌/厂家作为 `hint` 调用识别；无商品图或下载失败时不调用视觉识别，只做目录预填；拍照分支的 `fileId` 是用户照片。
- `ModelSuggestionRequest { name, category?, tags[] }` → `ModelSuggestionResponse { suggestion, reason }`。`suggestion` 为 `ModelSuggestion { modelId, modelName, scope, revisionDigest, confidence, reason } | null`：`scope` 是 `system|family` 的模型作用域，由服务端按短码映射附带，供表单预选显示作用域徽标；`suggestion.reason` 是 AI 给出的简短选择理由，顶层 `reason` 是 `ModelSuggestionReason | null`，只在 `suggestion=null` 时非空。AI 只输出 `{ code, confidence, reason }`，`modelId`、`modelName`、`scope` 与 `revisionDigest` 由服务端按 code 映射并校验可见、已发布、当前发布 revision 与置信度 ≥0.6；不满足时返回空建议与稳定原因。AI 关闭、配额/限流、Provider 失败按 AI 契约返回 Problem，不返回 200 降级。该端点在物品保存前调用，失败或无建议时表单不预选、保存继续；端点不写业务数据，AI 用量与运行时 Run 摘要记入 `add_item` 配额。
- `AiSearchRequest { q, filters?, limit }` → `AiSearchResponse { query:{ intent, keywords, filters, confidence, usedAI }, results[], answer, mode, fallback, suggestions }`；成功时 `query.usedAI=true`、`fallback=null`（`fallback` 只作兼容字段），零命中是合法结果（`mode='empty'`），不是关键词降级。
- `CompleteItemResponse`、`StorageAdviceResponse`、`VoiceResponse` 是扩展能力契约：当前客户端不渲染入口；启用前必须补齐共享 schema、权限、失败路径与测试。`StorageAdviceResponse` 的非 AI 基础统计只能作为显式标注的统计结果，不得标为 `usedAI`，也不得伪装成 AI 建议。
- `AiUsageResponse` 与 `GET /ai/usage` 只读 `ai_usage`/`ai_quotas` 聚合，不触发 AI 调用。

**`item.model.find` 工具契约（只读，`shared.read`）**：

| 项 | 约定 |
|---|---|
| 输入 | `{ queries: string[1..3], limit?: 1..10 }`；一次提交多个互补查询，服务端合并去重；工具说明要求优先一次完成，不对同一物品逐条反复查询 |
| 输出 | `{ candidates: [{ code, name, description, tags }] }`；不含 `category`、`scope`、`dimsCm` |
| 索引 | 全量索引每行只有 `M001 名称`；不含分类、作用域、简介、尺寸、标签、封面、测量或 revision。497 个模型在上下文预算内，上限 800；超过上限退化为分段/分类索引 + 工具分页 |
| 同名 | 按规范化名称去重，系统模型优先；家庭同名模型不进入自动建议，仍可手动绑定 |
| 预算 | 一次建议最多 3 轮工具、合计 4 次工具调用、整体 8 秒；至少 1 次工具调用才允许自动绑定 |
| 输出映射 | AI 输出 `{ code, confidence, reason }`；服务端校验 code 对应模型可见、已发布、revision 为当前发布值、置信度 ≥0.6；不满足则不返回建议 |
| 工具声明 | 进入 `AI_TOOL_NAMES`、`AI_TOOL_REGISTRY` 与 `ai.add_item` Profile；`model.candidates` 只保留共享注册名，不作为 `ai.add_item` 的运行时工具声明，也没有可执行 handler |

- 自动绑定只发生在 AI 新建路径（拍照或条码 AI 草稿）：客户端复用 AddItem 的 `modelPreselect`，在物品创建成功后按建议的精确 revision 执行一次 best-effort 绑定；绑定失败不回滚物品，保留未绑定或原绑定，可由用户重试或手动改绑。手动新建不自动选择模型。

**AddItem 草稿装配的静默合并**（目录商品 + AI 草稿；用户侧不展示冲突、来源或切换）：

| 字段 | 合并规则 |
|---|---|
| 名称 | AI 置信度 ≥0.6、非空且 ≤80 字 → AI；否则 API；API 超过 80 字截断 |
| 分类 | AI 非空 → AI；否则 API |
| 颜色 | AI 非空 → AI；否则 API |
| 尺寸 | API 三边有效且 ≤300cm → API；否则 AI |
| 品牌/厂家 | 始终 API |
| 规格 | 按 label 合并；同 label API 优先，AI 补缺 |
| 标签 | 并集去重 |
| 包装/计量链 | 始终 API |
| 描述 | API `description` 非空且 ≤2000 字；`note` 不解析、不写入 |
| 条码 | 扫描值 |

- AI 整体置信度 <0.6 时名称、分类、颜色回退 API；用户编辑后重试 AI 不覆盖已编辑字段。合并是确定性规则，服务端不存储合并结果，也不在响应中暴露字段来源。

**AI HTTP 语义**：

| 状态 | 响应 |
|---|---|
| 部署级或家庭级 AI 关闭 | `/ai/recognize`、`/ai/model-suggestion`、`/ai/search` → 503 `AI_UNAVAILABLE`（Problem，`detail` 说明缺失能力或配置键）；模型库生成命令 → 503 `AI_UNAVAILABLE` |
| 成员未获管理员授予 | 403 `FORBIDDEN`（前端禁用入口并给出一句原因） |
| 配额耗尽 / 限流 | 429 `QUOTA_EXCEEDED` / `RATE_LIMITED`（带 `retryAfter` 与 `Retry-After`）；模型建议记入 `add_item` 配额 |
| Provider 故障、超时、内容拒绝、输出非法 | 503 `AI_UNAVAILABLE`（Problem，`detail` 区分阶段；不返回 degraded/fallback 成功形状） |
| 识别照片不存在或不可读 | 404 `NOT_FOUND`（Problem，不泄露媒体内部信息） |
| 模型建议无候选、未调用工具、置信度不足或 code 无效 | 200 `{ suggestion:null, reason }`，`reason` 为稳定原因码；不自动绑定，不视为 AI 失败 |
| 正常 | 200 且结果非空：识别 `mode='draft'`、`draft` 非空、`usedAI=true`；模型建议 `suggestion` 非空或 `reason` 非空；找物 `query.usedAI=true`、`fallback=null`、可为零命中（`mode='empty'`） |

- 所有 AI 请求先校验 `AI_ENABLED`（部署）、`families.settings.ai.enabled` 与 `family_members.ai_enabled`；三者同时为真才可用。
- AI 只返回草稿、建议、答案或质量证据，不写业务数据；用户确认后走普通写接口。
- 禁止静默降级：失败不得返回 200 `disabled/degraded`、`fallback=manual/keyword`、空结果或缓存旧结果。前端显示原因、错误码与 requestId；“改用手动填写”“改用关键词搜索”只能由用户点击，并持续标注已退出 AI。
- 运行时 AI 默认禁用自动 Provider 回退；失败不切换 Provider。若部署显式启用回退，响应与日志必须标注实际 Provider 与回退事实，且不得改变“失败就是失败”的语义。

---
### 7.11 媒体与上传（`media`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| POST | `/media/uploads` | 编辑 + 幂等 | `CreateUploadRequest` | `CreateUploadResponse`（201） |
| PUT | `/media/uploads/:id/content` | 编辑（仅创建者会话） | 二进制 | `UploadContentResponse` |
| GET | `/media/uploads/:id` | 编辑（仅创建者） | `UploadIdParams` | `UploadStatusResponse` |
| POST | `/media/uploads/:id/complete` | 编辑 + 幂等 | `CompleteUploadRequest` | `CompleteUploadResponse`（201） |
| POST | `/media/uploads/:id/abort` | 编辑 | `UploadIdParams` | 204 |
| PUT | `/media/uploads/:id/parts/:partNo` | 编辑（扩展端点保留） | `UploadIdParams & { partNo }` | `UploadPartResponse` |
| GET | `/media/:fileId/content` | 成员（同家庭） | `FileIdParams` | 二进制（见 §6.10） |
| GET | `/cdn/media/:fileId/content` | 公开（无会话） | `FileIdParams` | 二进制（公开能力 URL，见 §6.10） |

- 公开路由只接受展示类图片与已提交文件；`reference_source`、`import_csv`、`export_archive` 返回 404。私有路由保持成员鉴权与同家庭作用域。

- `CreateUploadRequest { fileName, mime, sizeBytes, sha256?, kind, referenceContext? }`；`kind` 只接受 `item_photo`/`avatar`/`cabinet_photo`/`room_cover`/`reference_source`；`reference_source` 必填 `referenceContext='model_generation'`。
- `CreateUploadResponse { uploadId, mode, maxBytes, expiresAt, contentUrl }`；`UploadContentResponse { uploadId, receivedBytes }`；`UploadStatusResponse { uploadId, status, receivedBytes, expiresAt }`。
- `CompleteUploadRequest { sha256 }` → `CompleteUploadResponse { fileId, kind, state, derivativeJobId, derivatives:{ displayFileId, thumbFileId, status } }`；派生任务为 `media.thumbnail`，完成前 `derivatives.status='queued'`，前端可先展示原图占位。
- `reference_source` 只接图片，≤100MB/张、每模型 ≤4 张；模型库生成 target 的 `spec.referenceFileIds` 只接受该 kind 的本家庭文件。GLB/OBJ/USDZ/PLY 等返回 415 `UNSUPPORTED_FORMAT`。
- 分片上传只在 `mode='api_resumable'` 时使用；`upload_parts` 记录每片哈希与大小，`complete` 校验全部片与整体哈希。当前客户端不渲染分片入口。

### 7.12 模型库（`models`）

模型库的聚合、事务、发行链、RuntimeProfile 切换与请求/响应完整语义以[模型库实现级详细设计](./model-library.md) §11 为唯一详细来源；本节只列端点组、模块归属与跨域约定，不重复字段与事务步骤。

**读端点**

| 方法 | 路径 | 权限 | 作用 |
|---|---|---|---|
| GET | `/models?scope=&q=&category=&tag=&cursor=&limit=` | 成员 | 系统目录或家庭目录：已发布、RuntimeProfile 当前、可视范围内的当前集；返回目录 ETag |
| GET | `/models/:modelId` | 可见成员 / 管理者 | 模型详情与当前 revision 摘要；草稿仅管理者可见 |
| GET | `/models/workbench?scope=&status=&cursor=&limit=` | 管理员（system + 本家庭）/ 家庭写成员（本家庭）；viewer 403 | 工作台模型列表：草稿/已发布、最近 target/run、待审 revision 数与当前指针；游标分页；聚合读内容哈希 ETag |
| GET | `/models/:modelId/revisions/:contentDigest` | 可见成员（当前 revision）/ 管理者 | revision manifest：IR、预览与证据资产、RuntimeProfile、测量、评价摘要；不含 Source |
| GET | `/models/:modelId/revisions?reviewStatus=&cursor=&limit=` | 管理者 | 工作台 revision 列表与审核当前状态 |
| GET | `/model-assets/:sha256` | 可见成员 / 管理者 / 管理员 | 内容寻址资产读取；immutable ETag |
| GET | `/cdn/model-assets/:sha256` | 公开（无会话） | 内容寻址资产读取；公开能力 URL，immutable ETag |
| GET | `/models/runs/:runId` | 管理者 | Run 状态与内容生产链只读视图；不含工作内容正文 |
| GET | `/models/:modelId/targets`、`GET /models/:modelId/references` | 管理者 | target 列表与删除前置引用清单 |
| GET | `/model-batches`、`GET /model-batches/:batchId` | 管理者 | 生产批次列表与详情 |

**工作台写端点**

| 方法 | 路径 | 权限 | 作用 |
|---|---|---|---|
| POST | `/models` | 管理员（系统）/ 家庭写成员（家庭） | 创建草稿模型；家庭作用域从会话取家庭 |
| PATCH | `/models/:modelId` | 管理者 | 修改公开元数据；立即生效并推进目录版本 |
| POST | `/models/:modelId/targets` | 管理者 | 创建生产目标（可带批次与物品上下文） |
| POST | `/models/:modelId/targets/:targetId/runs` | 管理者 | 启动生成运行；202 |
| POST | `/models/runs/:runId/continue`、`POST /models/runs/:runId/check` | 管理者 | 在同一 Run 内补充要求或重试未完成检查（内容链内部语义经端口透传） |
| POST | `/models/runs/:runId/cancel`、`POST /models/:modelId/targets/:targetId/cancel` | 管理者 | 取消运行或未启动目标 |
| POST | `/model-batches`、`POST /model-batches/:batchId/targets`、`POST /model-batches/:batchId/cancel` | 管理员 / 家庭写成员 | 批次创建、编组与取消 |
| POST | `/models/:modelId/revisions/:contentDigest/review` | 管理员（系统）/ 家庭写成员（家庭） | 审核当前 revision：`approved` / `rejected`；收束 target |
| POST | `/models/:modelId/publish` | 管理员（系统）/ 家庭写成员（家庭） | 把 approved、RuntimeProfile 当前、资产完整的 revision 设为当前指针 |
| POST | `/models/:modelId/preview-confirm` | 家庭写成员，仅家庭作用域 | 家庭预览确认：同一事务完成审核通过、设置当前指针与 target 关联物品绑定 |
| POST | `/models/:modelId/promote` | 管理员 | 家庭 → 系统原地提升 |
| DELETE | `/models/:modelId` | 管理员（系统）/ 家庭写成员（家庭） | 硬删除；有绑定或活跃 target/run 时 409 并返回引用清单 |

**环境级端点（管理员）**

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/admin/model-library/state`、`GET /admin/model-library/health` | 当前 RuntimeProfile、目录版本、当前发行摘要与只读健康计数 |
| POST | `/admin/model-library/releases/export` | 导出当前系统集发行物（manifest JSON 与 `manifestDigest`） |
| POST | `/admin/model-library/releases/import/package` | 整包上传发行物（octet-stream）：服务端解包校验并暂存全部资产，返回清单与摘要 |
| POST | `/admin/model-library/releases/import/preview` | 导入 dry-run：新增/更新/移除/冲突清单与计划摘要；0 写 |
| POST | `/admin/model-library/releases/import/apply` | 单事务全量替换系统当前集；目标有引用删除时整包失败；no-op 不写 |
| POST | `/admin/model-library/profile/preflight` | RuntimeProfile 升级 preflight：映射、缺口、计划摘要；0 写 |
| POST | `/admin/model-library/profile/cutover` | 原子切换当前 profile、当前指针与物品绑定；缺口或计划过期拒绝 |
| PUT | `/model-assets/:sha256` | 管理员上传导入暂存资产（内容寻址、幂等、校验摘要） |

**跨域约定**：

- 模型资产 DTO 的读取地址由服务端生成：配置 `CDN_BASE_URL` 时指向 `/cdn/model-assets/:sha256`，空值回落 `/model-assets/:sha256`；公开路由不校验会话与模型可见性，按 `sha256` 读取已提交内容寻址资产并拒绝 `export_archive`/`import_csv`/`reference_source`，私有路由保持可见性校验。导出归档与导入文件只走私有路由。
- 系统模型与家庭模型共用同一组 `/models` 端点与同一套状态机；差异只在执行者、作用域谓词与目录过滤，系统作用域的全部管理命令要求管理员。
- 家庭生成、预览确认与绑定是同一流程：普通成员创建家庭模型 → 创建 target → 启动 run → 内容链登记候选 revision → 成员读取 revision manifest 预览 → `preview-confirm` 在同一事务内批准、发布当前指针并绑定被生成物品。系统模型由管理员审核并发布，发布不迁移既有绑定。
- 目录是当前态查询，没有目录副本、发布历史、取消发布、下架、归档或恢复端点；模型删除是硬删除，`id` 不复用。
- 内容生产链执行沿用 `clay.*` 任务类型与内部工作内容/检查点语义（见[模型 Harness](./model-harness.md)）；模型库工作台 Run 是用户在模型库看到的执行状态，两者经模型库内容生产链端口关联，模型库不复制阶段明细。
- 模型库不写领域审计：管理操作只留结构化运行日志与指标；错误码见 §8 的 `MODEL_*` 组。

### 7.13 提醒与通知（`notify`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| GET | `/notify/notifications?state=&kind=&cursor=&limit=` | 成员 | `NotificationsQuery` | `NotificationListResponse` |
| POST | `/notify/notifications/:id/read` | 成员 | `NotificationIdParams` | `NotificationResponse` |
| POST | `/notify/notifications/:id/dismiss` | 成员 | `NotificationIdParams` | `NotificationResponse` |
| POST | `/notify/read-all` | 成员 | `EmptyRequest`（可缺省：无请求体或 `{}` 均接受） | `ReadAllResponse` |
| POST | `/notify/clear` | 成员 | `EmptyRequest`（可缺省：无请求体或 `{}` 均接受） | `ClearNotificationsResponse { deleted }` |
| GET | `/notify/reminders` | 成员 | `EmptyRequest` | `ReminderListResponse` |
| PATCH | `/notify/reminders/:id` | 管理 | `ReminderPatchRequest` | `ReminderResponse` |

- `Notification { id, kind, title, body, state, target, createdAt, readAt }`；`target` 基础字段 `{ type, id }`；任务类通知（`type='job'`，`id=jobId`）额外投影深链与按对象聚合字段：`runId`（生产 Run，`jobId ≠ runId`，用于 `?run=` 直达）、`jobType`（真实任务类型）、`modelId`/`objectType`/`objectName`（聚合对象身份与展示名）、`eventStatus`（任务终态）、`occurrences`（同对象未读任务通知数）。投影为读取时 JOIN `jobs`/`runs`/`models`，关联行被保留策略清理后字段回落 null；旧字段不变，新增字段可选。`NotificationListResponse { items, nextCursor, hasMore, unreadCount }`；`unreadCount` 与任务通知 `occurrences` 同口径（家庭可见 + 成员广播/本人 + 未读 + 成员静默过滤），不受分页影响；预览条数由客户端 `limit` 决定，与未读数分别展示并明示。
- `Reminder { id, type, enabled, lastRunAt, nextRunAt, updatedAt }`；`PATCH` 只切 `enabled`，阈值与窗口来自 `families.settings.inventory` 与 `families.settings.notifications`。
- 清空：`POST /notify/clear` 删除当前家庭中调用者可见的通知（家庭广播 + 直接发给本人），已读/未读/已忽略一视同仁；成员静默类型只影响展示，不改变清空边界。成功 200 返回删除数，重复清空返回 `deleted=0`；写审计 `notify.notifications.clear`（`entity_type=notification`，摘要只含 `deleted` 计数，不含通知内容）。
- 去重键：`dedupe_key = kind:targetId:windowIndex`。`windowIndex` 由 Worker 提醒扫描按家庭时区计算；`dismissed` 且未满 `dismissQuietDays`（默认 7 天）时固定为 dismiss 窗口桶，窗口内不重复生成；窗口到期或派生条件变化时用新的窗口索引重新生成，状态回到 `unread`。
- 当前产生并渲染 `low_stock`、`expiring`、`expired`、`inbox` 与 `system`；`borrow_due`、`seasonal` 是扩展值，当前不产生。徽标数量与首页 `GET /home/summary` 同口径。

### 7.14 任务（`jobs`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| GET | `/jobs/:id` | 成员（本家庭） | `JobIdParams` | `JobResponse` |
| GET | `/jobs/:id/events` | 成员（本家庭） | `JobIdParams` | SSE（§6.9） |
| POST | `/jobs/:id/cancel` | 成员（本家庭，写角色） | `JobIdParams` | `JobResponse` |

- `Job { id, type, status, stage, progress, message, runId, waitingHuman, runStatus, waitingReason, result, error, attempts, maxAttempts, cancelRequestedAt, createdAt, updatedAt, finishedAt }`。
- 取消：`queued` 立即置 `canceled`；`running` 由取消 API 写 `cancel_requested_at`，Worker 检查点检测后置 `canceled`；终态任务取消返回 409 `JOB_NOT_CANCELABLE`。
- 人工闸门在 Job/SSE 的暴露：`waitingHuman`、`runStatus`、`waitingReason`；`waiting_human` 时 job 可仍为 `running` 或 `done(result.waitingHuman=true)`，前端以 `job.waitingHuman` 判断闸门态，以 `runStatus` 区分等待/继续。
- 任务结果写入边界：`media.thumbnail` 写 `files`（派生资产）；`clay.*` 由内容生产链执行，起草完成时经模型库端口登记候选 revision（写 `model_revisions`）并推进 `model_runs`/`model_targets` 状态，评价证据写媒体资产；`export.family` 写 `export_jobs`/`files`；`search.*` 写 `item_search_index`；`notify.*` 写 `notifications`/`reminders`。Worker 只经模块 service 写业务表，不跨模块直写。

**任务 stage 词典**（`stage` 只用于展示，不参与状态判定）：

| 任务类型 | stage 取值 |
|---|---|
| `clay.generate` / `clay.continue` | `authoring` `validating` `compiling` `rendering` `reviewing` `drafting`（六阶段；评价阻断时停在 `reviewing` 并保留待修改/检查未完成） |
| `clay.render` | `loading` `rendering` `storing` |
| `clay.review` | `loading` `reviewing` `settling`（评价重试） |
| `media.thumbnail` | `decoding` `resizing` `encoding` |
| `search.index.item` | `loading` `tokenizing` `indexing` |
| `export.family` | `collecting` `packing` `finalizing` |
| `ai.storage_advice` | `context` `analyzing` `finalizing` |
| `notify.reminder.scan` | `scanning` `persisting` |

### 7.15 首页（`home`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| GET | `/home/summary` | 成员 | `EmptyRequest` | `HomeSummaryResponse` |

- `HomeSummaryResponse { recentItems[], counts, reminders[], notifications:{unreadCount}, ai:{enabled, memberAvailable, usedThisMonth, quota} }`。
- `counts` 含 `rooms/cabinets/items/inboxItems/inboxContainers/lowStock/expiring`；首页聚合与详情同口径：`inboxItems` 由位置派生，`lowStock/expiring` 由共享 `stockState` 派生，`recentItems` 按 `last_used_at`/`updated_at` 取最近 8 条。

---
### 7.16 管理台与运维（`admin`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| GET | `/admin/stats` | 管理 | `EmptyRequest` | `AdminStatsResponse` |
| GET | `/admin/ops/status` | 管理（owner/admin 只读） | `EmptyRequest` | `AdminOpsStatus`（缺失区块为 null + warnings） |
| POST | `/admin/ops/actions` | owner（固定低风险动作；同 action 排队/运行中 409；可选 `replayOf` 重放失败请求） | `AdminOpsActionRequest` | `AdminOpsAction`（202 已排队） |
| GET | `/admin/ops/actions/:requestId` | 管理（owner/admin 只读） | `AdminOpsActionParams` | `AdminOpsAction`（404 不存在） |
| GET | `/admin/items?sort=&filter=` | 管理 | `AdminItemsQuery` | `AdminItemsResponse` |
| POST | `/admin/items/bulk` | 管理 + 幂等 | `BulkItemsRequest` | `BulkItemsResponse` |
| POST | `/admin/items/exports` | 管理 + 幂等 | `AdminExportQuery` | `ExportJobResponse`（202） |
| GET | `/admin/jobs?status=&type=&typePrefix=clay.&cursor=&limit=` | 管理 | `AdminJobsQuery` | `AdminJobsResponse` |
| GET | `/admin/audit?action=&actionPrefix=&actorId=&entityType=&entityId=&result=&createdFrom=&createdTo=&cursor=&limit=` | 管理 | `AdminAuditQuery` | `AdminAuditResponse`（只读筛选；模型库命令不写审计） |
| GET | `/admin/model-library/state` | 管理 | `EmptyRequest` | 当前 RuntimeProfile、`catalogVersion`、`currentReleaseDigest` |
| GET | `/admin/model-library/health` | 管理 | `EmptyRequest` | 只读健康计数 |
| POST | `/admin/model-library/releases/export` | 管理 | `EmptyRequest` | 发行物 manifest 与 `manifestDigest` |
| POST | `/admin/model-library/releases/import/package` | 管理 | ZIP 字节流（`application/octet-stream`） | `ModelReleasePackageUploadResponse`（服务端解包校验并暂存全部资产） |
| POST | `/admin/model-library/releases/import/preview` | 管理 | `ReleaseImportRequest { manifest }` | `ReleasePlanView`（0 写） |
| POST | `/admin/model-library/releases/import/apply` | 管理 + 幂等 | `{manifest, planDigest}` | `{applied, manifestDigest}` |
| POST | `/admin/model-library/profile/preflight` | 管理 | `{targetProfile}` | `ProfilePlanView`（0 写） |
| POST | `/admin/model-library/profile/cutover` | 管理 + 幂等 | `{targetProfile, planDigest, revisionMappings}` | `{applied}` |
| PUT | `/model-assets/:sha256` | 管理 | 资产字节流（≤100MB） | 201/200 暂存资产摘要 |
| GET | `/admin/items/import/template` | 管理 | — | `ImportTemplateResponse`（列契约/样例/限制） |
| POST | `/admin/items/import/preview` | 管理 | `ImportPreviewRequest` | `ImportPreviewResponse`（列映射/字段错误/警告/内容哈希） |
| POST | `/admin/items/import/apply` | 管理 + 幂等 | `ImportApplyRequest` | `ImportApplyResponse`（逐行结果 + `batchId`） |
| POST | `/admin/items/import/:batchId/rollback` | 管理 + 幂等 | `ImportBatchParams` | `ImportRollbackResponse`（软删导入后未修改的物品） |
| PATCH | `/admin/users/:id/display-name` | owner | `AdminDisplayNamePatch` | `AdminUserResponse` |
| POST | `/admin/users/:id/suspend` | owner | `AdminUserStatusRequest` | `AdminUserStatusResponse`（吊销全部会话） |
| POST | `/admin/users/:id/resume` | owner | `AdminUserStatusRequest` | `AdminUserStatusResponse` |
| GET | `/admin/users/:id/security` | owner | — | `AdminMemberSecurityResponse`（会话/Passkey/恢复码治理事实） |
| DELETE | `/admin/users/:id/sessions/:sessionId` | owner | — | `AdminRevokeResponse`（幂等） |
| DELETE | `/admin/users/:id/sessions` | owner | — | `AdminRevokeResponse`（幂等） |
| DELETE | `/admin/users/:id/passkeys/:passkeyId` | owner | — | `AdminRevokeResponse`（幂等） |
| DELETE | `/admin/users/:id/recovery-codes` | owner | — | `AdminRevokeResponse`（幂等） |
| POST | `/admin/items/import/uploads` | 管理 + 幂等 | `AdminImportUploadRequest` | `AdminImportUploadResponse`（201） |
| GET | `/admin/items/import/uploads/:uploadId` | 管理 | `AdminImportUploadParams` | `AdminImportUploadStatusResponse` |
| PUT | `/admin/items/import/uploads/:uploadId/content` | 管理 | `text/csv` 字节流（≤100 MiB） | `AdminImportUploadCompleteResponse` |
| POST | `/admin/items/import/uploads/:uploadId/abort` | 管理 | `AdminImportUploadParams` | 上传已取消（幂等） |
| POST | `/admin/jobs/:id/retry` | 管理 + 幂等 | `AdminJobParams` | `Job`（dead → queued） |
| POST | `/admin/jobs/:id/cancel` | 管理 + 幂等 | `AdminJobParams` | `Job`（取消后的状态） |
| GET | `/admin/ops/storage` | 管理 | `EmptyRequest` | `StorageStatsResponse` |
| GET | `/healthz` | 公开 | — | 200 文本（进程存活） |
| GET | `/readyz` | 公开 | — | 200/503 文本（PG、迁移版本、媒体目录、jobs 可读） |

管理台 DTO 与查询语义：

- `AdminStatsResponse { counts, byCategory[], byRoom[], lowStock[], expiring[], model:{ published, drafts, pendingReview, staleProfile, unavailableRate }, storage:{ mediaBytes, fileCount, diskUsedRatio }, updatedAt }`；`unavailableRate` 表示精确内容不可用的模型比例，不使用占位模型；`counts` 与首页同口径。
- `AdminItemsQuery` 复用 `ItemsQuery` 并增加 `sort`、`lowOnly`、`filter=low|expiring|inbox`；`category` 兼容分类名/「父 / 子」路径文本（不再把中文按 uuid 过滤），精确筛选使用 `categoryId`/`tagId`；`roomId`/`cabinetId`/`status`/`favorite`/`borrowed` 与列表同口径参与 `total` 计数。`filter=low|expiring` 是库存风险读模型的快捷入口，优先于常规筛选，当前不与常规筛选取交集；`lowOnly=true` 等价 `filter=low`，二者同时出现以 `filter` 为准；`filter=inbox` 等价常规筛选 `inbox=1`，可与其它筛选取交集。
- `BulkItemsRequest { action:'move'|'status'|'delete'|'restore', itemIds[], payload }`；`BulkItemsResponse { requestId, total, succeeded, failed, items[] }`，逐行结果包含 `index/itemId/ok/code/message/version`，部分成功不吞行。
- `AdminJobsQuery` 的 `typePrefix` 必须以 `.` 结尾（如 `clay.`），否则 422；内容生产链执行任务使用 `typePrefix=clay.`，模型库工作台另行读取 `/models` 系列端点。
- `AdminAuditResponse` 条目含 `id/action/actorName/entityType/entityId/result/failureCode/summary/requestId/createdAt`；审计只读，死信重放不提供 HTTP 端点。
- `StorageStatsResponse { mediaBytes, fileCount, exportBytes, diskUsedRatio, mediaQuotaBytes }`；只读，不提供清理写操作。
- 管理台资源列表复用公开读端点：柜子 `GET /cabinets`、收纳盒 `GET /containers?cabinetId=`、成员 `GET /family/members`、商品 `GET /catalog/products`（第三方目录用 `scope=third_party_cache`）、模型目录 `GET /models`、模型工作台 `GET /models/workbench`；系统模型工作台与家庭模型共用 `/models` 系列端点，管理员另有 `/admin/model-library/*` 环境级端点。不设 `/admin/{resource}` 专用列表，避免第二套查询语义。管理台表格需要的 `total` 由 `GET /admin/items` 返回，其余列表用游标。
- CSV 导入采用「两段式上传 + 预览/应用」：`POST /admin/items/import/uploads` 声明文件名/大小/可选 sha256 并取得会话，`PUT …/content` 以 `text/csv` 字节流写入（单文件 ≤100 MiB、服务端以实际字节数与 SHA-256 裁决），成功后返回 `{ fileId, contentHash, sizeBytes }` 供既有 `ImportPreviewRequest`/`ImportApplyRequest` 使用；`GET …/uploads/:uploadId` 提供进度/失败恢复，`POST …/abort` 取消并清理暂存文件。文件登记为 `files.kind='import_csv'`、引用为 `file_refs.owner_type='import_upload'`，会话有 TTL 与每家庭并发上限；应用（`apply`）把批次行、逐行物品（含发码/标签/库存/事件/检索入队）、`item_import_batch_items`、计数汇总与审计放在**同一事务**内（逐行校验失败仍按行返回、不阻断其它行），任一行写入异常整批回滚，避免“批次已 applied 但部分物品已创建且不可续跑”的中断中间态；同一事务内消费上传会话并释放 `import_upload` owner 引用（文件无引用后由媒体 GC 宽限回收，批次行保留 `file_id` 审计）。商品目录合并与批量导入导出仍是扩展边界。
- 家庭数据导出与 CSV 导出都产生 `jobs` 任务；进度经同一 `GET /jobs/:id/events`；`GET /family/export/:exportJobId` 读取 `export_jobs` 状态与私有鉴权下载地址（过期后不再返回地址，物理文件由媒体 GC 回收）。

**运维中心**：

- `GET /admin/ops/status` 由 API 通过受控本机代理读取宿主 `ops status --write` 的脱敏投影，聚合备份/校验/演练、发布版本与 CDN 基址、CDN 证书、磁盘/定时器/最近构建与最近一键操作。另含可选只读字段（旧宿主/旧服务端缺省即忽略）：`backup.lastVerifyFailure/lastFailure/lastRestore/authority/history[]`、`certificate.message/mode`、`system.deploy/deployHistory[]/services[]/maintenance/doctor/cdn`、`actions.running[]`；服务端对 CDN 证书未知、备份校验失败、部署失败、服务健康非 ok、维护态与 CDN 校验失败统一写入 `warnings`，不允许把“未知”当作“正常”。API 不挂载宿主状态文件。代理不可用、状态过期或字段非法时，对应区块为 `null`，原因写入中文 `warnings`（≤20 条、每条 ≤200 字），不返回 500、不伪造成功，也不返回主机路径、密钥或备份凭据；`remoteDir` 为 OSS 对象 URI，`lastBackup.verified` 只在 OSS 上传与远端逐文件校验通过时为 `true`。
- `POST /admin/ops/actions` 的动作白名单固定为 `backup | verify | gc | cert-renew`，不接受任意命令或参数。发布、回滚、恢复、演练不提供 Web 端点，只允许 `ops` CLI。`POST` 在审计意图持久化且代理确认入队后返回 202 `AdminOpsAction(status='queued')`；审计使用 `admin.ops.action`（`entity_type=ops`、`entity_id=requestId`），`summary` 记录公开动作、宿主 operation、内部 `opsRequestId` 与可选 `replayOf`；审计失败不得提交。同 action 已排队或运行中返回 409 `CONFLICT`；代理不可用或无法确认入队返回 503 `NOT_READY`，不得报告成功。公开 HTTP 不要求 `Idempotency-Key`。
- `replayOf` 只允许引用已失败（`status='failed'`）且动作一致的原请求：服务端复用原动作、生成新的公开 `requestId` 与内部 `opreq_<UUID>`，原结果文件保留；原请求非失败返回 409，动作不一致或 `replayOf` 非 UUID 返回 422，原请求不存在返回 404。重放不改变宿主队列的幂等语义：同一内部 request id 重送仍返回原结果，不重复执行。
- host 操作队列：Web 动作分别映射 `backup.start/backup.verify/ops.gc/certificate.renew`（`certificate.renew` 只续期 CDN 证书）。API 生成 UUID，内部请求 ID 为 `opreq_<UUID>`，请求者映射为 `usr_<UUID>`；代理只接受 `{ schemaVersion:1, requestId, operation, requestedBy, requestedAt, parameters:{}, expiresAt }`，UTC 毫秒时间与不超过 600 秒的 TTL 由服务生成，同请求重送保持原时间和内容。宿主代理原子写入 root 私有队列（`queue/requests|results|logs` 由 `ops bootstrap` 维护，请求/结果文件 `0600`），由 `ops agent run` 校验并消费；请求、结果与状态不挂载到 API，API 只挂载控制代理运行目录并连接 `OPS_CONTROL_SOCKET`（默认 `/run/guiwei-ops/control.sock`，`0660`）。
- `GET /admin/ops/actions/:requestId` 由代理查询对应内部请求的结果、排队/运行状态或近期摘要；确证不存在才返回 404，代理故障返回 503。结果字段至少包含 `requestId/operation/action/status/requestedAt/startedAt/finishedAt/exitCode/message`；`operation` 是宿主白名单语义，`action` 是管理台公开枚举，两者由服务端映射。

**16 个管理台视图的服务端契约**：

| 视图 | 主要读取 | 主要动作 | 任务/SSE | 权限与边界 |
|---|---|---|---|---|
| 总览 `/` | `GET /admin/stats`、`GET /admin/items?filter=low`、`GET /admin/jobs` | — | 任务摘要 | 管理；不提供发布/恢复入口 |
| 物品 `/items` | `GET /admin/items`、`GET /items/:id`、`GET /items/:id/inventory`、`GET /items/:id/history` | `POST /items`、`PATCH /items/:id`、`PATCH /items/:id/model`、照片/库存/批次端点、`POST /admin/items/bulk` | — | 管理；逐行结果，容量不阻止 |
| 低库存 `/low-stock` | `GET /admin/items?filter=low`、`GET /admin/stats` | `POST /items/:id/inventory/restock`、`PATCH /items/:id/inventory` | — | 管理；低库存口径与首页同源 |
| 柜子 `/cabinets` | `GET /cabinets`、`GET /cabinets/:id`、`GET /cabinets/:id/scene`、`GET /cabinets/:id/revisions` | `POST/PATCH/DELETE /cabinets`、`POST /cabinets/:id/copy`、结构 validate/apply、`POST /cabinets/:id/restore` | — | 管理；柜内 3D 由场景 DTO 驱动 |
| 收纳盒 `/containers` | `GET /containers`、`GET /cells/:cellKey`、`GET /cells/:cellKey/containers` | `POST /cells/:cellKey/containers`、`PATCH /containers/:id`、placement/move/delete/restore/purge | — | 管理；容器嵌套最多一层 |
| 分类与标签 `/taxonomy` | `GET /categories`、`GET /tags` | `POST/PATCH/DELETE /categories`、`POST/PATCH/DELETE /tags` | — | 管理；系统分类只读，家庭分类可新建子类/改名/删除（子分类上移、物品变为未分类）；标签删除移除物品关联 |
| 借还 `/borrows` | `GET /borrows?status=active\|overdue\|returned\|all&cursor=&limit=` | `POST /items/:id/return`（幂等） | — | 管理；借出在客户端物品详情完成，管理台只做行内归还；同一物品最多一条未归还记录，无记录归还 409；逾期由服务端派生 |
| 商品目录 `/catalog` | `GET /catalog/products`（`scope=system\|family\|third_party_cache`） | `POST/PATCH/DELETE /catalog/family-products`、`DELETE /catalog/third-party-products/:id`（If-Match + 审计） | — | 管理；系统目录与第三方目录只读（第三方仅硬删除），家庭商品可创建/编辑/停用；删除后客户端失效 `QK.catalog.*`，下一次解析重新外呼 |
| 模型工作室 `/models` | `GET /models/workbench`、`GET /models`、`GET /models/:id`、`GET /models/:id/targets`、`GET /models/:id/revisions`、`GET /models/runs/:runId`、`GET /admin/jobs?typePrefix=clay.`、`GET /model-batches` | `POST /models`、`PATCH /models/:id`、`POST /models/:id/targets`、`POST /models/:id/targets/:targetId/runs`、`POST /models/runs/:runId/continue\|check\|cancel`、`POST /models/:id/revisions/:digest/review`、`POST /models/:id/publish`、`POST /models/:id/promote`、`DELETE /models/:id` | job + SSE | 管理；系统与家庭模型共用同一工作台与端点；发布是设置当前指针，`DELETE` 为硬删除并受引用守卫；导入导出与 Profile 切换使用 `/admin/model-library/*` |
| 导入导出 `/exchange` | `GET /jobs/:id`、`GET /family/export/:exportJobId`、`GET /admin/items` | `POST /family/export`、`POST /admin/items/exports`、`POST /admin/items/import/preview`、`POST /admin/items/import/apply` | job + SSE | 管理；CSV 上传与商品批量治理为扩展边界 |
| 成员 `/members` | `GET /family/members`、`GET /admin/users`、`GET /admin/users/:id/security`、`GET /auth/session` | `PATCH/DELETE /family/members/:id`、`PATCH /admin/users/:id/display-name`、`POST /admin/users/:id/suspend|resume`、会话/Passkey/恢复码吊销、邀请创建/撤销 | — | 管理；last owner 保护；停用即吊销全部会话 |
| 运维中心 `/ops/center` | `GET /admin/ops/status`、`GET /admin/ops/actions/:requestId` | `POST /admin/ops/actions`（backup/verify/gc/cert-renew） | 操作队列轮询 | owner 可发起固定动作；发布/回滚/恢复/演练只经 `ops` CLI |
| 任务 `/ops/jobs` | `GET /admin/jobs`、`GET /jobs/:id`、`GET /jobs/:id/events` | `POST /jobs/:id/cancel`、`POST /admin/jobs/:id/retry`（死信重试） | job + SSE | 管理；取消/重试为低风险操作，发布/恢复/回滚仍只经 CLI |
| 审计 `/ops/audit` | `GET /admin/audit` | — | — | 管理；只读 |
| 存储 `/ops/storage` | `GET /admin/ops/storage` | — | — | 管理；只读配额/文件数/磁盘水位 |
| 设置 `/settings` | `GET /auth/session`、`GET /auth/sessions`、`GET /me/preferences` | `POST /auth/sessions/revoke-all`、`DELETE /auth/sessions/:id` | — | 仅自己；密度/外观/减少动态是本地偏好，不产生服务端写 |

**问题中心边界**：

- 问题中心是设计契约，不是当前运行面的独立数据面：来源、类型、稳定指纹、状态与保留期的语义以[问题中心](../backend/problem-center.md)为唯一设计契约。
- 当前不新增独立问题表、API 或页面；问题由状态快照、审计记录、部署/备份/健康证据与受限结构化日志聚合为只读视图。管理台不提供问题页面，只提供只读状态/任务/存储页与固定低风险队列操作。
- 读取失败时显示“状态不可用”，不把空列表当作“没有问题”；问题详情不返回主机路径、密钥、完整堆栈或用户内容。

### 7.17 幂等与 If-Match 必填表

| 端点组 | Idempotency-Key | If-Match |
|---|:---:|:---:|
| `POST /items`、`/items/:id/move`、`/items/:id/split`、`/items/:id/borrow`、`/items/:id/return`、`/items/:id/photos`、`POST /items/:id/restore` | 必填 | move：必填；其余按资源版本可选 |
| `POST /items/:id/inventory/take`、`/restock`、`/adjust`、`/repack`、`POST/PATCH/DELETE /items/:id/lots` | 必填 | 必填（库存/物品 version） |
| `PUT /cabinets/:id/structure`、`POST /cabinets/:id/copy`、`DELETE /cabinets/:id` | 必填 | 结构：必填；copy：可选；delete：必填 |
| `POST /cells/:cellKey/containers`、`PATCH /cells/:cellKey/containers/order`、`POST /containers/:id/move` | 必填 | move：必填；order：可选；create：可选 |
| `PATCH /containers/:id/placement`、`DELETE /containers/:id` | 可选 | 必填 |
| `POST /auth/invite/:token/accept`、`POST /auth/recovery/change` | 必填 | 不需要 |
| `POST /family`（尚无家庭的已认证用户；客户端重试必须复用同一键） | 必填 | 不需要 |
| `POST /media/uploads/:id/complete` | 必填 | 不需要 |
| `POST /catalog/barcode/prepare` | 不使用（同图内容寻址复用） | 不需要 |
| `DELETE /catalog/third-party-products/:id` | 不使用 | 必填（商品 `version`） |
| `POST /ai/recognize`、`POST /ai/model-suggestion`、`POST /ai/search` | 不使用 | 不需要 |
| `POST /family/export`、`POST /admin/items/exports`、`POST /admin/items/bulk` | 必填 | 不需要 |
| `POST /family/ownership-transfer` | 必填 | 不需要 |
| `POST /models`、`POST /models/:modelId/targets`、`POST .../targets/:targetId/runs`、`POST /models/runs/:runId/continue\|check\|cancel`、`POST /model-batches*`、`POST /models/:modelId/revisions/:contentDigest/review` | 必填 | 不需要 |
| `PATCH /models/:modelId`、`DELETE /models/:modelId`、`POST /models/:modelId/publish`、`POST /models/:modelId/preview-confirm`、`POST /models/:modelId/promote` | 必填 | 必填（模型 `version`） |
| `POST /admin/model-library/releases/import/apply`、`POST /admin/model-library/profile/cutover` | 必填 | 不需要（使用 `planDigest`） |
| `POST /notify/read-all`、`POST /notify/clear` | 可选 | 不需要 |
| `PATCH /family`、`PATCH /rooms/:id`、`PATCH /cabinets/:id`、`PATCH /items/:id`、`PATCH /containers/:id` | 可选 | 必填 |
| 标签域 18 端点（发码/转移/退役/模板写/记录写） | 不使用 | 不使用 |

- 409 `CONFLICT` 响应必须带 `current`（资源摘要）与 `currentVersion`；428 表示缺少 `If-Match`。
- 冲突响应不自动合并；客户端提示刷新或重试；结构 apply 用幂等键优先于版本校验。
- 版本冲突错误码按端点：结构 apply 返回 409 `STRUCTURE_CONFLICT`，库存操作（take/restock/adjust/repack/lots）返回 409 `STOCK_CONFLICT`，其余版本化写返回 409 `CONFLICT`；均附 `current`/`currentVersion`。

### 7.18 客户端优先渲染（`render`）

| 方法 | 路径 | 权限 | 请求 | 响应 |
|---|---|---|---|---|
| GET | `/render-clients/config` | 成员 | `EmptyRequest` | `ClayRenderClientConfigResponse`（灰度开关、心跳/租约 TTL、上传上限、视图集） |
| GET | `/render-clients/versions` | 成员 | `EmptyRequest` | `ClayRenderVersionManifestResponse`（IR/kit/compiler/preset/viewset/renderer/three） |
| POST | `/render-clients/register` | 成员，20 次/分钟 | `ClayRenderClientRegisterRequest` | `ClayRenderClientRegisterResponse`；版本不一致 409 + `needReload` |
| POST | `/render-clients/:id/heartbeat` | 成员 | `ClayRenderHeartbeatRequest` | `ClayRenderHeartbeatResponse`（`revoke`/`needReload`/`canceledTaskIds`） |
| DELETE | `/render-clients/:id` | 成员 | `EmptyRequest` | `{ released: true }` |
| POST | `/render-jobs` | 管理，202，30 次/分钟 | `CreateRenderTaskRequest`（`modelId`/`revision`/`purpose`/`deadlineMs`） | `{ taskId, jobId, mode: 'client'\|'server' }`；无客户端/灰度关闭时 `mode=server` 并回退 `clay.render` |
| POST | `/render-jobs/claim` | 成员，120 次/分钟 | `ClayRenderClaimRequest` + `x-clay-render-client-id` | `ClayRenderClaimResponse`（可空任务；只含 IR，不含 Source） |
| POST | `/render-jobs/:id/release` | 成员 | `ClayRenderReleaseRequest`（`leaseToken` + 可选原因） | `{ released: true }` |
| POST | `/render-jobs/:id/cancel-ack` | 成员 | `EmptyRequest` + `x-clay-render-client-id` | `{ acknowledged: boolean }` |
| POST | `/render-jobs/:id/complete` | 成员，`application/octet-stream` | `u32 LE` 回执长度 + 回执 JSON + 图像字节；≤16 MiB | `ClayRenderCompleteResponse`（幂等；重复提交返回既有 manifest） |

- 任务状态机：`queued → claimed → validated` 为成功路径；`release` 回 `queued` 且不增加 attempts；租约到期/心跳丢失回 `queued` 或转 `server_fallback`；超过 `maxAttempts`（默认 10）或任务截止转 `server_fallback`；版本不匹配/被替换为 `canceled`。
- 默认截止：作者自检 30 秒、最终五视图 120 秒；心跳 TTL 30 秒、租约 TTL 120 秒；客户端空闲 10 秒、渲染中 3 秒心跳。配置键为 `CLAY_CLIENT_RENDER_ENABLED`、`CLAY_CLIENT_RENDER_KILL_SWITCH`、`CLAY_CLIENT_RENDER_FAMILIES`、`CLAY_CLIENT_RENDER_HEARTBEAT_TTL_MS`、`CLAY_CLIENT_RENDER_LEASE_TTL_MS`、`CLAY_CLIENT_RENDER_MODEL_DEADLINE_MS`、`CLAY_CLIENT_RENDER_AUTHORING_DEADLINE_MS`、`CLAY_CLIENT_RENDER_MAX_ATTEMPTS`、`CLAY_CLIENT_RENDER_SWEEP_MS`；全部默认关闭或取安全默认值。
- 完成上传只做结构校验：图像可解码、格式、数量、尺寸、视图集合、`irHash`/`renderKey`/版本与任务一致；不做像素级复算。`rendered_by` 记录 `client` 或 `server`，`fallback_reason` 记录回退原因；文件来源记为 `render_client`。
- 协调器细码（`CLAY_RENDER_CLIENT_DISABLED`、`CLAY_RENDER_CLIENT_NOT_FOUND`、`CLAY_RENDER_CLIENT_OFFLINE`、`CLAY_RENDER_CLIENT_BUSY`、`CLAY_RENDER_TASK_NOT_FOUND`、`CLAY_RENDER_TASK_CONFLICT`、`CLAY_RENDER_TASK_CANCELED`、`CLAY_RENDER_TASK_DEADLINE_EXCEEDED`、`CLAY_RENDER_LEASE_EXPIRED`、`CLAY_RENDER_LEASE_MISMATCH`、`CLAY_RENDER_VERSION_MISMATCH`、`CLAY_RENDER_UPLOAD_INVALID`）不是顶层错误码：API 映射为通用 Problem 码，细码放在 `errors[].message`，客户端按细码分支。
- 管理台没有渲染客户端页面、在线率指标或手动取消/重渲入口；运维只通过 API/数据库与审计证据核查。领取为 1.5 秒轮询，没有 SSE 端点。

---
## 8. 错误码注册表

> 所有 code 在 `packages/shared/src/error-codes.ts` 注册并进入 OpenAPI；未注册码不得上线。`detail` 为中文模板（可含 `{field}`/`{remaining}` 占位），前端按 `code` 映射文案 key `errors.<code>`。

| code | HTTP | 场景 / detail 模板 |
|---|---|---|
| `AUTH_REQUIRED` | 401 | 未登录；`请先登录` |
| `INVALID_CREDENTIALS` | 401 | 凭据错误（统一文案，不区分账号是否存在） |
| `AUTH_CHALLENGE_INVALID` | 401 | WebAuthn 挑战无效、过期或已用；`challengeState` 区分可重试与确定性失败 |
| `RECOVERY_CODE_INVALID` | 401 | 恢复码错误、已使用或旧码已过期 |
| `PAIR_INVALID` | 404 | 配对票据不存在、secret/用户码不匹配或已失效；统一文案不泄露存在性 |
| `PAIR_EXPIRED` | 410 | 配对票据已过期，需要在 PC 重新生成二维码 |
| `PAIR_DENIED` | 403 | 手机已拒绝该 PC 登录请求 |
| `PAIR_CONSUMED` | 409 | 配对票据已被消费，不能再次兑换会话 |
| `PAIR_STEPUP_REQUIRED` | 422 | 账号没有可用于扫码批准的 Passkey；需先设置 Passkey 或改用恢复码 |
| `SESSION_REVOKED` | 401 | 会话已吊销或过期；`会话已失效，请重新登录` |
| `FORBIDDEN` | 403 | 角色不足、只读成员写、AI 未授予或系统资源写保护 |
| `BOOTSTRAP_CLOSED` | 403 | 部署已有家庭后，无邀请注册被拒 |
| `NOT_FOUND` | 404 | 资源不存在、已删除或跨家庭（不泄露存在性） |
| `VALIDATION_FAILED` | 422 | 入参 schema 失败（含 `errors[{path,message}]`） |
| `PHOTO_LIMIT_EXCEEDED` | 422 | 物品照片合计超过 10 张（含主图） |
| `INVALID_CURSOR` | 400 | 游标损坏或与筛选不匹配 |
| `PRECONDITION_REQUIRED` | 428 | 版本化写缺少 `If-Match` |
| `CONFLICT` | 409 | 版本过期（附 `current`/`currentVersion`）或整组重排的集合不一致 |
| `IDEMPOTENCY_KEY_REUSED` | 409 | 同幂等键不同请求体 |
| `FAMILY_EXISTS` | 409 | 已属家庭再创建家庭 |
| `LAST_OWNER_REQUIRED` | 409 | 移除或降级最后一个 owner |
| `FAMILY_DELETION_PENDING` | 409 | 家庭处于注销冷静期，禁止写操作 |
| `INVITE_INVALID` | 410 | 邀请过期、用尽或撤销（`detail` 说明原因） |
| `STRUCTURE_INVALID` | 422 | 结构 JSON 非法（含字段路径与错误码） |
| `STRUCTURE_TOO_LARGE` | 422 | 行或格位超出规模上限 |
| `STRUCTURE_ID_INVALID` | 422 | 分区/行 id 非法、重复或复用 |
| `STRUCTURE_CONFLICT` | 409 | 结构版本冲突（`CONFLICT` 的领域子码） |
| `ROOM_NOT_EMPTY` | 409 | 房间仍有柜子；提示先移动或删除柜子，不静默级联 |
| `MIGRATION_FAILED` | 422 | 结构迁移执行异常（事务已回滚） |
| `PLACEMENT_INVALID` | 422 | 叠放坐标非法（层不连续、units 越界、无支撑） |
| `STACK_CONFLICT` | 409 | 叠放整组重排 ids 与当前集合不一致 |
| `LOCATION_INVALID` | 422 | 目标位置非法（跨柜、跨家庭、容器深度超限） |
| `CONTAINER_DEPTH_EXCEEDED` | 422 | 容器嵌套超过一层 |
| `ITEM_NOT_SPLITTABLE` | 422 | 库存型物品或数量不足不可拆分 |
| `QUANTITY_MANAGED_BY_INVENTORY` | 422 | 库存型物品禁止直接改 quantity |
| `INVENTORY_NOT_ENABLED` | 422 | 物品无库存能力却调用库存操作 |
| `STOCK_INSUFFICIENT` | 409 | 超量取用（附 `remaining`/`requested`，不扣减） |
| `STOCK_CONFLICT` | 409 | 并发库存冲突（附当前值） |
| `UNIT_CHAIN_INVALID` | 422 | 计量链或换算因子非法 |
| `LOT_STATE_INVALID` | 422 | 批次数量、有效期或归零删除非法 |
| `PRODUCT_BARCODE_EXISTS` | 409 | 同条码已有家庭商品 |
| `BARCODE_INVALID` | 422 | 条码格式非法 |
| `BARCODE_CHECKSUM_FAILED` | 422 | 校验位失败 |
| `BARCODE_SYMBOLOGY_UNSUPPORTED` | 422 | 不支持的条码制式 |
| `UNSUPPORTED_FORMAT` | 415 | 上传格式或魔数不在白名单（含 HEIC/HEIF、GLB 等当前不支持的格式） |
| `PAYLOAD_TOO_LARGE` | 413 | 请求体或文件超限 |
| `UPLOAD_STATE_INVALID` | 409 | 上传会话状态不允许该操作（含重复 complete） |
| `STORAGE_FULL` | 507 | 磁盘水位超限，拒绝写入 |
| `RATE_LIMITED` | 429 | 限流（带 `retryAfter`） |
| `QUOTA_EXCEEDED` | 429 | AI 或存储配额耗尽（带配额上下文与 `retryAfter`） |
| `AI_UNAVAILABLE` | 503 | AI 关闭、未配置、Provider 失败、超时、内容拒绝或输出非法；`detail` 区分阶段，不泄露密钥 |
| `MODEL_VALIDATION_FAILED` | 422 | Clay Source/IR schema、引用或预算校验失败 |
| `MODEL_GENERATION_FAILED` | 422 | 模型生成任务失败（SSE error 或任务错误体） |
| `MODEL_BUDGET_EXCEEDED` | 429 | 当前模型 Run 或模型配额预算耗尽；工作数据已终止并清理 |
| `MODEL_REFERENCE_UNSUPPORTED` | 415 | 参考输入格式不受支持（当前只接图片） |
| `MODEL_SCOPE_INVALID` | 422 | 作用域与家庭不匹配；家庭作用域执行系统专属命令或反向使用 |
| `MODEL_TARGET_CONFLICT` | 409 | 同模型已有未终结 target；target 已有 run；target 状态不允许启动 |
| `MODEL_RUN_NOT_CANCELABLE` | 409 | Run 已 `succeeded`/`failed`，不可取消 |
| `MODEL_REVIEW_CONFLICT` | 409 | 审核期望状态不匹配或并发审核后到者 |
| `MODEL_REVISION_NOT_PUBLISHABLE` | 409 | 发布门禁不满足：非本模型、未 approved、RuntimeProfile 非当前值、资产不完整 |
| `MODEL_NOT_PROMOTABLE` | 409 | 已是系统作用域或缺少满足条件的 approved 当前 profile revision |
| `MODEL_IN_USE` | 409 | 硬删除命中引用；Problem 附绑定数、未终结 target/run 数 |
| `MODEL_ASSET_INVALID` | 422 | 资产摘要/大小/校验不一致或 revision 资产缺失 |
| `MODEL_PROFILE_PREFLIGHT_GAP` | 422 | cutover 缺少映射或映射目标不满足 approved/当前 profile |
| `MODEL_PROFILE_PLAN_STALE` | 409 | cutover 计划摘要与当前状态不一致 |
| `MODEL_RELEASE_INVALID` | 422 | 发行物格式版本、manifest 摘要、结构或资产校验失败 |
| `MODEL_RELEASE_CONFLICT` | 409 | 作用域冲突、被引用删除或目标存活工作台；附冲突清单 |
| `MODEL_RELEASE_PLAN_STALE` | 409 | apply 前目标状态变化，计划摘要不一致 |
| `MODEL_RELEASE_LOCKED` | 409 | 全局模型库写锁被其他导入/切换占用 |
| `JOB_NOT_CANCELABLE` | 409 | 任务已终态，不可取消 |
| `CATALOG_UNAVAILABLE` | 503 | 非条码解析路径的第三方目录不可用；条码解析与扫码弹窗固定返回 200 `status=unavailable`，不占用该码，也不触发自动重查 |
| `NOT_READY` | 503 | 启动或迁移未完成（`/readyz` 与写接口短暂出现） |
| `INTERNAL` | 500 | 未预期错误（不含堆栈，含 `requestId`） |

**AI 失败分类**：`runs.error` 与 `jobs.last_error` 使用共享 `AI_FAILURE_CODES` 分类（配置关闭、权限、配额、限流、Provider 超时/错误/拒绝、schema 非法、工具失败、校验/编译/渲染失败、审查拒绝、修订超限、闸门超时、发布冲突、确定性失败、预算耗尽、取消）。分类不是公开 HTTP 错误码；需要 Problem 时映射到本表已注册码（`AI_UNAVAILABLE`、`FORBIDDEN`、`QUOTA_EXCEEDED`、`RATE_LIMITED`、`VALIDATION_FAILED`、`MODEL_VALIDATION_FAILED`、`MODEL_GENERATION_FAILED`、`MODEL_BUDGET_EXCEEDED`）。作者输出预算耗尽（`finishReason=length`）另以 `AUTHOR_OUTPUT_TRUNCATED` 诊断码写入 Run/Job 错误摘要并保留 output/max/attempts 证据，公开 HTTP 映射仍按 `MODEL_GENERATION_FAILED` 语义。

**警告码（200/202 响应内 `warnings[]`，不是错误）**：以共享 `WARNING_CODES` 为唯一来源，当前含 `CAPACITY_CHANGE`、`STACK_STABILITY`、`READABILITY`、`CATALOG_DEGRADED`、`AI_DEGRADED` 与标签渲染类 `LABEL_TEXT_TRUNCATED`/`LABEL_TEXT_HIDDEN`/`LABEL_FONT_TOO_SMALL`/`LABEL_FAMILY_NAME_VISIBLE`。警告不触发回滚，也不改变写入结果。模型内容不可用不使用警告或替代内容，直接返回稳定不可用状态。前端按警告码的作用域决定展示位置（标签/柜体/模型类在对应功能区行内提示，只有跨功能区低风险服务降级允许全局轻提示，未知码不展示）；作用域见 [frontend.md](./frontend.md) §9.1。

共享 schema 如仍保留历史回退或 AI 降级警告码，只用于解析旧响应；当前运行面不得产生，命中时应视为实现缺陷。

**兼容模式词典（只用于明确标注的非 AI 结果或扩展能力）**：`hybrid`、`keyword`、`fuzzy`、`empty`（检索）；`draft`（AI 草稿）；`hit`、`miss`、`unavailable`（目录解析）；`exact`、`unavailable`（模型解析）。`disabled`、`degraded`、`fallback` 等历史值如仍存在于共享 schema，只用于解析旧响应，不产生当前运行时语义。

---

## 9. 不变量与契约测试

| 编号 | 契约 | 测试方式 |
|---|---|---|
| CT-01 | 每个端点请求/响应都能用共享 schema 解析；未知字段 422 | 契约测试遍历路由 |
| CT-02 | Problem+JSON 所有错误路径含 `code/requestId`；未注册码失败 | 错误注入 + 注册表断言 |
| CT-03 | 幂等重放返回首次结果且无重复副作用；同键异体 409 | 集成测试 |
| CT-04 | If-Match 缺失 428、过期 409（含 current/currentVersion） | 契约测试 |
| CT-05 | 容量只展示：全部写路径在 `used > capacity` 时仍 2xx，无容量错误码 | 集成负向测试 |
| CT-06 | 位置唯一、待归位派生、结构迁移物品总数守恒 | 集成/属性测试 |
| CT-07 | 库存不变量：`0≤remaining≤total`、批次汇总、流水只追加、并发不超取 | 并发测试 |
| CT-08 | 批次/有效期/低库存派生口径与共享函数一致 | golden 测试 |
| CT-09 | 模型发布指针只由 `models.current_revision_digest` 表达；发布与家庭预览确认前校验 approved、RuntimeProfile 当前、资产完整；系统作用域仅管理员审核发布 | 状态机测试 + 权限测试 |
| CT-10 | 物品绑定与 manifest 指向存在的精确 revision；内容不可用时返回不可用状态，不替换为其他 revision 或占位内容 | 集成测试 |
| CT-11 | 角色矩阵（owner/admin/editor/viewer）× 全部写端点；viewer 403、跨家庭 404 | 权限矩阵测试 |
| CT-12 | 目录关闭、配额耗尽、AI 不可用分别走明确错误（429/403/503）；运行时 AI 不返回 200 降级；失败不阻塞普通录入 | 失败注入测试 |
| CT-13 | 上传会话状态机、哈希校验、秒传、配额与 GC | 集成测试 |
| CT-14 | SSE 事件仅 progress/done/error；Last-Event-ID 续传；终态关闭 | 契约测试 |
| CT-15 | 游标分页与筛选组合稳定；非法游标 400 | 属性测试 |
| CT-16 | 图片 URL 同源鉴权、ETag/缓存头正确、跨家庭 404 | 契约/安全测试 |
| CT-17 | 家庭设置 schema 兼容迁移：缺省键取默认值；未知键拒绝 | schema 测试 |
| CT-18 | 任务/Run 状态机非法迁移被拒绝；`runs.kind=runtime` 不写 `run_steps` | 状态机测试 |
| CT-19 | 模型工作台：同模型至多一个未终结 target、每个 target 至多一个 run（0..1）；失败与取消不产生 revision；只有登记候选后 target 进入 `review_pending`；重试是新建 target 与 run | 状态机/集成测试 |
| CT-20 | 家庭预览确认在同一事务内批准 revision、设置当前指针并切换被生成物品绑定；系统发布不迁移既有绑定；任一失败整体回滚 | 集成测试 |
| CT-21 | 问题中心无独立表、端点或页面；管理台只读状态/任务/存储与固定低风险队列 | schema/路由/权限测试 |
| CT-22 | 家庭 → 系统提升不换 `id`、revision、当前指针与绑定；只能由管理员执行；系统 → 家庭被拒绝 | 集成/权限测试 |
| CT-23 | 硬删除前置为零绑定、零活跃 target/run；有引用 409 并返回清单；删除后目录版本递增、行消失、`id` 不复用 | 并发/副作用测试 |
| CT-24 | 目录是当前态查询：发布、元数据、提升、删除、导入与 profile 变化推进 `catalog_version`，ETag 条件请求返回 304；无按目录版本读取先前结果的端点 | 契约/缓存测试 |
| CT-25 | 发行物双向全量替换：dry-run 0 写、冲突整包失败、后端有引用删除整包失败、no-op 不写、目标家庭作用域不被触碰 | round-trip/集成测试 |
| CT-26 | RuntimeProfile preflight 缺口阻塞；cutover 单事务完成当前值、当前指针与绑定迁移，计划过期 409，失败整体回滚 | 事务/并发测试 |
| CT-27 | 模型库权限：普通成员管理本家庭家庭模型并绑定；系统作用域写与管理命令 403；跨家庭 404；模型库命令不写审计 | 权限矩阵测试 |
| CT-28 | 条码解析一次逻辑查询最多 2 次 HTTP：仅网络/超时/5xx 重试 1 次，429/4xx 不重试；正缓存命中且源图新鲜时 0 外呼；失败不自动重查、不写负缓存；未收录负缓存 7 天；正缓存永久且整条覆盖 | 外呼计数/缓存集成测试 |
| CT-29 | 商品图 prepare 只读永久缓存、不调用 ShowAPI；SSRF/私网/重定向/超时/大小/MIME/魔数/SVG 拒绝生效；失败返回无图且不阻塞；商品图排在照片最后并计入 10 张上限 | 安全与集成测试 |
| CT-30 | 第三方目录删除仅限 `third_party_cache`，admin + If-Match + 审计；硬删商品与条码、清负缓存；删除后下次解析重新外呼；已建物品与家庭商品不受影响 | 权限/事务/副作用测试 |
| CT-31 | AddItem 草稿合并：名称阈值、分类/颜色 AI 优先、尺寸 API 有效优先、品牌/厂家/包装 API、规格按 label、标签并集、描述仅 API、低置信回退、已编辑字段不覆盖；用户侧无来源/冲突字段 | 纯函数 golden 测试 |
| CT-32 | `item.model.find` 输入输出与索引约束；≤3 轮/4 次/8 秒；至少 1 次工具才自动绑定；同名去重系统优先；`POST /ai/model-suggestion` 空建议稳定 reason、失败 Problem、配额记 `add_item`；自动绑定仅 AI 新建、失败不回滚物品、手动新建不触发 | 工具/契约/集成测试 |

---

## 10. 边界与扩展

| 能力 | 当前边界与扩展条件 |
|---|---|
| 上传分片/断点续传、预签名上传 | 当前只实现 `api_stream`；DTO 与表结构预留 `mode`，启用前补齐客户端状态机、清理与配额规则 |
| GLB/OBJ/USDZ/PLY 与扫描参考 | 当前拒绝并返回 415 `UNSUPPORTED_FORMAT`；模型形态只由 15 类基础形状与组合表达 |
| 商品目录合并、批量导入导出 | 端点契约保留，管理台当前不渲染入口；启用前补齐权限、审计与逐行结果语义 |
| 第三方目录编辑、版本历史与后台补录 | 不提供：第三方缓存只读 + 硬删除；正缓存永久单行覆盖，无版本历史、无后台补录或预取任务；删除后下一次解析重新外呼 |
| 药品条码 | 不接入 ShowAPI 66-24 或其它药品条码能力；商品条码只使用 66-22 |
| CSV 导入预览/应用 | 端点保留，当前在导入导出视图消费；真实 API 不提供 CSV 文件上传端点，`fileId` 与 `sha256` 由运维/CLI 预置 |
| 借出/归还 | 端点、service 与事务保留，当前客户端不渲染入口；`lent` 只读展示 |
| 家庭注销/数据删除 | 端点与冷静期契约保留，当前客户端不渲染入口；冷静期内写操作被拒绝 |
| AI 补全、收纳建议、语音 | 端点契约保留，当前客户端不渲染入口；启用前补齐失败路径、配额、隐私与测试 |
| 柜子彻底删除/清空回收站 | 扩展边界，当前不渲染入口；物理清理必须经引用检查与审计 |
| 访客只读分享、多家庭切换、儿童模式、Web Push、Web ops 账号 | 当前不做；启用前重新评估权限、数据隔离与运维边界 |
| 模型渲染派生缓存 | 当前不持久化到服务端存储；客户端只做内存缓存，按内容/实例/渲染版本复用 |
| 系统模型审核发布入口 | 只由管理员在模型库工作台执行；不存在 Web 之外的离线审批、发布或快照入口 |
| revision 历史选择与回滚 | 不提供；revision 只增不改，内容不可用时重新发布修正后的 revision 或重新绑定可用模型 |
| 手工 Source/IR/几何编辑 | 不提供；用户通过文字与图片影响生成 |
| 独立几何引擎、Geometry Kernel、Manifold、WASM、CSG、布尔/扫掠/放样 | 不引入；新增形态走基础形状准入 |
| 问题中心独立存储/API/页面 | 当前不做；只保留设计契约与只读聚合边界 |
| 模型库发布记录、目录副本、发行记录、领域审计 | 不提供；发布状态是当前指针，目录是当前态投影，发行物是传输文件，管理操作只留运行日志与指标 |
| 模型下架、归档、恢复、取消发布 | 不提供；已发布且有绑定的模型只能发布修正后的 revision，或先解绑再硬删除 |
| PG 低版本 | 最低 PG ≥15（`NULLS NOT DISTINCT` 唯一索引语义）；部署与 CI 统一 PG 17 |

---

## 11. 相关文档

- 数据库语义与不变量：[领域模型](../backend/domain-model.md)、[持久化](../backend/persistence.md)
- 数据库结构、不变量检查与迁移检查：[生成字典](../backend/schema.generated.md)、[数据库架构原则](../backend/database-principles.md)、[数据库不变量](../backend/database-invariants.md)、[迁移检查单](../backend/migration-checklist.md)
- 模块 service、UoW、锁顺序、Worker、迁移：[后端实现](./backend.md)
- 模型库与 AI：[模型库实现级详细设计](./model-library.md)、[模型与 AI](./model-and-ai.md)、[模型系统](../backend/model-system.md)、[模型格式](../backend/model-format.md)、[模型生成](../backend/model-generation.md)、[模型评价](../backend/model-evaluation.md)、[模型管理](../backend/model-management.md)
- 前端消费与 UI 映射：[前端实现](./frontend.md)、[UI 契约矩阵](./ui-contract-matrix.md)、[管理台实现](./admin-console.md)
- 认证与会话概念：[认证与安全](../backend/auth-and-security.md)
- 任务与 Run 概念：[任务与事件](../backend/jobs-and-events.md)
- 媒体与模型概念：[媒体与模型](../backend/media-and-models.md)
- 问题中心设计契约：[问题中心](../backend/problem-center.md)
- 运维与交付：[运维与交付](../operations/README.md)、[宿主控制面](../operations/control-plane-design.md)、[部署设计](../operations/deployment-design.md)、[恢复与可观测](../operations/recovery-observability-design.md)
- 需求：[需求分析](../requirements-analysis.md)、[后端开发需求](../backend/requirements.md)；历史决策登记见[架构决策登记](../decisions.md)

### 7.19 标签与码（`labels`）

> 契约唯一来源：共享 `schemas/codes.ts`、`schemas/labels.ts` 与 `openapi/endpoints-labels.ts`；错误码见 §8（15 个标签域错误码 + 4 个警告码）。以下只列实现必须遵守的语义。

| 方法 | 路径 | 权限 | 请求要点 | 响应/语义 |
|---|---|---|---|---|
| POST | `/codes` | 编辑 | `{entityType,entityId}` | 201 `CodeView`；为无码实体补发并绑定；已有开放绑定 409 `CODE_ALREADY_BOUND`；序列耗尽 409 `CODE_SPACE_EXHAUSTED`；非幂等 |
| POST | `/codes/resolve` | 成员 | `{raw}` 或 `{code}`（二选一） | 200 `CodeResolveResponse`（hit/target_deleted/retired/unknown）；扫码 120/分、手输 20/分；只读 0 写、不记录原文 |
| GET | `/codes` | 成员 | `entityType? entityId? printState? contentUpdated? roomId? cabinetId? q? cursor? limit?` | 200 `CursorPage<LabelEntityView>`（实体口径，`code` 可空；排序 `created_at DESC,id DESC`；不带 total） |
| GET | `/codes/summary` | 成员 | `entityType? roomId? cabinetId?` | 200 `CodesSummaryView`（实体口径分桶和=total；`contentUpdated` 叠加；码口径 active/retired） |
| GET | `/codes/:id` | 成员 | path uuid | 200 `CodeDetailView`（绑定历史 + 最近 20 条导出/分享 + 当前模板摘要）；跨家庭/不存在 404 `CODE_NOT_FOUND` |
| POST | `/codes/:id/transfer` | 编辑 | `{entityType,entityId}` | 200 `TransferCodeResponse`（含 `replaced`）；单事务：关旧绑定（transferred）→ 开新绑定 → 目标旧码 retired(replaced_by_transfer)；目标已绑本码 200 幂等；码已退役 409 `CODE_RETIRED`；类型不符 422 `CODE_TYPE_MISMATCH` |
| POST | `/codes/:id/retire` | 编辑 | `{reason: label_lost\|label_damaged\|manual}` | 200 `CodeView`；终态；重复退役 200 幂等且不重复审计；API 拒绝 `entity_purged`/`replaced_by_transfer`（422） |
| GET | `/label-templates` | 成员 | `kind?` | 200 系统 4 套（每 kind 的 40×30 与 60×40）+ 家庭模板（含 `isDefault/system`） |
| POST | `/label-templates` | 编辑 | `{kind,name?,spec?,copyFromId?}` | 201；`spec`/`copyFromId` 至少一个；复制自动加「副本/N」；名称家庭内唯一 422 |
| PATCH | `/label-templates/:id` | 编辑 | `{name?,spec?}` | 200；原地编辑、`kind` 不可改；系统模板 403 |
| DELETE | `/label-templates/:id` | 编辑 | — | 204；默认模板删除后该 kind 回退系统内置；重复删除 404 |
| POST | `/label-templates/:id/default` | 编辑 | — | 200；同事务清旧默认；系统模板 403；幂等 |
| POST | `/label-templates/preview` | 编辑 | `{spec?,templateId?,kind?,sampleCodeId?,locationPrint?}` | 200 `LabelPreviewResponse`（dataURL+warnings+previewKey，`previewKey` 不含 media）；`sampleCodeId` 缺省时忽略 `locationPrint` 并沿用示例字段；422 聚合阻断；**0 写**；120/分 |
| GET | `/label-renders/:codeId/png` | 编辑 | `templateId? scale=1\|2`（默认 2）`locationPrint?` | 200 `image/png` + `X-Label-*`/no-store；2× 原生重绘；纯读；60/分 |
| GET | `/label-renders/:codeId/pdf` | 编辑 | `templateId? locationPrint?` | 200 `application/pdf`（页面=模板物理尺寸）；纯读；60/分 |
| POST | `/label-renders/batch-pdf` | 编辑 | `{codeIds[1..100],templateId?,dryRun?,locationPrint?}` | dryRun：200 `BatchPreflightResponse`（`printable/needsAdjust/skipped`，优先级 skipped>needsAdjust>printable，counts 和=去重数）；非 dryRun：200 多页 PDF（按请求顺序）+ 批量 `X-Label-Render-Key`；任一不可打印 422 聚合不产出；**0 写**；10/分 |
| GET | `/label-prints` | 成员 | `codeId? entityType? entityId? action? range=today\|7d\|all cursor? limit?` | 200 `CursorPage<LabelPrintView>`（默认只列 exported/shared；含快照与 `canReprint/disabledReason`；返回 total；家庭时区自然日） |
| POST | `/label-prints` | 编辑 | `{action,variant?,templateId?,locationPrint?,items?[{codeId,renderKey}],codeIds?,renderKey?}` | 201 `{items}`；stuck 幂等命中 200；非 stuck 按同一 `locationPrint`（缺省 auto）重算当前 spec/fields 与 renderKey，不一致 409 `LABEL_RENDER_KEY_STALE`；`stuck` 不使用位置模式并克隆最近导出记录（无导出 422 `LABEL_EXPORT_REQUIRED`）；单事务逐码写入；60/分 |

- 渲染/预览/批量**一律纯读**；记录唯一写入口是 `POST /label-prints`，在真实动作（下载/分享 resolve/确认贴好）成功后调用；分享取消 0 记录。单件标签 Sheet 打开即后台预生成当前模板与位置模式的 PDF（0 写），单击「打印标签」在同一用户手势内调用系统分享，成功后写 `shared + label_pdf`；浏览器明确不支持分享文件时降级下载同一 PDF 并写 `exported + label_pdf`，其它分享失败不写记录、不降级为下载。
- 位置打印请求参数缺省为 `auto`。预览、单件 PNG/PDF、批量预检/生成与打印记录重算必须使用同一 `locationPrint` 派生字段快照；`renderKey`/批量键由字段快照派生，因此模式变化会改变键。批量预检缓存以「选择集合 + 模板 + 位置模式」为键；标签 Sheet 切换模板或位置模式立即作废旧 PDF 并重新预生成，批量页切换模式清空预检与已准备字节；分享/记录沿用生成该字节时的模式快照。
- 预览响应 `previewDataUrl` 固定为 `png_2x`（406dpi）原生渲染结果，浏览器按纸面比例平滑缩放；`widthDots/heightDots` 仍为模板逻辑尺寸，`qrBoxDots` 随模板尺寸（40×30 为 123、60×40 为 205）。单件标签 Sheet 只使用 `label_pdf`；批量页 PDF 与 PNG/照片路径仍分别使用 `batch_pdf` 与 `png_2x`，1× 1-bit 203dpi 原生变体保持不变。
- 动作→变体矩阵：`exported` 逐码接受 `png_1x`/`png_2x`/`label_pdf`、批量接受 `batch_pdf`；`shared` 逐码接受 `png_2x`/`label_pdf`、批量接受 `batch_pdf`；`stuck` 不接受变体。其它组合 422 `VALIDATION_FAILED`，不写记录。
- 渲染响应头：`Content-Disposition`（ASCII 文件名）、`Cache-Control: private, no-store`、`X-Label-Code/Variant/Width-Dots/Height-Dots/Render-Key`、`X-Request-Id`；记录写响应含 `X-Request-Id`。
- 分页游标 `base64url(JSON {k:[createdAt],id})`，记录 keyset 使用数据库微秒精度时间文本；非法游标 400 `INVALID_CURSOR`。
