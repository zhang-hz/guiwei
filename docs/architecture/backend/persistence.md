# 持久化（Persistence）

> 本文描述归位 GUIWEI 的 PostgreSQL 数据设计**原则、表清单与生命周期**。逐列 DDL、约束与索引的唯一详细来源是迁移文件 `packages/backend/migrations/` 与[生成字典](./schema.generated.md)；数据约束语义与端点见[数据与接口契约](../implementation/data-and-api.md) §7；事务边界、锁顺序与超时见[后端实现](../implementation/backend.md) §6。实体语义见[领域模型](./domain-model.md)。本文不复制 DDL，避免同一事实出现两份。结构变更执行见[迁移检查单](./migration-checklist.md)。

## 1. 目的与范围

| 本文负责 | 本文不负责（见） |
|----------|------------------|
| 数据库选取、命名/类型/JSONB/软删/版本/租户约定 | 逐列类型、默认值、CHECK、FK、索引（[生成字典](./schema.generated.md)与迁移文件） |
| 表清单与模块数据所有权地图 | 模块 service 与事务编排（[后端实现](../implementation/backend.md) §4–§6） |
| 不变量、查询模式与索引原则 | 检索索引管线（[检索与 AI](./search-and-ai.md)） |
| 多租户与 RLS 结论 | 备份 runbook 与告警（[可观测与运维](./observability-and-ops.md)） |
| 保留/清理/容量估算与迁移原则 | 迁移文件与检查单（[迁移检查单](./migration-checklist.md)） |

**技术选型**：PostgreSQL 17（ADR-103）；扩展 `citext`、`pg_trgm`，语义检索启用时可选 `vector`；数据库是唯一系统记录，任务、Run、会话、审计、检索索引同库。

## 2. 全局约定

| 项 | 约定 |
|----|------|
| 版本前提 | PostgreSQL 17（最低 PG ≥15：唯一索引 `NULLS NOT DISTINCT` 语义用于可空列唯一约束） |
| 主键 | `uuid`，应用侧生成 UUIDv7（时间有序）；模型 revision 用 `(model_id, content_digest)` 复合主键；其他版本化文档表沿用各自的复合主键或字节版本列 |
| 时间 | `timestamptz` 存 UTC；`date` 存自然日（有效期/购买日）；展示按家庭时区 |
| 命名 | 表/列 `snake_case`；外键 `*_id`；布尔 `is_*`；数组 `*s`；金额 `*_cents` |
| 枚举 | `text + CHECK`，与 `packages/shared` 的 Zod enum 一一对应；状态机迁移由 service 校验，DB 只约束取值 |
| 租户 | 业务表 `family_id NOT NULL`；系统级表（`profiles`、`system_memory`、内容库构建产物等）允许 `NULL`；逐表白名单见 DDL |
| 软删 | 业务表 `deleted_at`；查询默认过滤；唯一约束用 partial index `WHERE deleted_at IS NULL`；回收站 30 天后物理清理 |
| 版本 | 可变聚合 `version int NOT NULL DEFAULT 1`；更新命中 `id + version`；0 行 → 409 并返回当前资源 |
| 复合外键 | 跨表同家庭一致性用 `(id, family_id)` 复合外键（`cells`/`containers`/`items` 的位置引用），阻止跨家庭挂接 |
| JSONB 边界 | 只存整体读写且不参与跨行查询/唯一约束的结构：结构 JSON、容器隔板、模型 revision 资产清单（`model_revisions.assets`）、生产目标规格（`model_targets.spec`）、Run 错误摘要、物品属性/覆盖、家庭设置、规则载荷；需要过滤/排序/唯一性的一律列化 |
| 内容寻址 | 文件以 sha256 标识，`files` 只存元数据与存储键；业务表只存 `file_id` |
| 只追加 | `stock_logs`、`item_moves`、`item_events`、`audit_logs`、`run_steps`、`job_events` 应用层禁止 UPDATE/DELETE（保留策略允许整批删除）；模型库没有只追加业务表，审核状态与当前指针是当前值 |
| 唯一键 NULL | 唯一键含可空列时必须写 `NULLS NOT DISTINCT`（幂等键、通知去重、批次唯一、缓存键）；可空外键不参与唯一语义 |

## 3. 表清单与所有权

