# 数据库不变量（Database Invariants）

本文列出数据库层必须始终成立的 7 条不变量、对应的只读检查 SQL 与执行面。原则与迁移规则见[数据库架构原则](./database-principles.md)；表清单与保留策略见[持久化](./persistence.md)；逐列结构见[生成字典](./schema.generated.md)。

## 1. 执行方式

| 项 | 约定 |
|---|---|
| 检查文件 | `scripts/db/reconcile/01_references.sql` … `07g_prints.sql`，文件名即顺序；一个文件守护一条不变量，域不变量可拆同一编号的字母后缀（I7 → 07a–07g） |
| 执行器 | `node scripts/db/reconcile.mjs`：按文件名顺序执行 7 条不变量（01–06 + 标签域 07a–07g，共 13 个只读 SQL） |
| 安装态完整性 | `ops doctor`/`ops drill`/`ops restore` 以固定清单（`infra/prod/scripts/_label_sql.sh`）校验 13 个 reconcile + 3 个 repair SQL（补码 + 漂移修复）；缺任一或出现多余文件即 FAIL，不执行部分检查后报通过 |
| 只读保证 | 会话级 `default_transaction_read_only=on`；检查 SQL 只允许 `SELECT` 与系统目录查询 |
| 输出 | 通过时无输出；有差异时每行 `check<TAB>计数`，退出码 1 |
| 自动执行面 | `ops test --profile db`：空库迁移与幂等复跑后要求全 0；`ops doctor`：活库差异只报 WARN |
| 差异处理 | 只报计数、人工判断；不自动开单、不回写数据库、不自动改事实数据 |

`ops doctor` 中的 `db.invariants` 项：无输出为 PASS；输出 `check=计数` 为 WARN；SQL 执行失败为 FAIL。已知基线差异登记在 `docs/progress/` 与 `.artifacts/`，不写进本文件。

标签域的写路径与硬删触发器统一锁序 `codes`（按 id 升序）→ `code_bindings`；窗口补码从 `code_namespaces.next_*_serial` 续号并以 `max(serial)+1` 兜底，缺命名空间时 fail-closed，详见[数据与接口契约](../implementation/data-and-api.md) §4.9。

## 2. 七条不变量

| # | 可判定声明 | 存储/事务保证 | 检查文件 |
|---|---|---|---|
| I1 | 引用都指向存在的行；硬删必须先处理引用 | 外键（含复合外键）由数据库强制；多态引用 `file_refs` 无外键，由检查兜底 | `01_references.sql` |
| I2 | 状态取值合法，状态与联动时间字段一致 | 状态取值由 `text + CHECK` 强制；联动字段（结束/发布/取代时间）由写入路径保证，检查兜底 | `02_state.sql` |
| I3 | 派生数据与事实一致且可重建 | 派生数据由重建任务重算；库内只保证外键与约束，跨行聚合由检查判定 | `03_derived.sql` |
| I4 | 有界数据（到期与短生命周期）被清理，不无界堆积 | `ops.cleanup` 每日 timer 分批删除；宽限期内由检查判定是否堆积 | `04_lifecycle.sql` |
| I5 | 关键自然键不重复 | 已声明的唯一约束由数据库强制；依赖应用层保证的自然键由检查兜底 | `05_unique.sql` |
| I6 | 时间统一 UTC 且不倒挂；数量/金额精度合法 | 时间列统一 `timestamptz`；精度由列类型与 `CHECK` 约束，跨列倒挂由检查判定 | `06_values.sql` |
| I7 | 标签域不变量 L1–L11（码格式/命名空间/绑定/覆盖/退役/模板/记录） | 码串格式、唯一、绑定部分唯一、复合外键、删除触发器与模板约束由数据库强制；跨行与代码路径项由检查兜底 | `07a_code_format.sql` … `07g_prints.sql` |

### I1 引用完整（`01_references.sql`）

- 外键必须已 `VALIDATED`：`NOT VALID` 外键对存量行不生效，等同约束缺口。
- `file_refs` 是多态引用（`owner_type` + `owner_id` + `owner_revision`），没有外键；按 `owner_type` 逐类检查归属行存在。模型 revision 资产以 `(model_id, content_digest)` 归属，`owner_type='model_revision'` 时 `owner_revision` 必须为 revision 摘要；导入暂存以 `owner_type='model_release_staging'` 归属，TTL 到期后不得残留引用。
- 维护：`file_refs.owner_type` 词表新增类型时，在文件中追加一条 `UNION ALL` 并指定归属表；硬删逻辑必须先删除引用行。

### I2 状态联动（`02_state.sql`）