> 完整列/约束/索引见[生成字典](./schema.generated.md)与迁移文件；此处只给模块所有权与用途。数据库不可表达、需跨表聚合判定的规则见[数据库不变量](./database-invariants.md)。

| 模块 | 表 | 用途 |
|------|----|------|
| 家庭与权限 | `users` `auth_challenges` `auth_pair_requests` `passkeys` `password_credentials` `recovery_codes` `sessions` `auth_login_attempts` `families` `family_members` `invitations` `user_preferences` `item_favorites` | 身份、会话、扫码配对票据、登录限流状态、家庭/成员/邀请、成员偏好与收藏 |
| 空间与摆放 | `rooms` `cabinets` `cabinet_structure_revisions` `cells` `containers` | 房间/柜体/结构修订/物化格位/容器 |
| 物品与库存 | `items` `item_photos` `item_moves` `item_events` `categories` `tags` `item_tags` `borrow_records` `item_inventory` `item_lots` `stock_logs` `item_favorites` | 物品、照片、移动与事件历史、分类标签、借还、库存聚合、批次、流水、成员收藏 |
| 商品目录 | `catalog_products` `product_barcodes` `catalog_lookup_cache` | 商品资料、条码映射、第三方永久正缓存（`scope='third_party_cache'`）与 7 天未收录负缓存；不承载模型目录 |
| 模型库 | `models` `model_revisions` `model_targets` `model_batches` `model_runs` `library_state` | 模型身份与作用域、不可变 revision 与审核当前状态、生产工作台 target/batch/run、当前发布指针、目录版本与当前发行摘要 |
| 媒体与渲染 | `files` `file_refs` `upload_sessions` `upload_parts` `media_file_migrations` `clay_render_clients` `clay_render_tasks` `model_sessions` `tool_artifacts` | 内容寻址文件与引用保护、上传会话/分片、历史展示原图旧→新迁移映射与保留、客户端渲染租约与内容生产链会话/工具产物 |
| 检索 | `item_search_index` | 物品种子索引（全文/trigram/可选向量） |
| 任务与运行 | `jobs` `runs` `run_steps` `job_events` `profiles` `profile_tool_switches` `system_memory` `ai_usage` `ai_quotas` `ai_cache` `idempotency_keys` `reminders` `notifications` `export_jobs` `audit_logs` | 任务队列、Run、Profile、系统记忆、AI 计量/配额/缓存、幂等、提醒/通知、导出、审计 |

**数据所有权规则**：模块拥有自己的表与 repository；跨模块只通过 service 或任务；禁止跨模块 SQL/JOIN。`jobs`/`runs`/`run_steps`/`job_events` 属于任务与 AI 运行基础设施，不归属业务模块。

活动 Run 的工作 Source、未完成检查和同一 Run 继续所需产物必须持久保存并纳入引用保护。新的 Source 覆盖当前工作内容；Run 取消、被新请求覆盖、不可恢复失败或预算终止后删除工作内容，仅保留终止状态与错误摘要。真实尺寸与内部展示尺寸分别属于物品信息和实例呈现；既有确认绑定及展示参数迁移不可丢失。模型实体和兼容规则见[模型管理](./model-management.md)。

## 4. 关键不变量（数据库与事务共同保证）

> 可测试编号的完整清单见[领域模型](./domain-model.md) §10 与[数据与接口契约](../implementation/data-and-api.md) §9；本节只列与存储直接相关的约束。