- 终态任务（`jobs.status` 为 `done`/`dead`/`canceled`）必须有 `finished_at`；模型库终态 run 必须有 `finished_at`，成功 run 必须有 `content_digest`。
- 模型当前指针非空（`models.current_revision_digest IS NOT NULL`）时必须有 `published_at` 与 `published_by`；指针为空时两者为空。
- revision 审核时间与状态成对：`review_status='pending'` 时 `reviewed_at` 为空，非 pending 时非空。
- 状态取值集合本身由各表 `CHECK` 约束，本文件不重复枚举。

### I3 派生一致（`03_derived.sql`）

- 模型当前指针指向的 revision 属于本模型（复合外键强制）、`review_status='approved'` 且 `runtime_profile` 等于 `library_state.active_runtime_profile`。
- revision 资产清单中的每个摘要都存在对应媒体文件与 revision 引用；当前发布 revision 的资产不得缺失。
- 未删除物品在 `item_search_index` 中有行，且 `item_version` 不低于 `items.version`。
- 有批次行的库存型物品，`item_inventory.remaining` 等于 `item_lots.quantity` 之和。
- 派生数据只能由重建任务修正（检索重建、快照重算），不允许手写修数。

### I4 生命周期（`04_lifecycle.sql`）

- 到期后仍留在表内的：认证挑战、会话、上传会话、扫码配对票据（宽限 1 天）、第三方未收录负缓存（`catalog_lookup_cache`，7 天）、AI 缓存、幂等键（宽限 1 天）；邀请终态与账号恢复授权（宽限 30 天）；家庭注销冷静期到期家庭、导入上传 owner、导出产物的导出任务与回收站到期柜子/收纳盒（宽限 2/32 天，见下）。第三方商品正缓存 `catalog_products(scope='third_party_cache')` 是永久数据，不纳入本项；它只经管理台硬删除（admin + `If-Match` + 审计）。
- 超过保留期仍留在表内的历史记录：通知（已读 90 天/未读 180 天）、审计日志（365 天）、物品移动/库存流水/已归还借还记录/AI 用量（各 365 天）、物理回收后的 `files` 元数据行（90 天且无 `file_refs`）、客户端渲染终态任务（30 天）与离线渲染客户端（7 天）。
- 宽限用于给每日清理任务留出执行窗口；缓存类按到期时刻即时判定。
- **清理契约**：`auth_challenges`/`sessions`/`upload_sessions`/`catalog_lookup_cache`/`ai_cache`/`invitations`/`account_recovery_grants` 由 `ops.cleanup` 的 `lifecycle-expired` 目标分批删除（`deleteExpiredLifecycleBatch`，白名单表名、单批上限；邀请终态与恢复授权按 `expires_at` 保留 30 天，未过期行不满足删除条件）；`auth_pair_requests` 由 `auth-pair` 目标、`idempotency_keys` 由 `idempotency-retention` 目标清理；`families`（注销到期）由 `family-deletion` 目标、`admin_import_uploads` 由 `admin-import` 目标、`export_jobs` 由 `export-retention` 目标、`cabinets`/`containers`（回收站到期）由 `spaces-trash` 目标清理；`notifications`/`audit_logs` 由 `notifications-retention`/`audit-retention` 目标清理；`item_moves`/`stock_logs`/已归还 `borrow_records`/`ai_usage`/purged `files` 行由 `history-retention` 目标清理；`clay_render_tasks`/`clay_render_clients` 由 `render-retention` 目标清理；模型库终态 target/batch/run 由 `model-workbench` 目标清理，无引用资产由 `model-assets` 按宽限期回收，导入暂存引用由 `model-release-staging` 解除。没有清理实现的新表不得加入本不变量。
- 回收站柜子/收纳盒中仍被物品/子容器引用（RESTRICT）而行被清理跳过时，不算 I4 违反：检查只统计「无引用、本应已删除」的行，避免被阻塞行永久误报。
- 恢复快照口径：`ops drill`/`ops restore` 对备份快照执行本检查时以备份创建时刻作参考时间（`guiwei.reconcile_reference_time`），避免把「快照之后自然到期」判为漂移；活库 `ops doctor` 用当前时间。
- 既有漂移的受控修复入口：`ops db-repair --target lifecycle`（维护态 + 已校验备份 + 幂等 + 审计，结束后复跑预检必须 0）。
- 清理目标扩展与保留期调整属于结构/流程变更，需同步本文件与检查 SQL。

### I5 自然键唯一（`05_unique.sql`）