| 不变量 | 存储保证 |
|--------|----------|
| 一个物品至多一个位置 | `items` 的 `CHECK (NOT (cell_id IS NOT NULL AND container_id IS NOT NULL))`；待归位由 `cell_id/container_id` 双空派生 |
| 格位全局唯一 | `UNIQUE (cell_key) WHERE deleted_at IS NULL`（含柜体短 id，B-08）；复合外键到柜体 |
| 顶层容器叠放唯一 | `UNIQUE (cell_id, placement_layer, placement_column) WHERE parent_container_id IS NULL AND deleted_at IS NULL` |
| 容器嵌套 ≤1 层 | `CHECK ((depth = 1) = (parent_container_id IS NOT NULL))` + 应用层校验 |
| 库存不变量 | `CHECK (0 ≤ remaining ≤ total)`；库存型且有批次时 `remaining = Σ item_lots.quantity`（service 断言） |
| 每次数量变化恰有流水 | 库存写与 `stock_logs` 同事务；跨批次每批一条并共享 `request_id` |
| 批次只增删不并发冲突 | `item_lots` 行锁/版本；归零删除写 `adjust` |
| 第三方正缓存唯一 | `catalog_products.source_ref` 在 `scope='third_party_cache'` 上 partial unique；`product_barcodes` 维护条码映射；正缓存永久，无版本历史 |
| 商品目录生命周期 | `catalog_products(scope='third_party_cache')` 为永久数据，不设过期时间；`catalog_lookup_cache` 仅保存 7 天未收录负缓存；第三方目录删除是硬删除并写审计 |
| 模型引用完整 | revision 资产清单与媒体引用一致；物品绑定 `model_revision_digest` 指向存在的 revision；模型当前指针通过复合外键指向本模型 revision |
| 状态权威分离 | 模型发布指针在 `models.current_revision_digest`；审核状态在 `model_revisions.review_status`；jobs/runs 表达执行；内容链内部工作内容状态不表达发布，也不进入目录 |
| 审计与业务同事务 | 审计写入与业务变更同事务；审计只追加 |
| 幂等重放安全 | `idempotency_keys` 唯一约束 + `jobs` partial unique `(family_id, idempotency_key) WHERE status IN ('queued','running')` |
| 次生数据可重建 | 搜索索引、缩略图/预览、提醒、导出产物均为派生，可重建且不阻塞主流程 |

## 5. 索引与查询模式

原则：只为真实查询模式建索引；软删表用 partial index；外键不自动建索引；索引变更走迁移并在恢复副本上测时延。核心查询模式：

| 查询模式 | 关键索引 |
|----------|----------|
| 柜体场景（柜+格位+容器+物品） | `cells(cabinet_id) WHERE deleted_at IS NULL`、`containers(cabinet_id/cell_id/parent_container_id)`、`items(cabinet_id/cell_id/container_id)` |
| 空间首页/位置树 | `rooms(family_id, sort_order)`、`cabinets(family_id, room_id, sort_order)` |
| 物品列表/管理台分页 | `items(family_id, updated_at DESC, id DESC) WHERE deleted_at IS NULL`；状态/分类/收藏的复合或 partial index；游标 `(updated_at, id)` |
| 待归位/回收站 | `items(family_id) WHERE cell_id IS NULL AND container_id IS NULL AND deleted_at IS NULL`；`items(family_id, deleted_at DESC) WHERE deleted_at IS NOT NULL` |
| 库存/批次 | `item_inventory(family_id)`；`item_lots(item_id, expires_at NULLS LAST)`；`item_lots(family_id, expires_at) WHERE expires_at IS NOT NULL` |
| 库存流水 | `stock_logs(item_id, created_at DESC)`、`(family_id, created_at DESC)` |
| 检索 | `item_search_index` 的 GIN(tsv)、GIN(search_text gin_trgm_ops)、`(family_id, updated_at)`；向量 HNSW 仅在启用语义检索时建 |
| 任务/Run/SSE | `jobs(priority DESC, run_at) WHERE status='queued'`；`runs(family_id, status, created_at)`；`run_steps(run_id, seq)`；`job_events(job_id, seq)` |
| 通知/提醒/审计/用量 | `notifications(family_id, member_id, state, created_at DESC)`；`reminders(next_run_at) WHERE enabled`；`audit_logs(family_id, created_at DESC)`；`ai_usage(family_id, created_at DESC)` |
| 条码与商品目录 | `product_barcodes(barcode)`；`catalog_products(scope, source_ref) WHERE scope='third_party_cache'`（partial unique）；`catalog_lookup_cache(expires_at)` |
| 模型库目录与工作台 | `models(scope, updated_at DESC) WHERE current_revision_digest IS NOT NULL`、`(family_id, updated_at DESC)`；`model_revisions(model_id, created_at DESC)`、`(runtime_profile) WHERE review_status='approved'`；`model_targets(model_id, created_at DESC)`；`model_runs(target_id, created_at DESC)` 与活跃 run 部分唯一索引 |
| 文件引用 | `files(sha256)`、`file_refs(owner_type, owner_id)`、`item_photos(item_id, sort_order)` |

## 6. 事务、并发与锁