- 当前依赖应用层保证、由检查兜底的自然键：用户邮箱（大小写不敏感）、WebAuthn `user_handle`、扫码用户码（仅 `pending` 票据）。模型名称不是自然键：同一作用域允许同名，模型身份只有 `id`。第三方正缓存 `(scope='third_party_cache', source_ref)` 由 partial unique 索引强制，不列为应用层兜底项。
- 约束补齐后删除对应检查行；新增自然键时同步追加。

### I6 时间与精度（`06_values.sql`）

- `public` schema 不允许出现 `timestamp without time zone` 列；时间统一 `timestamptz`（UTC），展示按家庭时区。
- `updated_at` 不早于 `created_at`（核对物品、任务、Run、模型、revision、target/run 与 `library_state`）。
- 库存流水 `stock_logs.amount` 与借还数量 `borrow_records.quantity` 必须是整数，不得出现小数件位。


### I7 标签域（`07a_code_format.sql` … `07g_prints.sql`）

标签域不变量内部编号 L1–L11（定义与验收见 `docs/progress/code-feature-design-final-v2.1.md` §5.1）；一个字母后缀文件守护一条：

| 文件 | 守护 | 检查内容 |
|---|---|---|
| `07a_code_format.sql` | L1 | 码串 = `gw_label_format`、type 1/2、serial 1–999999、(namespace,type,serial)/code 无重复 |
| `07b_bindings.sql` | L3/L4 | 每码/每实体至多一个开放绑定；`active` ⟺ 恰一个开放绑定；开放绑定码为 `active`；实体类型合法 |
| `07c_entity_coverage.sql` | L7 | 切换窗口「应有码但没有」：**无任何绑定历史**的物品/收纳盒（含软删）计入 `labels.entity_without_open_binding`（旧镜像窗口创建，补码后 0）。有绑定历史但无开放绑定的 retired/转移源实体是合法状态，不纳入、不自动补码 |
| `07d_retired.sql` | L5 | `retired` 无开放绑定；退役时间/原因成对且原因枚举合法；`active` 不携带退役字段 |
| `07e_namespace.sql` | L2 | 每家庭一行命名空间、前缀唯一、`codes.namespace` = 家庭前缀、计数器 ≥ `MAX(serial)` |
| `07f_templates.sql` | L8 | 系统模板 2 套按内置名可达；系统模板不得为默认；每家庭每 kind 默认 ≤1；spec 为对象 |
| `07g_prints.sql` | L10/L11 | 记录 `family_id` 与码一致、entity_type/action/variant/尺寸合法、模板为 NULL/系统/同家庭 |

- 执行面：`ops test --profile db`（空库全 0，差异 FAIL）、`ops doctor`（活库差异 WARN，SQL 失败 FAIL）、`ops drill`/`ops restore` 恢复后自动只读对账。
- pre-0028/更旧备份兼容：目标库无 `public.codes`（备份 schema < 0028）时执行器跳过 07a–07g；备份 schema < 0024（无 `auth_pair_requests`）时跳过 `04_lifecycle`/`05_unique`；`01_references` 对 0026 才引入的 `admin_import_uploads` 用运行期动态 SQL 门控（表不存在按 0）；均输出 `reconcile.skipped=<原因>`，不判失败。
- 非 07 判定项：L6（跨家庭 404）由权限/集成测试保证；L9（渲染确定性）由渲染单测保证；L10 的“只追加”由无 UPDATE/DELETE 代码路径审计保证。

## 3. 维护规则

- 新增时间列、自然键、派生列或到期表时，在对应检查文件追加一行并同步本文的映射表；新增到期表必须同时提供 `ops.cleanup` 清理目标（否则不得纳入 I4）。受控修复脚本只覆盖可安全批量修正的漂移（I1 引用、I4 生命周期）；派生数据（I3）由重建任务重算，不提供手写修数脚本，新增检查需评估是否同步提供修复执行面。
- 既有漂移修复：`ops db-repair` 支持 `file-refs`（悬空 `file_refs` 引用）、`lifecycle`（超期有界数据与保留期历史：通知/审计/移动/流水/已归还借还/AI 用量/purged 文件行/渲染终态对象/模型库终态工作台记录）；要求维护态 + 已校验备份 + 幂等 + 双层审计，dry-run 只读报告 pending。
- 检查文件头注释只写“守护什么 / 期望 / 执行面 / 维护点”，不写工单号、到期日或进度。
- 检查 SQL 不得包含写语句；执行器以只读会话运行，写语句会立即失败。
- 不变量调整（新增、合并、废弃）属于架构变更：先改本文与检查文件，再让 `ops test --profile db` 全 0 通过。
- 模型库不变量以[模型库实现级详细设计](../implementation/model-library.md) §14 为契约；本文的 I1–I6 检查覆盖其中可 SQL 判定的引用、状态联动、派生一致、生命周期与自然键部分。