- 事务按模块划分；跨模块原子写使用显式 UoW，禁止跨模块长事务。默认 `READ COMMITTED`；需要一致快照的读使用单条 SQL 或只读事务。
- 乐观锁（`version` + `If-Match`）用于交互冲突提示；行锁用于库存/结构等强一致写；唯一约束作为最后防线。
- 全局锁顺序、语句/事务超时、死锁重试策略的唯一来源是[后端实现](../implementation/backend.md) §6；本文不重复。
- 内嵌事务禁止；UoW 内调用其他模块 service 必须使用 `*.tx` 变体；事务内禁止外部 HTTP/AI/大文件 IO。

## 7. 多租户与 RLS（结论）

**当前不启用 PostgreSQL RLS**（ADR-118 的结论，最终状态见[架构决策](../decisions.md)）：单家庭场景下收益低，成本在连接池上下文、Worker 任务上下文、迁移/备份角色与排障。

| 维度 | 设计 |
|------|------|
| 应用层防线 | repository 强制 `FamilyScope`；路由→service→数据三层校验；复合外键阻止跨家庭挂接；跨家庭统一 404 |
| 何时启用 | ① 同库承载第二个家庭；② 对外开放 SaaS/托管；③ 安全评审要求纵深防御；④ 引入外部只读报表账号 |
| 启用路径 | 建非 owner 运行角色 `app_rw`；租户表 `ENABLE/FORCE ROW LEVEL SECURITY` + `tenant_isolation` 策略；事务入口 `SET LOCAL app.family_id/app.user_id`；迁移/备份用 owner；逐表切换并跑授权矩阵 |
| 迁移模板 | 新表迁移必须声明是否租户表；启用 RLS 时由迁移模板自动生成策略与测试 |

## 8. 数据生命周期与保留

| 数据 | 保留 | 清理方式 |
|------|------|----------|
| 业务实体（房间/柜子/物品/容器） | 长期 | 软删 → 回收站 30 天 → `items-trash`/`spaces-trash` 清理目标物理删除（先检查文件/模型引用；被 RESTRICT 引用阻塞的柜子/收纳盒跳过并计数，不强删） |
| 结构修订 / 移动历史 / 物品事件 / 库存流水 / 借还记录 | 长期 / 365 天 / ≥1 年 / 365 天 / 365 天（已归还） | 结构修订随柜子生命周期；移动/库存流水与**已归还**借还记录由 `history-retention` 分批清理；物品事件长期保留（模型回退依赖）；未归还借还记录是当前借出状态，任何年龄都保留 |
| 批次 / 会话 / 邀请 / 恢复授权 | 随物品 / 30 天滑动 / 终态 30 天 / 过期后 30 天 | 批次随物品；会话过期清理；邀请终态（已用尽/已撤销/已过期）由 `lifecycle-expired` 按 `expires_at` + 30 天宽限物理清理，默认列表只返回待处理，历史仅在「全部记录」中查看；账号恢复授权过期后 30 天由同一目标清理；导入上传会话过期或完成未消费由 `admin-import` 清理并释放文件引用 |
| 第三方商品正缓存 / 未收录负缓存 | 永久 / 7 天 | 正缓存只在管理台硬删除时删除（admin + `If-Match` + 审计），不参与 `lifecycle-expired`；删除后下一次查询重新请求 ShowAPI，已创建物品与家庭商品不受影响。负缓存由 `lifecycle-expired` 按 `expires_at` 清理 |
| 任务 / Run / 过程日志 | 30 天 / 90 天 / 随 Run（90 天） | `jobs-retention`/`runs-retention` 分批清理；`run_steps`/`job_events` 随任务/Run 级联删除；进行中与人工闸门保留 |
| 事件 `job_events` / `ai_cache` | 随任务（终态 30 天）/ TTL | `job_events` 随 `jobs` 级联；`ai_cache` 由 `lifecycle-expired` 按到期时刻清理 |
| 通知 / AI 用量 / 配额 | 已读 90 天、未读 180 天 / 365 天 / 12 个月 | `notifications-retention` 与 `history-retention` 分批清理；配额按周期行保留 |
| 审计 `audit_logs` | 365 天 | `audit-retention` 分批删除；家庭注销按政策清理 |
| 导出产物 / 文件 | 7 天 / 随业务生命周期 | 导出过期由 `export-retention` 释放文件引用并软删文件；字节在引用归零后由 `media.gc` 宽限期物理回收；物理回收后的 `files` 元数据行（`meta.purged=true`）90 天后由 `history-retention` 删除 |
| 历史展示上传原图 | 永久（迁移旧文件）；新文件随业务引用 | WebP 迁移为每条旧文件写 `media_file_migrations`；`applied` 记录使旧文件不被引用对账/GC 清理，旧 URL 持续可读；新文件由迁移后的业务引用保护 |
| 客户端渲染任务 / 客户端 | 终态 30 天 / 离线 7 天 | `render-retention` 分批删除；在途任务与在线/排空中客户端保留（租约扫描器负责状态收敛）；内部对象无用户 UI |
| 模型库工作台记录 | 终态 target/batch 30 天、终态 run 90 天 | `model-workbench` 分批删除；进行中与等待人工的 run 不清理；清理不改变 revision、当前指针与绑定 |
| 模型库资产 | 随业务引用 + 24h 宽限期 | `model-assets` 由媒体 GC 按引用与宽限期物理回收；导入暂存由 `model-release-staging` 到期解除引用；已发布当前 revision 的资产不得回收 |
| 家庭注销 | 30 天冷静期 | 冷静期可撤销；到期由每日 `ops.cleanup` 的 `family-deletion` 目标执行：单家庭事务删除家庭行、级联业务行/文件行，删除已无家庭归属的用户，提交后删除媒体对象，写 `family.deletion_executed` 审计；备份自然过期 |

## 9. 容量估算

依据需求 DR-3.2（单家庭首年/三年）：`items` 1 万→3 万行；`cells`+`containers` 2000+500→5000+1500；照片 2 万→6 万；`stock_logs` 5 万/年；首年数据库 <1GB、三年 <2.5GB；媒体按 20GB 配额（照片为主，Clay Source/IR 元数据与缩略图/预览截图，不存 GLB/LOD）。触发归档/分区评估的阈值：数据库 >5GB、媒体 >70% 磁盘、流水/审计单表 >500 万行、任务积压持续 >1 万。详细阈值与运维动作见[可观测与运维](./observability-and-ops.md)。

## 10. 迁移与备份（摘要）

- 迁移工具、文件命名、顺序、expand-contract、种子与离线 CLI 见[后端实现](../implementation/backend.md) §10；迁移必须可重放、带咨询锁，由 `ops deploy` 串行执行，部署前自动完成一次 OSS 备份（`--label pre-deploy`）。
- 备份唯一权威存储在 OSS（`ops backup` 全量：DB + 媒体；每日 + 部署前；保留 30 天；`ops verify` 远端逐对象对账；`ops drill` 解冻下载后做隔离库恢复演练）：RPO ≤24h、RTO ≤4h；VPS 不保留本地全量备份副本（仅备份过程目录），不启用 WAL 归档/PITR。详见[可观测与运维](./observability-and-ops.md) §6 与[备份恢复](../operations/backup-restore.md)。

## 11. 边界与扩展点

> 以下为能力边界与扩展触发条件，不进入当前实现依据；重访条件见[架构决策](../decisions.md)。

| # | 问题 | 影响 |
|---|------|------|
| Q1 | RLS 启用时点（随多家庭切换一起还是提前加固） | 授权模型与迁移工作量；见[架构决策](../decisions.md) ADR-118 |
| Q2 | `stock_logs`/`audit_logs`/`jobs` 的大表分区阈值与归档目标（同库归档表 vs 冷存储） | 容量与清理任务 |
| Q3 | 备份存储/保留策略的重访条件：单 OSS bucket/region 是否需跨区域复制、是否收紧 RPO | RPO、成本与运维复杂度 |

## 12. 交叉引用

- 完整 DDL/索引/迁移顺序：迁移文件 `packages/backend/migrations/`、[生成字典](./schema.generated.md)、[迁移检查单](./migration-checklist.md)；数据约束与端点语义：[数据与接口契约](../implementation/data-and-api.md)
- 模型库聚合、事务、发行链与 Profile 切换：[模型库实现级详细设计](../implementation/model-library.md) · [模型库](./model-library.md)
- 实体语义与不变量：[领域模型](./domain-model.md)
- 事务、锁与 Worker：[后端实现](../implementation/backend.md) §6–§7
- 检索管线：[检索与 AI](./search-and-ai.md)
- 备份恢复与容量 runbook：[可观测与运维](./observability-and-ops.md)
- 认证与安全、RLS 结论：[认证与安全](./auth-and-security.md)、[架构决策](../decisions.md)
