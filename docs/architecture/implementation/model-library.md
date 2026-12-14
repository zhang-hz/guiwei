# 模型库实现级详细设计（Model Library）

本文把[模型库](../backend/model-library.md)的领域契约落地为可实现、可验收的工程规格：聚合字段、物理存储契约、命令与事务序列、目录投影、硬删除引用守卫、发行物结构与导入导出、RuntimeProfile 原子切换、权限谓词、并发锁序、HTTP 端点与错误语义。语义权威在[模型库](../backend/model-library.md)与[模型管理](../backend/model-management.md)；内容生产链（生成、编译、渲染、评价、预览）的内部契约由[模型与 AI](./model-and-ai.md)、[Clay 模型生成器实现级设计](./clay-model-generator-design.md)、[模型 Harness](./model-harness.md)承载，本文只定义其与模型库之间的端口。全局 HTTP 约定、错误码注册方式与共享 schema 见[数据与接口契约](./data-and-api.md)，模块结构与 UoW 见[后端实现](./backend.md)。

## 1. 定位、边界与阅读方式

### 1.1 本文回答什么

1. 模型库聚合（Model、Revision、Target、Batch、Run）的字段语义、身份、基数、所有权、不可变边界与删除规则。
2. `current_revision` 当前发布指针、`review_status`、目录读投影、`catalog_version` 缓存失效，以及发布、提升、删除、导入的原子写序列。
3. 家庭 → 系统作用域提升的前置、锁、事务与失败语义。
4. 硬删除的引用检查、锁顺序、并发、级联清理、资产回收与 404/409 语义。
5. 发行物的 ZIP 包结构与清单、规范化与摘要、导出、导入 dry-run/apply、全量替换、冲突清单、幂等/no-op、双向对称、Web/CLI 包装层与目标环境删除。
6. RuntimeProfile 升级的 preflight 与原子 cutover、物品绑定迁移、失败语义。
7. 读/写 HTTP 端点、请求/响应语义、权限、ETag/分页、错误码。
8. 持久化契约：表、列、键、唯一约束、外键、索引、锁与保留策略。
9. 与内容生产链、物品绑定域、身份域、资产存储、任务基础设施之间的端口契约。
10. 可验收的不变量与失败矩阵、观测与日志边界。
11. 物品 AI 使用的模型索引投影：请求内快照、短码与名称、同名去重、简介用途，以及与公开目录投影的边界。

### 1.2 领域契约与实现映射

本文同时承载两层内容，阅读时需要区分：

- **领域契约**：聚合、状态、身份、权限谓词、事务边界与失败语义。它们是跨实现稳定的约束，任何实现方式都必须满足。
- **实现映射**：模块划分、表名与列名、索引与约束、端点路径、端口方法、锁名与超时预算。它们定义实现落地的物理映射契约；逐列 DDL 以迁移文件与[生成字典](../backend/schema.generated.md)为机器可执行真值，两者必须表达本文的键与约束。实现映射可以替换（如表名调整、端点拆分），但不得改变领域契约。

模型库端点与事务语义由本文唯一详细定义；[数据与接口契约](./data-and-api.md)保留端点组索引、全局 HTTP 约定、错误码注册表与跨域复用规则，不重复本文的请求/响应语义。

### 1.3 不负责什么

- **不生成、编译、渲染或评价内容**：不执行 Harness、不调用 AI Provider、不编译 Source、不渲染五视图、不计算质量评分。
- **不拥有物品、绑定与实例参数**：绑定列与物品展示参数归物品域；模型库只提供可见性校验、发布门禁与删除引用守卫，并通过绑定端口参与切换事务。
- **不提供发布记录、目录副本、审核记录、删除标记、废弃标记或领域审计**：只保留当前状态；删除是行消失；审核状态与当前指针是当前字段。
- **不设计未确认能力**：不做跨家庭共享、市场、取消发布、恢复、系统 → 家庭降级、多版本并行。

### 1.4 与相邻文档

| 主题 | 权威文档 |
|---|---|
| 领域定位、不变量、机制与失败语义 | [模型库](../backend/model-library.md) |
| 工作台与治理操作面 | [模型管理](../backend/model-management.md) |
| 内容链端口与跨层职责 | [模型与 AI](./model-and-ai.md) |
| 生成、评价、渲染内部 | [模型生成](../backend/model-generation.md) · [模型评价](../backend/model-evaluation.md) · [模型渲染](../backend/model-rendering.md) |
| 媒体资产、引用保护与回收 | [媒体与模型](../backend/media-and-models.md) |
| 领域实体与物品绑定 | [领域模型](../backend/domain-model.md) |
| 表、持久化原则与不变量 | [持久化](../backend/persistence.md) · [数据库架构原则](../backend/database-principles.md) · [数据库不变量](../backend/database-invariants.md) |
| HTTP 全局约定与错误码注册 | [数据与接口契约](./data-and-api.md) · [API](../backend/api.md) |
| 模块、UoW、锁与 Worker | [后端实现](./backend.md) |
| 界面布局与交互 | [模型库页面设计](../../design/pages/models.md) · [管理台设计](../../design/06-admin-console.md) |
| 测试策略与验收 | [测试与质量](../backend/testing-and-quality.md) |

## 2. 模块、依赖与端口

### 2.1 模块与拥有的数据

模型库是一个后端领域模块 `models`，拥有以下数据：Model、Revision（含审核当前状态与资产清单）、Target、Batch、Run、`LibraryState` 与发行物暂存。模块对外提供命令服务、查询服务与端口实现；HTTP、Worker 与 CLI/运维脚本都只经命令与查询服务访问模型库。

| 职责 | 所属 |
|---|---|
| 模型身份、作用域、公开元数据、当前发布指针 | `models` 模块 |
| revision 内容登记、审核当前状态、发布门禁 | `models` 模块 |
| target / batch / run 工作台状态 | `models` 模块 |
| 目录读投影、ETag 与 `catalog_version` | `models` 模块 |
| 物品 AI 的模型索引投影（请求内快照与短码） | `models` 模块（只在 AI 新建请求内存在，不落库） |
| revision 资产清单与引用登记 | `models` 模块（字节由媒体域内容寻址存储承载，回收按媒体引用规则） |
| 发行物构建、校验、导入全量替换 | `models` 模块（全局模型库写锁） |
| RuntimeProfile preflight 与 cutover | `models` 模块（全局模型库写锁 + 绑定端口） |
| 生成执行、工作内容、检查点、质量评价 | 内容生产链（外部端口） |
| 物品、绑定、实例参数、展示尺寸 | 物品域（外部端口） |
| 管理员标志、家庭与成员关系 | 身份域（只读端口） |
| 异步任务队列与执行记录 | 任务基础设施（端口） |
| 内容寻址字节存储、引用保护与回收 | 媒体域（端口） |

模型库不复制内容生产链的工作内容表，也不复制物品绑定表。工作台 Run 记录执行状态与执行引用，工作内容、阶段检查点与证据正文归内容生产链，模型库只保存已登记 revision 所需的内容身份与证据摘要。

### 2.2 依赖方向

```text
身份域（只读角色/家庭）
        ▲
        │
物品域 ──绑定端口──▶ 模型库 ──媒体资产端口──▶ 内容寻址存储与引用保护
        ▲               │  ▲
        │               │  └──任务端口──▶ jobs / Worker
        └──可见性与当前 revision 校验──┘
                        │
                        └──内容生产链端口──▶ 生成 / 编译 / 渲染 / 评价（外部实现）
```

- 允许：模型库依赖身份域只读谓词、物品域绑定端口、媒体资产端口、任务端口与内容生产链端口。
- 允许：物品域与渲染消费方依赖模型库只读查询（目录、详情、revision manifest、资产）。
- 禁止：模型库直接读写物品表、内容生产链工作内容表或资产存储内部元数据；禁止内容生产链直接写模型库表；禁止物品域复制模型发布状态。
- 绑定写入的唯一入口是物品域；模型库只在家庭预览确认与 Profile cutover 中通过绑定端口在同一事务内请求写入。

### 2.3 端口契约

| 端口 | 提供方 | 方法语义 | 失败方式 |
|---|---|---|---|
| 身份端口 | 身份域 | `resolveActor(session)` 返回用户、管理员标志、家庭集合与角色；`resolveAdmin()` 供系统后台任务。 | 会话失效 401；身份数据不可用 503 |
| 内容生产链端口 | 内容链实现（Worker 内） | `enqueueRun(runId, targetSpec, context)`；`continueRun(runId, feedback)`；`retryCheck(runId)`；`cancelExecution(runId)`；`readExecution(runId)` 返回阶段、等待原因、工作预览引用、评价证据摘要；回调 `markRunning(runId)`、`registerCandidate(runId, candidate)`、`failRun(runId, errorCode, summary)`。 | 端口不可用 503；候选校验失败 422 `MODEL_VALIDATION_FAILED` |
| 绑定端口 | 物品域 | `assertBindable(modelId, digest, itemId)`；`bind(tx, itemId, modelId, digest, instance)`；`countBindings(modelId)`、`listBindings(modelId, cursor)`；`migrateBindings(tx, mappings)` 在调用方事务内迁移全部映射，任一失败整体回滚；`countDangling(visibleFilter)` 供健康视图。 | 可见性/内容不可用 404/409；事务冲突 409 |
| 媒体资产端口 | 媒体域 | `registerStaged(sha256, stream, ttl)` 幂等登记内容寻址文件并给暂存引用；`stat(sha256)` 返回大小/媒体类型/校验状态；`open(fileId)` 返回受鉴权字节流；`attachRevision(tx, owner, assets)` 在调用方事务内把暂存引用转为 revision 引用；`releaseStaged(sha256)` 解除暂存；`resolveBySha256(sha256)` 供 manifest 构建。 | 摘要/大小不一致 422 `MODEL_ASSET_INVALID`；存储不可用 503 |
| 任务端口 | 任务基础设施 | `enqueue(type, payload, familyId, idempotencyKey)`；`cancel(jobId)`；`get(jobId)`。 | 队列不可用 503 |

内容生产链端口的方法签名与内部阶段以[模型 Harness](./model-harness.md)为准；本文只约束“模型库向端口提交什么、接收什么、何时写库”，不改变生成、评价、渲染与编译内部流程。候选内容必须由端口在一次回调中完整提交：内容身份、IR 资产、预览/证据资产、版本向量、测量、RuntimeProfile 与评价证据摘要；模型库校验后登记 revision，端口不得直接写 revision 行。

### 2.4 执行拓扑

- **API 进程**：同步完成身份与权限校验、读查询、发布、审核、预览确认、提升、删除、发行物校验与导入、Profile preflight 与 cutover。命令在单事务内完成；导入与 cutover 持有全局模型库写锁。
- **Worker**：执行 `clay.generate` 等内容生产链任务；起草完成时回调模型库登记候选 revision；失败时回调终止 Run。Worker 不直接改模型、目录或当前指针。
- **渲染消费方**：客户端与后台渲染器只读 revision manifest 与资产端点；不读工作内容，不写模型库。

## 3. 领域聚合与持久化契约

### 3.1 聚合关系

```text
Model 1 ── N Revision（内容与审核当前状态）
Model 1 ── N Target（生产意图）
Model 1 ── 0..1 current Revision
Batch 1 ── N Target（可空关联）
Target 1 ── 0..1 Run（一次生产执行；继续与检查重试在同一 Run 内）
Run 0..1 ── 1 Revision（成功登记一个候选）
Revision N ── N Asset（角色化引用）
LibraryState（单例）── active_runtime_profile / catalog_version / current_release_digest
Binding（外部，物品域）── N 指向 1 Revision
```

- 审核不是实体：`review_status`、`review_note`、`reviewed_at`、`reviewed_by` 是 revision 行的当前字段。
- 发布不是实体：发布状态是 `models.current_revision_digest` 与 `published_at/by`。
- 资产以内容寻址文件承载，由媒体域保护；revision 资产清单是 revision 的不可变内容部分，不是可编辑内容。

### 3.2 Model

| 字段 | 语义 | 可变性 |
|---|---|---|
| `id` | 全局不透明标识（UUIDv7，服务端生成）；不承载作用域、家庭、名称或创建顺序 | 不可变、不复用 |
| `scope` | `system` 或 `family` | 只能由家庭 → 系统提升改变 |
| `family_id` | `scope=family` 时必填；`scope=system` 时为空 | 与 `scope` 同事务改变 |
| `name` | 展示名，1–80 字符，同作用域可重名 | 可编辑，立即生效 |
| `description` | 简介，≤2000 字符，可空；参与 AI 新建物品的模型匹配与编辑提示，不进入全量索引 | 可编辑 |
| `category` | 分类标识，≤64 字符，可空 | 可编辑 |
| `tags` | 标签数组，≤20 个、每个 ≤32 字符 | 可编辑 |
| `cover_asset_digest` | 封面资产摘要；为空时目录使用当前 revision 的 hero 预览 | 可编辑 |
| `current_revision_digest` | 当前发布 revision 的 `content_digest`；为空表示草稿 | 只能由发布、导入、Profile cutover 移动 |
| `published_at` / `published_by` | 当前指针最近一次设置的时间与执行者 | 随当前指针同步写 |
| `version` | 乐观锁版本，每次写 +1 | 服务端维护 |
| `created_by` / `created_at` / `updated_at` | 创建者、创建时间、更新时间 | 创建后不可变 / 服务端维护 |

约束：

- `(scope = 'system') = (family_id IS NULL)`。
- `current_revision_digest` 必须属于本模型：复合外键 `(id, current_revision_digest)` 引用 revision 主键。
- 当前指针非空时 `published_at` 与 `published_by` 必填；指针为空时两者为空。
- 领域术语 `current_revision`（当前发布 revision）在物理映射中为 `models.current_revision_digest`（revision 的 `content_digest`）；本文其余处沿用领域名。
- 创建入口不接受客户端 `id`；只有发行物导入携带 `id`，沿用导出环境的身份。
- 不存在 `status` 枚举、删除标记或归档标记；草稿/已发布由当前指针派生。

### 3.3 Revision

| 字段 | 语义 | 可变性 |
|---|---|---|
| `model_id` + `content_digest` | 身份；`content_digest` 是规范化内容的 SHA-256 | 不可变 |
| `runtime_profile` | 内容所属 RuntimeProfile 标识 | 不可变（重编译产生新 revision） |
| `source_digest` | 创作 Source 的规范化摘要；由登记环境写入，导入环境的 revision 没有 Source、该列为空；不进入发行物 | 不可变 |
| `source_ref` | 内容生产链 Source 存储引用；导入环境或源内容清理后为空，表示不可重编译 | 不可变 |
| `ir_asset_digest` | 运行 IR 资产摘要（内容寻址） | 不可变 |
| `assets` | revision 资产清单 JSON：角色化引用、摘要、大小、媒体类型、序号；与 `ir_asset_digest` 一致 | 不可变 |
| `version_vector` | IR、Kit、编译器、渲染器、视图集、评价规则的版本向量 | 不可变 |
| `measurements` | 编译测量摘要（三轴尺寸、三角面等） | 不可变 |
| `evaluation` | 评价证据摘要：规则版本、唯一评分、九维问题摘要、证据资产摘要集合；不替代审核决定 | 不可变 |
| `review_status` | `pending` / `approved` / `rejected`，当前审核状态 | 可被审核命令覆盖 |
| `review_note` | 审核备注，≤2000 字符，可空 | 随审核命令写 |
| `reviewed_at` / `reviewed_by` | 最近一次审核决定的时间与执行者 | 随审核命令写 |
| `registered_by_run_id` | 登记此 revision 的 Run；Run 清理后置空 | 可置空 |
| `created_at` | 登记时间 | 不可变 |

约束：

- 主键 `(model_id, content_digest)`；`content_digest = "sha256:" + SHA-256(canonical(content))`，由登记环境计算，`canonical(content)` 至少覆盖本环境 `source_digest`、`ir_asset_digest`、按角色排序的资产摘要集合、`version_vector`、`runtime_profile`；导入沿用导出环境的摘要，不重算。
- 内容列没有更新路径；任何内容变化都产生新摘要。审核字段不进入 `content_digest`。
- 审核状态与时间成对：`review_status='pending'` 时 `reviewed_at/reviewed_by` 为空；非 pending 时 `reviewed_at` 非空。
- 同一摘要重复登记返回既有行；不得覆盖内容列。
- revision 没有独立删除入口，只随模型硬删除级联删除。
- 非当前 revision 在模型存续期保留，用于服务既有物品绑定与 Profile 升级重编译；不进入目录，不提供用户可见的 revision 选择入口。

### 3.4 Target

| 字段 | 语义 | 可变性 |
|---|---|---|
| `id` | 本地不透明标识 | 不可变 |
| `model_id` | 所属模型；不复制作用域与家庭 | 不可变 |
| `batch_id` | 所属批次，可空 | 可设置；批次清理时置空 |
| `item_id` | 发起生成时关联的物品（家庭模型生成上下文），可空；只是生成上下文，不是绑定 | 不可变 |
| `spec` | 内容生产链定义的生产规格 JSON（名称、描述、参考资产、尺寸/颜色约束等）；模型库按端口 schema 校验形状，不解释内部字段 | 不可变 |
| `status` | `queued` / `running` / `review_pending` / `done` / `failed` / `cancelled` | 由状态机迁移 |
| `created_by` / `created_at` / `updated_at` | 创建者与时间 | 创建后不可变 / 服务端维护 |

约束：

- 同一模型同时至多一个未终结 target（`queued`/`running`/`review_pending`），由部分唯一索引保证。
- target 只引用模型，不复制 `scope`/`family_id`；管理权限始终从模型派生。
- target 的 `spec` 是生成输入，不是可编辑内容；修改要求通过新建 target 表达（内容链内部的自动修正与用户补充在 Run 内完成，由端口负责）。

### 3.5 Batch

| 字段 | 语义 |
|---|---|
| `id` | 本地不透明标识 |
| `name` | 批次名，1–80 字符 |
| `status` | `open` / `running` / `done` / `failed` / `cancelled`；由 target 汇总并由状态迁移命令更新 |
| `created_by` / `created_at` / `updated_at` | 创建者与时间 |

- 批次不导出、不进入目录、不构成发布语义，没有 `scope`/`family_id`。
- 批次可见性由其包含 target 的模型管理权限派生；创建批次时必须能管理其加入的所有模型，普通成员只能把本家庭模型加入批次。
- 终态批次可清理；清理只删除批次行并把 target 的 `batch_id` 置空，不删除 target 与 run。

### 3.6 Run

| 字段 | 语义 |
|---|---|
| `id` | 本地不透明标识 |
| `target_id` | 所属 target；不复制模型与作用域 |
| `status` | `queued` / `running` / `succeeded` / `failed` / `cancelled` |
| `execution_ref` | 内容生产链执行标识，可空；仅用于排障与取消，不构成第二套状态 |
| `content_digest` | 成功时登记的候选 revision 摘要；未成功为空 |
| `error_code` / `error_summary` | 失败分类码与脱敏摘要；不保存工作内容、Source 或证据正文 |
| `cancel_requested_at` | 取消请求时间，可空；执行中的 Run 先登记取消请求，由内容链在检查点停止后进入终态 |
| `created_by` / `created_at` / `started_at` / `finished_at` | 创建者与时间；终态必须写 `finished_at` |

约束：

- 每个 target 至多一个 run（0..1）；部分唯一索引对活跃 run 作并发兜底，应用层在启动前校验 target 尚无 run。
- `status='succeeded'` 时 `content_digest` 必填；其他状态为空。
- Run 是生成执行的登记与用户可见状态权威；阶段、步骤、检查点与工作内容属于内容生产链，模型库只保存 `execution_ref` 与脱敏摘要。
- 继续修订与检查重试在同一 Run 内；生成失败或取消后重试是新建 target 与 run，不覆盖原记录。

### 3.7 `LibraryState`

单例行，承载环境级当前状态与缓存失效版本。

| 字段 | 语义 |
|---|---|
| `id` | 固定单例行 |
| `active_runtime_profile` | 环境唯一的当前 RuntimeProfile 标识 |
| `catalog_version` | 单调递增的目录版本号，只用于 ETag 与缓存失效 |
| `current_release_digest` | 当前系统集与最近一次成功导入的发行物一致时保存该 `manifestDigest`，偏离时置空；只作状态展示与快速提示，不是发行记录，也不参与 no-op 判定 |
| `updated_at` | 最近一次环境级状态变更时间 |

- `catalog_version` 单调递增，溢出前不重置；没有取回先前值的端点。
- `current_release_digest` 在系统当前集偏离该发行物时置空：系统作用域已发布模型的公开元数据修改、系统模型发布、提升、系统模型硬删除、RuntimeProfile cutover 都置空；家庭作用域与草稿修改不变；导入成功写入。
- 迁移或环境初始化创建唯一行；缺失行时任何需要该状态的写命令 fail-closed。

### 3.8 资产与 revision 资产引用

资产按内容摘要寻址、不可变：`digest = "sha256:" + SHA-256(bytes)`。模型库拥有资产的领域抽象与 revision 资产清单；字节、文件行与引用保护由媒体域承载（见[媒体与模型](../backend/media-and-models.md)）。同一摘要不承载不同内容；业务 DTO 暴露摘要、服务端生成的读取地址（配置 CDN 基址时为公开能力 URL，否则为同源私有路由）与媒体元数据，不暴露存储路径。

revision 通过 `assets` 清单登记角色化引用，清单是 revision 内容身份的一部分：

| 角色 | 含义 | 进入目录/详情 | 进入发行物 |
|---|---|---|---|
| `preview_hero` / `preview_front` / `preview_right` / `preview_back` / `preview_left` | 五视图预览 | 详情与预览 | 是 |
| `cover` | 目录封面（可选；缺省用 hero） | 目录 | 是 |
| `evidence` | 评价证据图片；`evaluation` 字段保存引用 | 审核材料 | 是 |
| `ir` | 运行 IR；单独列 `ir_asset_digest` | manifest | 是 |

- `assets` 清单项包含 `{digest, role, ordinal, sizeBytes, mime}`；`ir` 以 `ir_asset_digest` 与清单中的 `ir` 项双写，二者必须一致。
- 引用登记：登记 revision 时，在同一事务内经媒体资产端口把每个资产登记为 `file_refs.owner_type='model_revision'`、`owner_id=model_id`、`owner_revision=content_digest` 的引用；引用与 revision 行一起提交，任何失败整体回滚。
- 暂存资产：导入前通过管理员资产上传接口把发行物资产登记为带 TTL 的暂存引用（`file_refs.owner_type='model_release_staging'`）；apply 成功时在同一事务内转为 revision 引用，失败或过期由清理目标解除暂存引用，字节进入宽限期回收。
- Source 不登记为发行资产，也不进入 manifest；`source_ref` 只在本环境内容链内使用。
- 资产写入在业务事务之外完成（字节不可回滚），事务内只登记引用与清单；失败事务留下的无引用或暂存资产由媒体 GC 按引用与宽限期回收。
- 资产缺失时目录与 manifest 读取明确失败（不可用状态），运行时明确报“模型不可用”；不替换占位、不复用近似内容。

### 3.9 物理映射总表

以下表名与列名是实现契约；逐列 DDL 由迁移文件表达，生成字典必须与迁移一致。

| 表 | 主键 / 身份 | 关键约束 | 所有权 |
|---|---|---|---|
| `models` | `id` | `(scope='system') = (family_id IS NULL)`；`(id, current_revision_digest)` → revision；`version` 乐观锁 | `models` |
| `model_revisions` | `(model_id, content_digest)` | `model_id` → `models` 级联；`review_status` CHECK；审核时间成对；`assets` 清单非空且含 `ir`；`source_digest`/`source_ref` 可空（导入环境无 Source） | `models` |
| `model_targets` | `id` | `model_id` → `models` 级联；未终结 target 对 `model_id` 部分唯一；`batch_id` → batch SET NULL；`status` CHECK | `models` |
| `model_batches` | `id` | `status` CHECK；无作用域列 | `models` |
| `model_runs` | `id` | `target_id` → target 级联；每个 target 至多一个 run（0..1），活跃 run 的部分唯一索引作并发兜底；成功必有 `content_digest`；`finished_at` 终态成对 | `models` |
| `library_state` | 单例行 | `active_runtime_profile` 非空；`catalog_version > 0`；`current_release_digest` 为空或合法摘要 | `models`（环境级） |
| `files` / `file_refs` | 媒体域 | 内容寻址、单摘要单内容、引用保护与宽限期回收；模型库只经媒体资产端口读摘要与登记引用 | `media` |

索引满足以下查询模式：

- 目录：`models(scope, updated_at DESC, id DESC) WHERE current_revision_digest IS NOT NULL`；家庭目录另加 `family_id`。
- 工作台：`model_targets(model_id, created_at DESC)`、`model_runs(target_id, created_at DESC)`、`model_runs(status, created_at) WHERE status IN ('queued','running')`。
- revision 审核与升级：`model_revisions(model_id, created_at DESC)`、`model_revisions(runtime_profile) WHERE review_status='approved'`。
- 资产引用：`file_refs(owner_type, owner_id, owner_revision)`；媒体域按摘要与引用查询回收候选。
- 导入：按 `models.id` 主键逐模型定位；无独立发行记录表。

### 3.10 级联与删除规则

- 硬删除模型：按外键级联删除其 revision、target、run；target 从 batch 中移除；revision 资产引用随模型行解除，字节在失去全部引用后进入媒体回收候选。
- 级联删除不允许被物品引用阻止：删除前必须完成引用检查；外键本身不承担绑定守卫（绑定在物品域）。
- revision 资产清单与媒体文件引用不一致（摘要无对应文件或引用缺失）属于数据缺陷；登记与导入命令在写入前 fail-closed，删除路径不受资产缺陷阻塞，但要记录异常日志。
- 工作台清理：终态 target / run / batch 按保留期删除；删除 run 只把 revision 的 `registered_by_run_id` 置空，不删除 revision。
- 家庭删除（身份域流程）级联删除该家庭全部模型；绑定随物品域清理；这不经过模型库删除命令，模型库只保证目录与当前指针随行消失。

## 4. 状态与写序列

### 4.1 Model 状态派生

| 状态 | 判定 | 可执行 |
|---|---|---|
| 草稿 | `current_revision_digest IS NULL` | 生产、审核、发布、提升、删除（无引用） |
| 已发布 | `current_revision_digest IS NOT NULL` | 发布另一 revision、审核、提升、删除（无引用） |
| 已删除 | 行不存在 | 无 |

没有状态列、删除列或归档列。发布状态不因内容生成、审核拒绝或工作台失败自动改变。

### 4.2 工作台状态机

**Target**

```text
queued ──start run──▶ running ──candidate registered──▶ review_pending
  │                     │                                  │
  │                     │ run failed                        ├─review approved─▶ done
  └─cancel──▶ cancelled  ▼                                  └─review rejected─▶ failed
                      failed        （失败后新建 target 重试，不覆盖原 target/run）
```

- `queued`：已创建，等待启动；同一模型至多一个未终结 target。
- `running`：有活跃 Run 正在执行。
- `review_pending`：候选 revision 已登记，等待审核或预览确认。
- `done` / `failed` / `cancelled`：终态；终态 target 不阻塞同模型创建新 target。
- Run 失败或取消时 target 进入 `failed` / `cancelled`；重试是新建 target 与 run。

**Batch**

```text
open ──启动任一 target 或显式开始──▶ running ──全部 target 终结──▶ done / failed
  │                                   │
  └─cancel──▶ cancelled               └─cancel──▶ cancelled
```

- `done`：全部 target 为 `done`；`failed`：全部终结且至少一个 `failed`；`cancelled`：取消命令已接受。
- 批次状态由 target 状态推进；每次 target 迁移在同一事务内重算所属批次状态。
- 批次取消把 `queued` target 直接置 `cancelled`，对 `running` target 请求取消其 Run，并把批次置 `cancelled`；`review_pending` target 保持等待审核，批次仍可终止（取消不删除已登记 revision）。

**Run**

```text
queued ──执行开始──▶ running ──候选登记──▶ succeeded
  │                    ├─执行失败──▶ failed
  │                    └─取消──▶ cancelled
  └─排队期取消──▶ cancelled
```

- `succeeded`：候选 revision 已登记；不表示审核通过或已发布。
- 每个 target 至多一个 run；一旦该 run 进入终态，同一 target 不能再启动新的 run，重试是新建 target 与 run。
- 终态不可逆；重复取消返回当前状态，取消成功后的再次取消是 no-op。
- 内容链内部的“等待用户补充要求/重试检查”属于一次 Run 的执行内部；模型库 Run 在等待期间保持 `running`，不引入第二套等待状态。

**Revision 审核状态**：`pending → approved`、`pending → rejected`；已 `approved`/`rejected` 的 revision 可被新的审核决定覆盖为另一状态（重审覆盖当前值），不保留变更记录；同一决定重复提交是 no-op。

### 4.3 命令与原子写序列

每个命令在一个数据库事务内完成；跨模块写入经端口在同一事务内执行。下表是命令契约，HTTP 路径见 §11。

| 命令 | 事务内步骤 | 幂等/冲突 |
|---|---|---|
| `CreateModel` | 校验作用域与执行者 → 生成 `id` → 插入 Model（草稿，`version=1`） | 幂等键；无需目录版本递增 |
| `UpdateModelMetadata` | 锁 `library_state`（不取全局模型库写锁）→ 锁 Model → 校验版本与权限 → 更新元数据、`version+1` → `catalog_version+1` → 系统作用域已发布模型置空 `current_release_digest` | `If-Match`；版本不匹配 409 |
| `CreateTarget` | 锁 Model（权限与作用域校验）→ 校验同模型无未终结 target → 校验 spec 形状 → 插入 Target（`queued`，可带 `batch_id`/`item_id`） | 幂等键；已有未终结 target 409 `MODEL_TARGET_CONFLICT` |
| `CreateBatch` | 插入 Batch（`open`） | 幂等键 |
| `AddTargetToBatch` | 锁 Batch → 校验 target 与 batch 都可管理 → 设置 `batch_id` | 重复加入 no-op |
| `StartRun` | 锁 Model（权限）→ 锁 Target（`queued`）→ 校验 target 尚无 run → 插入 Run（`queued`）→ Target 置 `running` → 入队执行 | 幂等键；重复启动 409 `MODEL_TARGET_CONFLICT` |
| `CancelTarget` | 锁 Model → 锁 Target → 仅 `queued` 可取消 → Target 置 `cancelled` → 重算批次状态 | 重复取消 no-op；已启动返回 409 |
| `MarkRunRunning`（端口回调） | 锁 Run（`queued`）→ 置 `running` 并写 `started_at` | 按 `runId` 幂等；已终态不改 |
| `RegisterCandidate`（端口回调） | 锁 Model → 锁 Target（`running`）→ 锁 Run（活跃）→ 校验端口候选（摘要、RuntimeProfile 已知、资产存在、版本向量）→ 插入 Revision（`pending_review`）→ 插入资产引用 → Run 置 `succeeded` 并写 `content_digest` → Target 置 `review_pending` | 按 `runId` 幂等；同摘要返回既有 revision；摘要冲突拒绝并记录日志 |
| `FailRun`（端口回调） | 锁 Run → 未终态则置 `failed`（错误码/摘要、`finished_at`）→ Target 置 `failed` | 按 `runId` 幂等；已成功 Run 不再改 |
| `ContinueRun` / `RetryCheck` | 锁 Model → 锁 Run（`running`）→ 校验端口视图状态 → 调用端口 → 记录执行事件 | 幂等键；状态不允许 409 |
| `CancelRun` | 锁 Model → 锁 Run → `queued` 直接 `cancelled` 并收束 Target；`running` 写 `cancel_requested_at` 并调端口登记取消请求，内容链在检查点停止后经 `FailRun` 的取消路径把 Run 置 `cancelled` 并收束 Target | 重复取消 no-op；`succeeded`/`failed` 返回 409 `MODEL_RUN_NOT_CANCELABLE` |
| `ReviewRevision` | 锁 Model → 锁 Revision → 校验资产完整与 RuntimeProfile 已知 → 校验期望审核状态 → 写审核字段 → 同事务收束 Target（`done`/`failed`） | 重复同决定 no-op；状态已变 409 `MODEL_REVIEW_CONFLICT` |
| `PublishModel` | 全局模型库写锁 → 锁 `library_state` → 锁 Model → 校验 revision 属于本模型、`approved`、RuntimeProfile 为当前值、资产完整 → 移动当前指针、写 `published_at/by`、`version+1` → `catalog_version+1` → 系统作用域时置空 `current_release_digest` | `If-Match`；同一 revision no-op；并发发布后到者 409 `MODEL_REVISION_NOT_PUBLISHABLE` 或 409 `CONFLICT` |
| `PreviewConfirm`（家庭） | 全局模型库写锁 → 锁 `library_state` → 锁 Model（`scope=family`，执行者为所属家庭成员）→ 锁 Revision（`pending_review`）→ 发布门禁 → 审核置 `approved`、移动当前指针、写发布字段 → 若 target 关联物品，经绑定端口在同一事务内切换该物品绑定与实例参数 → Target 置 `done` → `catalog_version+1` | 幂等键；同一 revision 重复确认 no-op；系统作用域 422 `MODEL_SCOPE_INVALID` |
| `PromoteModel` | 全局模型库写锁 → 锁 `library_state` → 锁 Model（`scope=family`）→ 校验至少一个 `approved` 当前 RuntimeProfile revision，且已有当前指针时其 revision 满足条件 → 置 `scope=system`、`family_id=NULL`、`version+1` → `catalog_version+1` → 置空 `current_release_digest` | 幂等键；已是系统 409 `MODEL_NOT_PROMOTABLE` |
| `DeleteModel` | 全局模型库写锁 → 锁 `library_state` → 锁 Model → 经绑定端口统计绑定 → 统计未终结 target/run → 有引用则 409 `MODEL_IN_USE`（返回清单）→ 删除 Model（级联 revision/target/run）→ 从 batch 移除 → `catalog_version+1` → 系统作用域时置空 `current_release_digest` | 幂等键；重复删除 404 |
| `ExportRelease` | 只读快照：`REPEATABLE READ` 读取系统当前集、`library_state`、资产摘要，构建 manifest 并计算摘要 | 无写入；确定性摘要 |
| `PreviewReleaseImport` | 只读：全局读锁或快照 → 校验格式/摘要/资产 → 计算新增/更新/移除/冲突 → 返回计划与计划摘要 | 无写入；不推进目录版本 |
| `ApplyReleaseImport` | 全局模型库写锁 → 锁 `library_state` → 重算计划并校验与请求计划摘要一致 → 按 `models.id` 升序写/删系统模型、写 revision 与资产引用、删除目标独有系统模型（经引用检查）→ 写 `current_release_digest` → `catalog_version+1` | 幂等键；计划过期 409；冲突整包失败 |
| `PreflightProfile` | 只读快照：枚举当前指针与全部绑定引用的 revision → 要求每个原 profile revision 存在 approved 目标 profile 映射 → 输出映射、缺口与计划摘要 | 只读；不持久化映射 |
| `CutoverProfile` | 全局模型库写锁 → 锁 `library_state` → 锁全部受影响的 Model（按 id 升序）→ 重算 preflight 并校验计划摘要一致 → 写入目标 profile → 按映射移动当前指针 → 经绑定端口迁移全部绑定（同事务）→ `catalog_version+1` → 置空 `current_release_digest` | 幂等键；计划过期 409；缺口 422；同 profile no-op |

**写序列的公共规则**：

1. 权限校验在锁之前完成（读取身份谓词），锁后复核关键状态；锁内不进行外部 IO。
2. 所有写命令都只在一个事务内提交一次；不允许命令内分段提交。
3. 审计不写入：模型库不写 `audit_logs`，只写结构化运行日志与指标。
4. 目录版本在每个改变目录可观察状态的命令中恰好递增一次；失败的请求不递增。
5. 影响环境级状态的命令（发布、家庭预览确认、提升、删除、导入 apply、Profile cutover）必须先取得全局模型库写锁与 `library_state` 行锁，再按锁顺序访问模型；元数据修改只取 `library_state` 行锁，不取全局模型库写锁。

### 4.4 目录版本与发行摘要维护

| 事件 | `catalog_version` | `current_release_digest` |
|---|---|---|
| 创建草稿模型 | 不变 | 不变 |
| 修改公开元数据 | +1 | 系统作用域已发布模型置空；其余不变 |
| 发布 / 家庭预览确认 | +1 | 系统作用域置空 |
| 提升 | +1 | 置空 |
| 硬删除 | +1 | 系统作用域置空 |
| RuntimeProfile cutover | +1 | 置空 |
| 导入 apply | +1 | 写入该 `manifestDigest` |
| 审核、生产、目录读 | 不变 | 不变 |

`current_release_digest` 只作状态提示：导入 no-op 判定以“目标状态与发行物完全一致”为准，不依赖该字段；它不构成发行记录，也没有按先前发行记录读取的入口。

## 5. 目录读投影与缓存

### 5.1 投影谓词

| 目录 | 行集合 |
|---|---|
| 系统目录 | `scope=system` AND 当前指针非空 AND 当前 revision 的 RuntimeProfile 等于当前值 AND 当前 revision 资产完整 |
| 家庭目录 | `scope=family` AND `family_id` 属于当前会话的可见家庭集合 AND 当前指针非空 AND 当前 revision 的 RuntimeProfile 等于当前值 AND 当前 revision 资产完整 |

- 两个目录共用同一投影、字段、排序、分页与 ETag 协议；唯一差异是过滤谓词。
- 目录不保存副本，是当前态查询；没有按目录版本读取先前结果的入口。
- 管理员浏览系统目录的身份与普通成员相同；管理员对本家庭与系统模型的草稿、审核材料与工作台走工作台视图，不走目录。

### 5.2 目录项字段

`ModelCatalogItem`：`id`、`scope`、`name`、`description`、`category`、`tags`、`coverUrl`（有封面用封面，否则当前 revision hero）、`currentRevision {contentDigest, runtimeProfile, previewUrls, measurements}`、`publishedAt`、`updatedAt`。家庭目录项不包含家庭标识以外的家庭信息（DTO 不返回其他家庭 `familyId`）。

排序：`updatedAt DESC, id DESC`；筛选：`scope`、`q`（名称/描述包含）、`category`、`tag`；分页为游标。目录不返回草稿、工作台记录或 revision 列表。

### 5.3 ETag 与条件请求

- 目录响应的 ETag 由 `catalog_version` 与请求谓词规范化值共同派生：`W/"catalog-<catalog_version>-<predicateHash>"`；同一谓词下内容变化必然改变 `catalog_version`。
- `GET /models`、`GET /models/:id`、`GET /models/:modelId/revisions/:contentDigest` 支持 `If-None-Match` → 304（无响应体，保留 ETag 与缓存头）。
- 详情 ETag：`W/"model-<version>-<current_revision_digest>"`；revision manifest ETag：`W/"rev-<contentDigest>"`；资产 ETag：`W/"<sha256>"`。
- 写命令使用 `If-Match` 做乐观并发：缺少 428 `PRECONDITION_REQUIRED`，不匹配 409 `CONFLICT` 并返回当前资源摘要与版本。导入与 cutover 使用计划摘要而非实体版本。
- 工作台列表是聚合读：ETag 按返回行内容哈希派生（模型 `version`、当前指针、待审 revision 数与最近 target/run 状态），不使用 `catalog_version`。
- 缓存策略：目录、详情与工作台列表 `Cache-Control: private, no-cache`；资产 `Cache-Control: private, max-age=31536000, immutable`。

### 5.4 家庭隔离与缓存键

- 家庭目录查询先绑定当前会话的家庭集合，禁止信任请求体或查询参数中的 `family_id`；跨家庭读取返回 404。
- 家庭目录的缓存键包含当前家庭与用户身份，不能跨家庭复用；服务端不做跨家庭共享缓存。
- 不存在跨家庭读取：任何角色对其他家庭的模型、manifest、资产与工作台一律 404。

### 5.5 读模型清单

| 视图 | 内容 | 读者 |
|---|---|---|
| `SystemCatalogView` / `FamilyCatalogView` | 已发布当前内容的目录投影 | 所有可见成员 |
| `ModelDetailView` | 公开元数据、当前 revision 摘要、`manageable` 标志 | 可见成员；管理员含草稿摘要 |
| `RevisionManifestView` | 精确 revision 的 IR/资产清单、RuntimeProfile、测量、评价摘要；不含 Source 与工作内容 | 可见成员读取当前 revision；管理者读取本模型任意 revision |
| `WorkbenchModelView` | 草稿与已发布模型的工作台状态：最近 target/run、待审 revision 数、当前指针 | 管理员（系统 + 本家庭）/ 家庭写成员（本家庭）；viewer 403 |
| `TargetView` / `BatchView` / `RunView` | 工作台运行状态、阶段与错误摘要、端口只读视图（阶段、等待原因、工作预览引用、评价证据摘要） | 管理者 |
| `BindingReferenceView` | 删除前置与健康检查的引用清单：绑定数、未终结 target/run 数 | 管理者 |
| `ReleasePlanView` | 导入新增/更新/移除清单、冲突清单、计划摘要 | 管理员 |
| `ProfilePlanView` | 升级映射、缺口清单、计划摘要 | 管理员 |
| `LibraryHealthView` | 环境级当前状态与失败原因计数 | 管理员 |
| `ModelMatchIndexView` | 请求内全量索引（短码 + 名称）与 `item.model.find` 候选（含简介/标签）；不含分类、作用域、尺寸 | 物品 AI 请求上下文；无公开端点、不落库 |

架构文档中的 `WorkbenchView` 对应实现读模型 `WorkbenchModelView`；工作台列表由 `GET /models/workbench` 返回，行级细化读取 target/run/references 端点。

### 5.6 AI 模型索引投影

物品 AI 在每次 AI 新建物品请求内构建一份模型快照，用于两件事：把可见模型的“短码 + 名称”作为全量索引放进提示；让 `item.model.find` 在同一快照内按查询返回候选简介与标签。它是只读、请求内、一次性的投影，不是目录副本，也不是可复用缓存。

**行集合**：与系统/家庭目录共用可见性谓词（scope 可见、当前指针非空、RuntimeProfile 等于环境当前值、revision 资产完整）；草稿、未发布模型、审核材料与不可见家庭不进入快照。

**索引行**：每行只有短码与名称，如 `M001 煎炒锅`；短码按快照内稳定顺序分配，仅当前请求有效，不写数据库、不出现在端点或 URL 中、不能跨请求复用。索引不含分类、作用域、简介、尺寸、标签、封面、测量、revision、当前指针或资产状态。

**规模**：497 个可见模型在提示预算内；单次索引上限 800。超过上限时按分类或分段生成多段索引，并由 `item.model.find` 分页读取；不得静默截断或让 AI 猜测未列出的模型。

**同名去重**：按规范化名称（去首尾空白、折叠内部空白、全角/半角与大小写归一）去重，系统模型优先。家庭同名模型不进入自动候选，但仍可在表单与详情页模型选择器中手动绑定。

**工具候选**：`item.model.find` 从同一快照读取，返回 `{code, name, description, tags}`；服务端合并多 query、规范化去重，不返回分类、作用域、尺寸、封面、revision 或资产。工具契约与预算见[模型与 AI](./model-and-ai.md) §3.2。

**简介用途**：`description` 随工具候选返回，参与服务端匹配；模型编辑界面提示「简介会用于 AI 新建物品时自动匹配」。简介是模型公开元数据，不是 revision 内容：修改简介不产生 revision、不移动当前指针，也不改变对象身份。

**不复用公开目录投影**：公开目录的 `ModelCatalogItem` 含分类、简介、标签、封面与测量，并以 `catalog_version`/ETag 做条件缓存；AI 索引不使用该 DTO、字段集、ETag 或客户端查询缓存。两者只共享可见性谓词。AI 索引没有公开端点，不写 `catalog_version`，请求结束即丢弃。

## 6. 生命周期

### 6.1 模型与 revision

- 模型从创建草稿开始，可被发布、重发布、提升、硬删除；没有归档、废弃、取消发布、恢复。
- 模型存续期内 revision 只增不减；审核状态可被重审覆盖；当前指针可移动。
- 模型硬删除后 `id` 不复用；revision 随模型消失；既有绑定必须已经在删除前解除或更换。
- 物品继续使用原 revision 时模型不能被删除；删除守卫是硬约束，不使用软删过渡。

### 6.2 工作台记录清理

- 终态 target、run 与 batch 是操作数据，不是发布记录：可在保留期后清理，清理不改变 revision、当前指针与绑定。
- 清理按 `ops.cleanup` 的目标 `model-library` 执行（`packages/backend/src/ops/model-library-retention.ts`）：终态 target 与 batch 保留 30 天，终态 run 保留 90 天；`queued`/`running`/`review_pending` 的进行中状态不清理。
- 执行顺序：先清理超期 run（删除前只置空其 revision 的 `registered_by_run_id`），再清理超期 target（先删除其 run 再删 target），最后清理超期 batch（只把 target 的 `batch_id` 置空，不删仍存续的 target）。
- 每类清理按单批限量执行、条件删除幂等，只删保留期允许的行；不改变 revision 内容、审核状态、当前指针与物品绑定。
- 清理不做产品可见记录，不写业务审计；执行计数经 `ops.cleanup` 任务结果与逐批 job progress 事件上报，逐目标写 `job_events`（编排完整性可观测）。

### 6.3 硬删除与引用守卫

删除前置（在同一事务内读取并复核）：

1. 绑定数 = 0：物品域中不存在 `model_id` 指向该模型的物品。
2. 未终结 target 数 = 0，活跃 run 数 = 0（`queued`/`running`）。
3. 删除不因发布状态而豁免；已发布模型同样硬删除。

失败语义：

- 命中引用：409 `MODEL_IN_USE`，Problem 返回 `references {bindings, activeTargets, activeRuns}` 与可执行提示（先解绑、更换绑定、取消 target/run）；不提供强制删除。
- 模型不存在或不可见：404。
- 并发：删除持全局模型库写锁与 Model 行锁；绑定写入先对 Model 行加 `FOR KEY SHARE`，两者互斥。绑定先提交则删除失败；删除先提交则绑定校验 404。
- 资产：删除提交后 revision 清单与媒体引用解除，字节在失去全部引用后进入媒体回收候选，按引用检查、宽限期、物理删除执行。

锁顺序：全局模型库写锁 → `library_state` → Model（`FOR UPDATE`）→ 绑定端口读取（不再锁物品行）→ 删除。绑定写入路径必须先对 Model 行加 `FOR KEY SHARE` 再写物品行，避免与删除互锁。

### 6.4 资产回收

- 回收候选由媒体域按引用判定：模型 revision 引用、暂存引用与其他业务引用全部消失，且超过宽限期（24 小时）的内容寻址文件。模型库不直接删除字节。
- 硬删除模型、清理终态工作台记录、Profile cutover 后旧 revision 失去引用，都由引用解除触发候选；媒体 GC 先检查引用、再标记、再物理删除。
- 导入暂存资产的 TTL 必须长于一次导入操作的窗口；apply 成功在同一事务内转为 revision 引用，失败或过期由清理目标解除暂存，宽限期避免与在途导入竞争。
- 资产缺失时目录与 manifest 读取明确失败（不可用状态），运行时明确报“模型不可用”；不替换占位、不复用近似内容。
- 内容身份与资产摘要不因物理回收而改变；已发布模型的当前 revision 资产必须完整，缺资产时不得发布或导出。

### 6.5 保留与备份边界

- 数据库与资产存储共同构成模型库事实；发行物只用于系统当前集跨环境对齐，不是备份替代。
- 备份恢复后的模型库必须满足全部不变量；恢复不回到先前“发布状态”，当前指针就是备份时刻的指针。
- 没有发布记录、审核记录、删除记录可恢复或查询。

## 7. 发行链（双向、全量替换）

### 7.1 发行物包结构与清单

发行物是导出环境全部已发布系统模型当前集的不可变 ZIP 单包：包内 `release.json` 是清单，资产以原始字节随包携带。家庭模型、草稿、未发布 revision、工作台记录、Source 与 Source 摘要、非当前 revision 不进入发行物。

```text
system-library-<manifestDigest 前 8 位>.zip
├── release.json          # 发行物清单（见下）
├── assets/<64hex>.bin    # 资产原始字节，文件名等于 SHA-256 摘要
└── SHA256SUMS            # `<64hex>  <path>`，覆盖 release.json 与全部资产
```

`release.json` 内容：

```json
{
  "formatVersion": 1,
  "runtimeProfile": "clay-runtime/4",
  "exportedAt": "<ISO-8601 UTC>",
  "models": [
    {
      "id": "0f0d7b5e-…",
      "metadata": {
        "name": "陶瓷马克杯",
        "description": null,
        "category": "tableware",
        "tags": ["ceramic"],
        "coverAssetDigest": "sha256:…"
      },
      "publishedAt": "<ISO-8601 UTC>",
      "currentRevision": {
        "contentDigest": "sha256:…",
        "runtimeProfile": "clay-runtime/4",
        "irAssetDigest": "sha256:…",
        "versionVector": {
          "ir": "2",
          "kit": "1.4.0",
          "compiler": "1.6.0",
          "renderer": "1.8.0",
          "viewSet": "5",
          "evaluation": "6"
        },
        "measurements": { "sizeCm": [9.0, 9.0, 10.5], "triangles": 4200 },
        "evaluation": {
          "ruleVersion": "clay-rubric/6",
          "score": 0.86,
          "decision": "approved",
          "evidenceAssetDigests": ["sha256:…"]
        },
        "assets": [
          { "digest": "sha256:…", "role": "preview_hero", "sizeBytes": 53210, "mime": "image/webp" }
        ]
      }
    }
  ],
  "assets": [
    { "digest": "sha256:…", "sizeBytes": 53210, "mime": "image/webp" }
  ],
  "manifestDigest": "sha256:…"
}
```

字段契约：

- `models[]` 按 `id` 升序；`assets[]` 按 `digest` 升序；同一摘要只列一次。
- `assets[]` 是全量资产清单（含 IR、预览、证据、封面），每一项的大小与媒体类型必须与资产存储一致。
- `metadata.coverAssetDigest` 可空；`publishedAt` 来自 `models.published_at`。
- `currentRevision` 只包含当前 revision；不包含其他 revision、Source 或 Source 摘要。
- 目标环境把 `contentDigest` 视为导出环境签发的不可变身份，不重算包含 Source 的摘要；只校验 manifest 摘要与资产摘要。

包级校验与上限：

- **唯一编解码实现**：ZIP 打包、解码、成员白名单、清单 schema、资产与 `SHA256SUMS` 校验只在共享契约 `release-package` 实现一次；浏览器（管理台页面）与 Node（宿主 CLI）复用同一实现，页面与命令不复制格式规则。
- **成员白名单**：只允许 `release.json`、`assets/<64hex>.bin` 与 `SHA256SUMS`；拒绝绝对路径、`..`、`.`、空段、反斜杠、NUL 及其他成员。
- **资产一一对应**：资产文件与 `assets[]` 一一对应，缺一或多一都拒绝；文件名等于摘要，字节大小与 SHA-256 必须与清单一致。
- **`SHA256SUMS`**：`<64hex>  <path>` 每行一条，覆盖且仅覆盖 `release.json` 与全部资产，逐行摘要匹配，不包含自身。
- **体积上限**：ZIP 2 GiB、解压后总量 2 GiB、成员数 200000、`release.json` 64 MiB、`SHA256SUMS` 32 MiB。
- **内存约束**：整包上传在 API 进程内解码校验，同时持有压缩包与解压资产，峰值随包体积与资产总量增长并受 `api` 容器内存上限约束；2 GiB 是格式层上限，不是单次导入可成功处理的体积承诺。
- **兼容读取**：宿主 CLI 的 `--artifact` 仍接受旧目录与 `.tar.gz/.tgz`（以及 `oss://` 前缀），读取后走同一预演/应用路径；ZIP 是唯一导出格式，管理台只接受 `.zip`。

### 7.2 规范化与摘要

- 规范化 JSON：对象键按 UTF-16 码元升序、无空白、UTF-8 编码、字符串不做 Unicode 归一化以外的变换、数字使用 JSON 最短往返表示；数组保持约定顺序。
- `manifestDigest = "sha256:" + SHA-256(canonical({formatVersion, runtimeProfile, models, assets}))`；不覆盖 `exportedAt`、`manifestDigest` 自身与签名扩展。
- 同一当前集重复导出得到同一 `manifestDigest`；仅 `exportedAt` 不同不改变摘要。
- 资产摘要为字节的 SHA-256；`contentDigest` 由登记环境计算，规范化内容至少覆盖本环境 `sourceDigest`、`irAssetDigest`、按角色与摘要排序的资产清单、`versionVector` 与 `runtimeProfile`。发行物不携带 `sourceDigest`；目标环境把 `contentDigest` 作为导出环境签发的不可变身份，只校验 manifest 摘要与资产摘要，不重算内容摘要。
- 打包时资产按 `digest` 升序写入、`SHA256SUMS` 行排序、`release.json` 固定为 2 空格缩进并以换行结尾，成员内容与路径确定。ZIP 归档时间戳不参与发行物身份，同一当前集重复导出的 ZIP 字节可能不同；比较发行物以 `manifestDigest` 与成员字节/摘要为准，不以 ZIP 文件哈希判定相同。

### 7.3 导出

1. 仅管理员；任意环境都可导出，没有固定源环境标记。
2. 只读一致性：在单个 `REPEATABLE READ` 只读事务中读取 `library_state`、全部已发布系统模型、当前 revision 与资产摘要；提交前后不写任何表。
3. 前置校验：每个已发布系统模型的当前 revision 存在；RuntimeProfile 等于当前值；资产在媒体域可解析、大小与媒体类型和清单一致。任一不满足则整体失败，返回缺口清单（模型 `id` 与原因），不产生部分发行物。
4. 包装层组装 ZIP：管理台页面在浏览器读取全部资产字节后用共享打包器生成并下载 `system-library-<manifestDigest 前 8 位>.zip`；宿主 CLI `model-library export [--out <file.zip>]`（别名 `library`）用同一打包器写出 ZIP，`--out` 必须是 `.zip` 文件路径，缺省文件名为 `model-library-<manifestDigest 前 8 位>.zip`。任一步失败整体失败，不生成半包。
5. 模型库只返回清单与资产读取结果，不保存导出记录与发行物副本；ZIP 由包装层持有，保存、传输与归档由运维处理。
6. 导出不改变 `catalog_version` 与 `current_release_digest`。
7. 导出期间并发发布、删除、导入、cutover 可能使读取快照不同；快照内部一致即可，发行物代表读取时刻的当前集。

### 7.4 导入 dry-run

输入是 ZIP 单包：管理台先在浏览器用共享解码器做本地预检，再把整包一次性上传到 `POST /admin/model-library/releases/import/package`；服务端用同一共享解码器校验成员、清单、资产、`SHA256SUMS`、体积与摘要并暂存全部资产，返回规范化清单。宿主 CLI 读取 ZIP（或兼容的目录、`.tar.gz`）后在进程内解码与暂存。ZIP 层失败以共享包错误码 `RELEASE_PACKAGE_INVALID` 就地返回，不进入预演、不写数据；整包上传失败同样不进入预演。

`POST /admin/model-library/releases/import/preview` 只读，不写任何数据：

1. 校验 `formatVersion` 受支持、`manifestDigest` 与资产校验和、每项 `assets[]` 在本地资产存储中存在且大小/摘要一致；失败返回 422 `MODEL_RELEASE_INVALID` 与逐项原因。
2. 计算目标系统当前集与发行物集合的差异：`create`（发行物有、目标无）、`update`（两边都有，身份/元数据/当前 revision 不同）、`remove`（目标有、发行物无）。
3. 计算冲突清单：
   - `family_scope_collision`：目标同 `id` 存在家庭作用域模型；
   - `bound_model_removal`：将被移除的系统模型仍有物品绑定；
   - `active_workbench_removal`：将被移除的系统模型仍有未终结 target 或活跃 run；
   - `invalid_revision`：发行物 revision 不满足结构约束（缺 IR、缺预览或证据资产、RuntimeProfile 非当前值）；
   - `duplicate_id`：发行物内部 `id` 重复；
   - `asset_missing` / `asset_checksum_mismatch`：本地资产缺失或内容不符。
4. 目标状态与发行物完全一致（元数据、当前 revision、资产摘要与校验，且无 `remove`/冲突）时返回 `action: "noop"`；否则返回 `action: "apply"` 与计划。
5. 计划摘要：`planDigest = "sha256:" + SHA-256(canonical({manifestDigest, 目标系统当前集摘要, 绑定数量摘要, 冲突清单}))`；`apply` 必须携带同一 `planDigest`。

### 7.5 导入 apply

资产在整包上传阶段（或 CLI 的 stage 阶段）完成暂存，预演才能通过资产存在性校验；apply 只接受已暂存清单并按预演计划摘要应用，暂存失败绝不调用 apply。管理台上传整包、预演、应用三步分别对应 `import/package`、`import/preview`、`import/apply`；宿主 CLI `model-library import apply --artifact <zip|dir|tar.gz|oss://> --plan-digest <d> --yes` 先暂存、再重算预演并比对计划摘要，最后应用。

`POST /admin/model-library/releases/import/apply`：

1. 获取全局模型库写锁（非阻塞获取，失败返回 409 `MODEL_RELEASE_LOCKED`），锁 `library_state`。
2. 回读当前系统集、绑定数量与资产状态，重算 dry-run 计划；与请求 `planDigest` 不一致返回 409 `MODEL_RELEASE_PLAN_STALE`，不写数据。
3. 冲突存在时整包失败返回 409 `MODEL_RELEASE_CONFLICT` 与冲突清单，不写数据。
4. 单事务执行：
   - 按 `id` 升序 upsert 系统模型：写入公开元数据、当前指针、`published_at`；同一 `id` 的家庭作用域模型使整包失败；
   - 写入/更新当前 revision 行（`(model_id, contentDigest)` 已存在则核验内容字段一致，矛盾视为包损坏），登记资产引用；
   - 目标环境自身的非当前 revision 保留，不改写；
   - 目标中不在发行物内的系统模型：再次校验绑定与工作台引用，零引用时硬删除（包括本地草稿）；有引用则整包失败；
   - 不触碰家庭作用域；
   - 写入 `library_state.current_release_digest = manifestDigest`，`catalog_version+1`；
5. 提交；任一步失败整体回滚，目标状态不变；暂存资产成为无引用资产，按宽限期进入回收。

**幂等**：apply 成功后重复提交同一发行物时，dry-run 返回 `noop`，apply 返回 200 `{applied: false, manifestDigest}`，不重复写入；`current_release_digest` 相同不构成 no-op 判定，仍以全量状态比对为准。

**目标环境删除**：全量替换会删除目标独有的系统模型（含本地提升的模型与草稿）；模型库不做自动合并、隐藏保留、作用域改写。需要保留的内容必须先在一个环境准备完整系统集，再导出覆盖另一边。

### 7.6 Web 与宿主 CLI 包装层

- **共享契约**：ZIP 编解码、成员白名单、清单 schema、资产与 `SHA256SUMS` 校验只在共享契约 `release-package` 实现一次；浏览器与宿主 CLI 复用同一实现，页面与命令不复制格式规则。
- **导出**：管理台「导入导出 → 系统集」展示模型数、运行时配置、发行摘要与缺口，成功后在浏览器打包并下载 ZIP；宿主 CLI `model-library export` 在宿主侧打包 ZIP。两者都不写数据库。
- **导入**：管理台只接受 `.zip`，在浏览器完成包校验后提交清单做 0 写预演；确认后逐个暂存资产，全部成功再按计划摘要应用。宿主 CLI 的 `import stage` 只暂存资产、`import preview` 只读预演（存在冲突时退出码 1）、`import apply` 要求 `--plan-digest` 与 `--yes`，内部先暂存再按计划应用。
- **兼容读取**：宿主 CLI 的 `--artifact` 接受目录、`.tar.gz/.tgz` 与 `oss://` 前缀作为旧发行物读取兼容，读取后与 ZIP 走同一预演/应用路径；管理台与导出不生成这些格式。
- **失败语义**：ZIP 校验失败在预演前拒绝；暂存失败不应用；计划过期要求重新预演；任何失败都不产生部分应用。
- **超时与取消**：整包上传不设客户端总时长上限，完成时间随包体积与链路变化；预演、导出与 preflight 的客户端等待为 10 分钟（服务端预算 30 秒），apply 与 cutover 为 60 分钟（服务端事务预算 180 秒）。服务端超时按 §10.3 返回，不留下部分写入。

### 7.7 双向对称

- 开发环境与公网环境都可以导出与导入；没有源环境标记、回源流程或方向限制。
- 同一发行物在两个环境导入的结果由各自当前集与资产状态决定；模型库不提供合并、双向同步或自动收敛。
- 两个环境各有独有系统模型时，导入一方会删除另一方独有内容；有引用时整包失败，由管理员手动处置后重新执行。
- 准备 RuntimeProfile 升级期间不执行导入：全量替换会删除或覆盖准备中的系统内容；先完成升级，再导入或导出。

### 7.8 无发行记录与恢复入口

- 模型库不保存发行记录、版本序列、导入/导出记录或发行物副本；`current_release_digest` 只是当前状态提示。
- 没有发行回滚：改变当前集只能重新导出、导入另一份发行物。
- 被硬删除的模型只能通过包含它的发行物重新建立；非当前 revision、家庭模型与物品绑定不能被发行物重建。

## 8. RuntimeProfile

### 8.1 当前值

- 环境只有一个当前 RuntimeProfile，保存在 `library_state.active_runtime_profile`；不是应用版本、数据库 schema 版本或部署配置开关。
- 发布、家庭预览确认、导出、导入、渲染与运行时消费都只接受当前值；没有运行时多版本兼容、兼容矩阵或回退渲染。
- 每个 revision 记录自身 `runtime_profile`；原 profile 的 revision 在切换后保留为内容与绑定锚点，但不可发布、导出、导入或渲染。

### 8.2 准备期

- 允许在准备期生成、登记、审核目标 RuntimeProfile 的 revision，即使当前值仍是原值；准备期 revision 不能发布、不能进入目录、不能导出或导入。
- 准备期使用目标 Profile 的内容链工具链（生成、编译、渲染、评价）；运行时仍只服务当前值。
- 准备期不执行发行物导入；先完成升级，再导入或导出。

### 8.3 preflight

`POST /admin/model-library/profile/preflight` 只读，返回升级计划：

1. 枚举两种作用域中被引用的 revision：所有模型的当前指针，以及所有物品绑定指向的 revision。
2. 对每个原 profile 的 revision，要求存在同模型、目标 profile、`approved`、资产完整的新 revision，并有对应 `contentDigest`；缺失即为缺口。
3. 输出：
   - `revisionMappings`：`{modelId, fromDigest, toDigest}`，按 `modelId`、`fromDigest` 排序；
   - `gaps`：`{kind: "uncompilable" | "not_approved" | "asset_missing" | "binding_without_mapping", modelId?, fromDigest?, itemId?}`；
   - `planDigest`：对 `{activeProfile, targetProfile, revisionMappings, 被引用 revision 摘要集合, 绑定摘要}` 的规范化摘要；
   - `canApply`：无缺口时为真。
4. preflight 不持久化映射、不写表、不推进版本；响应中的 `planDigest` 是短生命周期计划凭证，cutover 请求携带同一映射与摘要。
5. 任一缺口阻塞切换：先补齐内容（重编译、审核、资产修复），再重新 preflight。

### 8.4 cutover

`POST /admin/model-library/profile/cutover`：

1. 获取全局模型库写锁（非阻塞，失败 409 `MODEL_RELEASE_LOCKED`），锁 `library_state`。
2. 请求携带 `targetProfile`、`planDigest` 与 `revisionMappings`；重算 preflight 并校验摘要与映射完全一致；不一致 409 `MODEL_PROFILE_PLAN_STALE`；缺口 422 `MODEL_PROFILE_PREFLIGHT_GAP`。
3. 按 `modelId` 升序锁全部受影响 Model（当前指针命中映射的模型）。
4. 单事务执行：
   - 校验映射目标 revision 仍为 `approved`、目标 profile、资产完整；
   - `library_state.active_runtime_profile = targetProfile`；
   - 每个当前指针仍指向 `fromDigest` 的模型，指针改为 `toDigest`；已经变化则 409 并整体回滚；
   - 经绑定端口迁移所有绑定：`fromDigest → toDigest`，实例参数原样保留；同一 `fromDigest` 的所有绑定使用同一 `toDigest`；端口在同一事务内迁移，任一失败整体回滚；
   - `catalog_version+1`；`current_release_digest` 置空。
5. 提交后：原 profile 的 revision 不再被当前指针或绑定引用；目录只显示目标 profile；重新导出当前发行物；原 profile 的发行物不能导入。
6. no-op：`targetProfile` 等于当前值时返回 200 `{applied: false}`，不要求映射、不写表。
7. 失败：任一步失败整体回滚，当前值、当前指针与绑定保持原状态；不自动重试破坏性操作。

### 8.5 一致性边界

- cutover 与发布、提升、删除、导入共用同一全局模型库写锁，任意时刻只有一个环境级状态迁移在执行。
- cutover 后不存在“部分绑定仍指向原 profile”的状态：绑定迁移与当前值切换在同一事务提交。
- 没有回退入口、迁移记录或兼容矩阵；需要回到原 profile 只能重新准备内容并再次执行完整升级。

## 9. 权限、可见性与隔离

### 9.1 角色

模型库只有两种角色：

- **管理员**：由身份域判定为 owner/admin。管理全局系统库：创建、生产、审核、发布、提升、硬删除系统模型，执行发行物导入导出与 RuntimeProfile 切换；同时可管理本家庭的家庭模型。
- **普通成员**：所属家庭中具备家庭写权限的成员（editor 语义）。可在所属家庭内创建、生产、预览确认、发布与硬删除家庭模型，并把可见模型绑定到自己的物品。

身份域中不具备家庭写权限的成员（viewer）在模型库只读：可浏览可见的已发布模型与绑定，不进入工作台；这是身份域只读状态，不是第三种模型库角色。模型库不引入专属角色层级；审核是质量门，不是审批层级，没有多级审批、会签或四眼复核。不存在跨家庭管理。

### 9.2 谓词

```text
is_admin        = 身份域判定：角色 ∈ {owner, admin}
can_write_family(model)  = model.scope == 'family' &&
                           model.family_id ∈ actor.familyIds &&
                           actor.role(model.family_id) ∈ {owner, admin, editor}
can_manage_system(model) = model.scope == 'system' && is_admin
can_manage_family(model) = can_write_family(model)
can_manage(model)        = can_manage_system(model) || can_manage_family(model)
can_view_published(model)= current_revision_digest != NULL
                           && current.runtime_profile == active_runtime_profile
                           && current.assets_complete
                           && (model.scope == 'system' || model.family_id ∈ actor.familyIds)
can_view_workbench(model)= can_manage(model)
can_export_import        = is_admin
can_cutover_profile      = is_admin
```

- 创建系统模型要求 `is_admin`；创建家庭模型要求 `is_admin || 家庭写权限`，并取当前会话所属家庭，拒绝请求体携带的 `family_id`。
- 家庭作用域命令（预览确认、家庭模型发布、家庭模型删除）要求 `can_manage_family`；系统作用域的管理命令要求 `is_admin`。
- 跨家庭读取与管理一律 404，不区分“存在但无权”；管理命令无权限返回 403。不存在跨家庭管理谓词。
- 目录可见性与绑定可见性使用同一谓词；已绑定但不再可见的 revision 的 manifest 读取按“模型可见且 revision 属于该模型”授权，不进入目录，也不代表运行时可用。

### 9.3 端点授权矩阵

| 端点组 | 管理员（owner/admin） | 普通成员（editor） | 只读成员（viewer） |
|---|---|---|---|
| 系统目录 / 家庭目录读取 | 允许 | 允许（家庭目录限所属家庭） | 允许 |
| 模型详情、当前 revision manifest、资产读取 | 允许 | 允许（可见模型） | 允许 |
| 工作台读取（target/batch/run/revision 列表） | 允许（系统 + 本家庭） | 允许（本家庭家庭模型） | 403/404 |
| 创建模型、修改元数据、创建 target/batch、启动/取消 run、继续/检查 | 允许（系统 + 本家庭） | 允许（本家庭家庭模型） | 403 |
| 审核、发布、家庭预览确认 | 允许（系统 + 本家庭） | 允许（本家庭家庭模型；预览确认仅家庭作用域） | 403 |
| 提升、删除 | 允许 | 删除允许（本家庭家庭模型，仍受引用守卫）；提升禁止 | 403 |
| 导出/导入发行物、Profile preflight/cutover、健康视图 | 允许 | 禁止 | 禁止 |
| 资产上传（导入暂存） | 允许 | 禁止 | 禁止 |

### 9.4 隔离与不写审计

- 家庭作用域是谓词加查询过滤，不是独立表；所有家庭查询先绑定会话家庭集合，不信任请求参数。
- 模型库不写领域审计：管理操作只留结构化运行日志与指标，不构成产品记录；工作台与审核的当前状态可被新操作覆盖。
- 不返回其他家庭标识、草稿计数或存在性信息；错误响应不含 SQL、堆栈、存储路径或供应商原文。

## 10. 并发、事务与幂等

### 10.1 事务边界

| 命令 | 事务范围 | 隔离/锁 |
|---|---|---|
| 创建模型 / 元数据修改 / 创建 target/batch / 启动 run / 审核 | 单模块事务 | `library_state`（元数据修改）→ 模型/目标行锁；版本条件更新 |
| 预览确认 / 发布 / 提升 / 删除 | 单模块事务（预览确认含绑定端口） | 全局模型库写锁 → `library_state` → 模型行锁 → 绑定端口 |
| 登记候选 / 失败回调 | 单模块事务 | 模型 → target → run 行锁 |
| 导入 apply | 单模块事务 + 资产预暂存 | 全局模型库写锁 → `library_state` → 模型按 id 升序 → 绑定端口 |
| Profile cutover | 单模块事务 + 绑定端口 | 全局模型库写锁 → `library_state` → 模型按 id 升序 → 绑定端口 |
| 导出 / preflight / 目录读 | 只读事务（`REPEATABLE READ`） | 无写锁；快照一致 |

- 元数据修改只取 `library_state` 行锁与模型行锁，不取全局模型库写锁。
- 跨模块写只经端口，且必须在调用方事务内执行；事务内禁止外部 HTTP、AI 调用、字节流读写与大对象 IO。
- 事务失败整体回滚；不进行分段提交；失败后不自动重试破坏性命令。

### 10.2 锁与顺序

全局锁：

- `model-library:write`（全局模型库写锁）：事务级 advisory lock，串行化发布、家庭预览确认、提升、删除、导入 apply、Profile cutover；元数据修改不取该锁。

行锁顺序（左侧先申请）：

```text
model-library:write（全局模型库写锁，advisory）
→ library_state
→ models（按 id 升序）
→ model_revisions
→ model_targets
→ model_runs
→ model_batches
→ 物品域绑定端口（按 item id 升序）
```

- 绑定写入路径（物品域）必须先对 Model 行加 `FOR KEY SHARE`，再写物品行；模型删除路径持有 Model 行 `FOR UPDATE` 后读取绑定，不再锁物品行。两条路径以 Model 行锁互斥，且加锁方向一致。
- 同一层级按主键升序取锁；跨模块调用不得反向申请。
- 唯一约束兜底：未终结 target、每个 target 至多一个 run（部分唯一索引作并发兜底）、revision 摘要、单例 `library_state` 都由数据库约束保证；应用层捕获约束冲突并映射稳定错误码。
- 死锁处理：捕获 `40P01`/`40001` 后仅在未产生外部副作用时重试一次；否则返回 409 `CONFLICT` 并记录 `deadlock=true`。

### 10.3 超时预算

| 操作 | `statement_timeout` | 事务超时 |
|---|---|---|
| 目录/详情/manifest 读 | 3s | 5s |
| 创建/元数据/审核/发布/预览确认/提升/删除 | 5s | 10s |
| 导入 apply | 30s | 180s |
| Profile cutover | 30s | 180s |
| 导出 / preflight（只读） | 10s | 30s |

超时即回滚并返回 503 或 409（计划过期）；不留下部分写入。

### 10.4 幂等

- 状态变更命令要求 `Idempotency-Key`；作用域为 `(userId, endpoint, key)`，重放返回首次状态码与响应体，不重复副作用；幂等记录与业务写同事务。
- 重复命令的 no-op 语义：同一 revision 重复发布、同一审核决定重复提交、同一 revision 重复预览确认、同一发行物重复 apply、同一 targetProfile 重复 cutover、重复取消已取消 run 均为 no-op。
- 重复删除返回 404；重复提升已系统作用域返回 409 `MODEL_NOT_PROMOTABLE`；重复创建活跃 target 返回 409 `MODEL_TARGET_CONFLICT`。
- 端口回调按 `runId` 幂等：已成功登记同一摘要返回既有 revision；已终态 Run 不再接受新的候选或失败回调。

### 10.5 读一致性与写隔离

- 目录读在一个只读事务中同时读取 `library_state.catalog_version` 与结果集，保证 ETag 与内容一致。
- 写命令提交后目录立即可见；没有异步投影或最终一致窗口。
- 导入与 cutover 期间其他环境级写命令被全局锁阻塞；读命令继续服务旧状态，直到新状态提交。

## 11. API 契约

### 11.1 全局约定

- Base：`/api/v1`；认证为同源 Cookie 会话；JSON `camelCase`；时间为 ISO-8601 UTC；摘要字符串统一 `"sha256:" + 64 位小写十六进制`。
- 权限标签沿用[数据与接口契约](./data-and-api.md) §6.6：`成员` 表示任意可见成员；模型库内部再按 §9 谓词判定。
- 列表统一游标分页 `{items, nextCursor, hasMore}`；目录与工作台 `limit` 默认 20、最大 100。
- 错误使用 RFC 9457 Problem+JSON；错误码在[数据与接口契约](./data-and-api.md) §8 注册，模型库使用 §11.7 列出的码。
- 写请求使用 `If-Match` 做实体版本前置；导入与 cutover 使用计划摘要；`Idempotency-Key` 要求见 §11.6。

### 11.2 读端点

| 方法 | 路径 | 权限 | 作用 |
|---|---|---|---|
| GET | `/models?scope=&q=&category=&tag=&cursor=&limit=` | 成员 | 目录读：`scope=system` 或 `scope=family`；返回目录项与目录 ETag |
| GET | `/models/:modelId` | 可见成员 | 详情：公开元数据、当前 revision 摘要、`manageable`；草稿仅管理者可见 |
| GET | `/models/:modelId/revisions/:contentDigest` | 可见成员（当前 revision）/ 管理者（本模型任意 revision） | revision manifest：IR 资产摘要、预览与证据资产清单、RuntimeProfile、测量、评价摘要、审核当前状态；不含 Source |
| GET | `/models/:modelId/revisions?reviewStatus=&cursor=&limit=` | 管理者 | 工作台 revision 列表（仅身份摘要与审核状态） |
| GET | `/model-assets/:sha256` | 可见成员 / 管理者 / 管理员 | 内容寻址资产读取；`ETag: W/"<sha256>"`，`immutable` |
| GET | `/models/workbench?scope=&status=&cursor=&limit=` | 管理员（system + 本家庭）/ 家庭写成员（本家庭）；viewer 403 | 工作台模型列表：`WorkbenchModelView` 页；`scope` 取 `system`/`family`，`status` 取 `draft`/`published`（可空）；游标分页；聚合读内容哈希 ETag |
| GET | `/models/runs/:runId` | 管理者（该 target 所属模型） | Run 状态与端口只读视图：阶段、等待原因、工作预览引用、评价证据摘要、错误摘要 |
| GET | `/models/:modelId/targets?cursor=&limit=` | 管理者 | target 列表 |
| GET | `/model-batches?modelId=&cursor=&limit=`、`GET /model-batches/:batchId` | 管理者（批次内全部模型可管理或含可管理 target） | batch 列表与详情 |
| GET | `/models/:modelId/references` | 管理者 | 删除前置引用清单：绑定数、未终结 target/run 数 |

### 11.3 工作台写端点

| 方法 | 路径 | 权限 | 请求要点 | 成功语义 |
|---|---|---|---|---|
| POST | `/models` | 管理员（系统）/ 家庭写成员（家庭） | `{scope, name, description?, category?, tags?, coverAssetDigest?}`；家庭作用域从会话取 `family_id` | 201 模型（草稿） |
| PATCH | `/models/:modelId` | `can_manage` | `{name?, description?, category?, tags?, coverAssetDigest?}` + `If-Match` | 200 元数据；推进 `catalog_version` |
| POST | `/models/:modelId/targets` | `can_manage` | `{spec, batchId?, itemId?}`；`spec` 由内容生产链 schema 校验 | 201 target（`queued`） |
| POST | `/models/:modelId/targets/:targetId/runs` | `can_manage` | `{}` | 202 `{runId}`；target 置 `running` |
| POST | `/models/runs/:runId/continue` | `can_manage` | `{feedback}`；仅端口报告等待补充要求时可用 | 202；Run 继续 `running` |
| POST | `/models/runs/:runId/check` | `can_manage` | `{}`；仅端口报告检查未完成时可用 | 202；同一 Run 重试缺失检查 |
| POST | `/models/runs/:runId/cancel` | `can_manage` | `{}` | 200 Run 状态；执行中返回 `running` + `cancelRequested=true`，终态返回终态摘要 |
| POST | `/models/:modelId/targets/:targetId/cancel` | `can_manage` | `{}`；仅 `queued` target | 200 target（`cancelled`） |
| POST | `/model-batches` | 管理员 / 家庭写成员 | `{name}` | 201 batch（`open`） |
| POST | `/model-batches/:batchId/targets` | `can_manage` | `{modelId, targetId}` | 200 batch |
| POST | `/model-batches/:batchId/cancel` | 管理员 / 家庭写成员（批次内模型可管理） | `{}` | 200 batch（`cancelled`） |
| POST | `/models/:modelId/revisions/:contentDigest/review` | 管理员（系统）/ 家庭写成员（家庭） | `{decision: "approved" 或 "rejected", note?, expectedReviewStatus}` | 200 revision 审核状态；收束 target |
| POST | `/models/:modelId/publish` | 管理员（系统）/ 家庭写成员（家庭） | `{contentDigest}` + `If-Match` | 200 模型详情；设置当前指针 |
| POST | `/models/:modelId/preview-confirm` | 家庭写成员（仅 `scope=family`） | `{contentDigest, instance?}` + `If-Match` | 200 模型详情与绑定摘要；同一事务完成审核通过、发布当前指针与 target 关联物品绑定 |
| POST | `/models/:modelId/promote` | 管理员 | `{}` + `If-Match` | 200 模型详情（`scope=system`） |
| DELETE | `/models/:modelId` | 管理员（系统）/ 家庭写成员（家庭） | `If-Match` | 204；有引用 409 `MODEL_IN_USE` |

**家庭生成、预览确认与绑定的成立条件**：

1. 普通成员用 `POST /models {scope:"family"}` 创建草稿模型，或对已有本家庭模型创建 target；`item_id` 记录生成上下文。
2. `POST /models/:id/targets` + `POST .../runs` 启动生成；Worker 执行内容链；`continue`/`check` 只在该 Run 活跃且端口报告对应状态时可用。
3. 内容链起草完成回调登记候选 revision（`pending_review`），target 进入 `review_pending`；成员通过 revision manifest 读取五视图预览与评价证据。
4. `POST /models/:id/preview-confirm` 在同一事务内：校验候选 revision、把审核状态置 `approved`、设置 `current_revision_digest` 与发布字段、经绑定端口把 target 关联物品的绑定切换到该 revision 并写入实例参数、target 置 `done`、`catalog_version+1`；任一步失败整体回滚，物品继续使用原绑定。
5. 未关联物品时只发布当前指针；其他既有绑定保持不变。系统模型不能使用该命令：管理员走 `review` + `publish` 两个命令，发布不迁移绑定。
6. 发布与预览确认都受同一发布门禁：revision 属于本模型、`approved`、RuntimeProfile 为当前值、资产完整；普通成员无法绕过审核直接发布。

**`RunView` 字段**：`{ id, targetId, modelId, status, cancelRequested, stage?, waitingReason?, previewRefs?, evaluation?, errorCode?, errorSummary?, createdAt, startedAt, finishedAt }`；`stage`、`waitingReason` 与工作预览引用来自内容生产链只读端口，模型库不解释其内部结构。取消执行中的 Run 返回 200 与 `status="running"`、`cancelRequested=true`；进入终态后再次取消返回 409 `MODEL_RUN_NOT_CANCELABLE`。

### 11.4 环境级端点（管理员）

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/admin/model-library/state` | 当前 RuntimeProfile、`catalog_version`、`current_release_digest` 与环境级计数 |
| GET | `/admin/model-library/health` | 健康视图：已发布模型数、草稿与待审 revision 数、当前 profile 过期的当前 revision 数、缺资产数、悬空绑定数、进行中 run 与导入数 |
| POST | `/admin/model-library/releases/export` | 返回发行物清单与 `manifestDigest`（响应不是 ZIP 包体）；任一已发布系统模型不满足条件时 409 `MODEL_REVISION_NOT_PUBLISHABLE` 并返回缺口清单 |
| POST | `/admin/model-library/releases/import/package` | 整包上传：请求体为发行物 ZIP 原始字节（`application/octet-stream`）；服务端用共享 `release-package` 校验成员/清单/资产/`SHA256SUMS` 并暂存全部资产，返回清单、`manifestDigest` 与暂存资产数；失败 422 `MODEL_RELEASE_INVALID`，不写模型或目录 |
| POST | `/admin/model-library/releases/import/preview` | dry-run：`{manifest}` → 新增/更新/移除/冲突清单、`action`、`planDigest`；0 写 |
| POST | `/admin/model-library/releases/import/apply` | `{manifest, planDigest}` → 单事务全量替换；no-op 返回 `applied:false` |
| POST | `/admin/model-library/profile/preflight` | `{targetProfile}` → 映射、缺口、`planDigest`、`canApply`；0 写 |
| POST | `/admin/model-library/profile/cutover` | `{targetProfile, planDigest, revisionMappings}` → 原子切换；同 profile no-op |
| PUT | `/model-assets/:sha256` | 管理员上传导入暂存资产（经媒体资产端口登记暂存引用）；幂等、校验摘要与大小；摘要冲突 422 |

端点语义要点：

- 导出与 dry-run 是只读操作，不使用幂等键；apply 与 cutover 必须携带幂等键。
- `PUT /model-assets/:sha256` 在导入前完成资产暂存；同一摘要重复上传且内容一致是 no-op；内容不一致 422 `MODEL_ASSET_INVALID`。
- 资产读取授权：管理员可读任意资产；成员只能读取其可见模型当前 revision 或可管理模型任意 revision 引用的资产；其他情况 404。
- 发行物 ZIP 不由 HTTP 端点上传或下载：导出时页面按摘要读取资产后在浏览器组装，导入时浏览器或 CLI 解码 ZIP 后只向预演/应用提交清单；ZIP 校验失败在客户端就地报错，不进入预演。
- 共享包错误码 `RELEASE_PACKAGE_INVALID` 只用于页面与 CLI 的本地提示，不属于 HTTP 错误码注册表；HTTP 侧仍使用 `MODEL_RELEASE_INVALID`、`MODEL_RELEASE_CONFLICT`、`MODEL_RELEASE_PLAN_STALE` 等。
- 宿主 CLI 的兼容读取（目录、`.tar.gz/.tgz`、`oss://` 前缀）不在 HTTP 契约内。

### 11.5 关键请求/响应语义

**`WorkbenchModelView`**

| 字段 | 语义 |
|---|---|
| `id`、`scope`、`name`、`category`、`tags` | 模型身份与公开元数据摘要 |
| `status` | `draft` / `published`，由 `current_revision_digest` 派生 |
| `currentRevision` | 已发布时 `{contentDigest, runtimeProfile, publishedAt}`；草稿为 `null` |
| `pendingReviewCount` | 待审 revision 数 |
| `latestTarget` | 最近 target 的 `{id, status, updatedAt}`；无 target 为 `null` |
| `activeRun` | 当前活跃 run 的 `{id, status, cancelRequested}`；无活跃 run 为 `null` |
| `manageable` | 当前执行者能否管理该模型 |
| `version`、`updatedAt` | 乐观锁版本与更新时间 |

工作台列表按 `updatedAt DESC, id DESC` 排序，`scope`/`status` 筛选后游标分页；只返回执行者可管理的模型，不返回其他家庭信息。客户端缓存键为 `QK.models.workbench(params)`，在发布、家庭预览确认、审核、元数据修改、target/run 状态变化、删除、提升、导入与 cutover 后失效。

**`ModelDetailView`**

| 字段 | 语义 |
|---|---|
| `id`、`scope`、`name`、`description`、`category`、`tags`、`coverUrl` | 公开元数据 |
| `currentRevision` | `{contentDigest, runtimeProfile, publishedAt, previews[], measurements}`；草稿为 `null` |
| `manageable` | 当前执行者能否管理该模型 |
| `createdAt`、`updatedAt`、`version` | 时间与乐观锁版本 |
| `workbenchSummary` | 仅 `manageable` 时返回：草稿 revision 数、待审数、活跃 target/run 数；不返回其他家庭信息 |

**`RevisionManifestView`**

| 字段 | 语义 |
|---|---|
| `modelId`、`contentDigest`、`runtimeProfile` | 精确内容身份 |
| `ir` | `{assetDigest, sizeBytes, mime, contentUrl}` |
| `previews` | 按视图顺序的 `{view, assetDigest, contentUrl}` |
| `evidence` | `{assets[], evaluation}`；评价摘要与证据引用 |
| `versionVector`、`measurements` | 版本向量与测量 |
| `review` | 仅管理者可见：`{status, note, reviewedAt, reviewedBy}` |
| `published` | 是否当前指针；不返回发布记录列表 |

manifest 不含 Source、工作内容、检查点或可编辑内容；客户端不得把模型维度 manifest 用于替换已绑定物品的精确 revision 引用。

**`ReleasePlanView`**

| 字段 | 语义 |
|---|---|
| `action` | `noop` / `apply` |
| `manifestDigest`、`runtimeProfile` | 发行物身份与 profile |
| `create[]` / `update[]` / `remove[]` | 逐模型 `{id, name, currentRevisionDigest?}`；`remove` 附引用计数 |
| `conflicts[]` | `{kind, modelId?, itemId?, detail}`；见 §7.4 |
| `planDigest` | apply 的计划凭证 |

**`ProfilePlanView`**

| 字段 | 语义 |
|---|---|
| `activeProfile`、`targetProfile` | 起止 profile |
| `revisionMappings[]` | `{modelId, fromDigest, toDigest}` |
| `bindingCount` | 将被迁移的绑定数 |
| `gaps[]` | 缺口清单 |
| `canApply`、`planDigest` | 是否可切换与计划凭证 |

### 11.6 幂等与 `If-Match` 必填

| 端点组 | `Idempotency-Key` | `If-Match` |
|---|---|---|
| `POST /models`、`POST /model-batches` | 必填 | 不需要 |
| `POST /models/:id/targets`、`POST .../runs`、`continue`、`check`、`cancel`、target cancel、batch 操作 | 必填 | 不需要 |
| `PATCH /models/:id`、`DELETE /models/:id`、`POST /models/:id/publish`、`preview-confirm`、`promote` | 必填 | 必填（模型 `version`） |
| `POST /models/:id/revisions/:digest/review` | 必填 | 不需要（使用 `expectedReviewStatus`） |
| `POST /admin/model-library/releases/import/apply`、`profile/cutover` | 必填 | 不需要（使用 `planDigest`） |
| 读端点、导出、dry-run、preflight | 不使用 | 支持 `If-None-Match` → 304 |

### 11.7 模型库错误码

以下码注册到共享错误码表；HTTP 状态为固定映射，不因调用位置变化。

| code | HTTP | 场景 |
|---|---|---|
| `MODEL_SCOPE_INVALID` | 422 | 作用域与家庭不匹配；家庭作用域执行系统专属命令；家庭作用域使用系统模型命令 |
| `MODEL_TARGET_CONFLICT` | 409 | 同模型已有未终结 target；target 已有 run；target 状态不允许启动 |
| `MODEL_RUN_NOT_CANCELABLE` | 409 | Run 已 `succeeded`/`failed`，不可取消 |
| `MODEL_REVIEW_CONFLICT` | 409 | `expectedReviewStatus` 不匹配或并发审核后到者 |
| `MODEL_REVISION_NOT_PUBLISHABLE` | 409 | 发布门禁不满足：非本模型、未 `approved`、RuntimeProfile 非当前值、资产不完整 |
| `MODEL_NOT_PROMOTABLE` | 409 | 已是系统作用域；或缺少满足条件的 approved 当前 profile revision |
| `MODEL_IN_USE` | 409 | 硬删除命中引用；Problem 附 `references`（绑定数、活跃 target/run 数） |
| `MODEL_ASSET_INVALID` | 422 | 资产摘要/大小/校验不一致；同摘要不同内容；revision 资产缺失 |
| `MODEL_PROFILE_PREFLIGHT_GAP` | 422 | cutover 缺少映射或映射目标不满足 approved/当前 profile |
| `MODEL_PROFILE_PLAN_STALE` | 409 | cutover 计划摘要与当前状态不一致 |
| `MODEL_RELEASE_INVALID` | 422 | 发行物格式版本、manifest 摘要、结构或资产校验失败 |
| `MODEL_RELEASE_CONFLICT` | 409 | 作用域冲突、被引用删除、目标存活工作台；`details.conflicts[]` |
| `MODEL_RELEASE_PLAN_STALE` | 409 | apply 前目标状态变化，计划摘要不一致 |
| `MODEL_RELEASE_LOCKED` | 409 | 全局模型库写锁被其他导入/切换占用，非阻塞获取失败 |
| `CONFLICT` | 409 | 通用版本冲突；附 `current` 与 `currentVersion` |
| `PRECONDITION_REQUIRED` | 428 | 缺少 `If-Match` |
| `NOT_FOUND` | 404 | 模型/revision/资产/run 不存在或不可见；跨家庭统一 404 |
| `FORBIDDEN` | 403 | 管理命令无权限；只读成员写；非管理员执行环境级命令 |
| `VALIDATION_FAILED` | 422 | 请求 schema 非法 |
| `MODEL_VALIDATION_FAILED` | 422 | 内容链候选内容校验失败（沿用内容链错误码） |
| `MODEL_GENERATION_FAILED` | 422 | 生成执行失败（内容链错误码，经端口映射；Run 记录失败摘要） |
| `MODEL_BUDGET_EXCEEDED` | 429 | 生成预算耗尽（内容链错误码） |
| `MODEL_REFERENCE_UNSUPPORTED` | 415 | 参考输入格式不支持（内容链错误码） |
| `NOT_READY` / `INTERNAL` | 503 / 500 | 依赖未就绪 / 未预期错误 |

### 11.8 分页、筛选与排序

- 目录：`updatedAt DESC, id DESC`；筛选 `q`（名称/描述包含）、`category`、`tag`。
- 工作台模型列表：`updatedAt DESC, id DESC`；按 `scope`/`status` 筛选。
- 工作台 target/run：`createdAt DESC, id DESC`；可按 `status` 筛选。
- revision 列表：`createdAt DESC, contentDigest DESC`；可按 `reviewStatus` 筛选。
- 游标编码与校验沿用[数据与接口契约](./data-and-api.md) §6.5；非法游标 400 `INVALID_CURSOR`。

## 12. 失败语义矩阵

| 情形 | 语义 | 状态保证 |
|---|---|---|
| 请求体/schema 非法 | 400 / 422 `VALIDATION_FAILED` | 不写任何表 |
| 管理命令无权限 | 403 `FORBIDDEN` | 不写 |
| 跨家庭访问 / 不存在 / 不可见 | 404 `NOT_FOUND` | 不泄露存在性 |
| 作用域与家庭/命令不匹配 | 422 `MODEL_SCOPE_INVALID` | 不写 |
| 已存在未终结 target 或同 target 已有 run | 409 `MODEL_TARGET_CONFLICT` | 原状态保持 |
| 取消已终态 run | 409 `MODEL_RUN_NOT_CANCELABLE` | 原状态保持 |
| 审核状态前置不满足或并发审核 | 409 `MODEL_REVIEW_CONFLICT` | 原审核状态保持 |
| 发布门禁不满足 | 409 `MODEL_REVISION_NOT_PUBLISHABLE` | 当前指针不变 |
| 提升前置不满足 / 已是系统 | 409 `MODEL_NOT_PROMOTABLE` | 原作用域与指针不变 |
| 硬删除有绑定或活跃工作台 | 409 `MODEL_IN_USE`（附清单） | 不删除任何行 |
| 资产摘要/校验失败 | 422 `MODEL_ASSET_INVALID` | 不登记引用 |
| 导入格式/摘要/结构/资产失败 | 422 `MODEL_RELEASE_INVALID` | 在任何写入前失败 |
| 导入冲突（作用域/引用删除） | 409 `MODEL_RELEASE_CONFLICT` | 整包不应用 |
| 导入计划过期 | 409 `MODEL_RELEASE_PLAN_STALE` | 目标状态保持 |
| 全局模型库写锁不可得 | 409 `MODEL_RELEASE_LOCKED` | 不阻塞等待，目标状态保持 |
| cutover 有缺口 | 422 `MODEL_PROFILE_PREFLIGHT_GAP` | 当前值、指针与绑定不变 |
| cutover 计划过期/并发变化 | 409 `MODEL_PROFILE_PLAN_STALE` | 整体回滚 |
| 实体版本前置失败 | 428 / 409 `CONFLICT`（附当前资源与版本） | 不写 |
| 数据库/资产存储/任务端口不可用 | 503 `NOT_READY` / `INTERNAL` | 事务回滚 |
| 导出前置不满足（当前 revision 非当前 profile/缺资产） | 409 `MODEL_REVISION_NOT_PUBLISHABLE`（附缺口清单） | 不产生部分发行物 |
| 运行时模型不可用（缺资产/profile 不符/已删除） | 明确不可用 | 不替换占位、不复用近似内容 |

失败策略：fail-closed；不写半成品、不部分成功、不静默降级；冲突方重新读取当前状态后再决定；破坏性操作不自动重试。

## 13. 观测与运维边界

### 13.1 结构化日志

字段：`event`、`command`、`outcome`、`requestId`、`actorId`、`modelId`、`scope`、`contentDigest`、`catalogVersion`、`planDigest`、`errorCode`、`durationMs`、`deadlock`。日志不写模型描述正文、Source、资产字节、其他家庭标识或存储路径。

### 13.2 指标

| 指标 | 含义 |
|---|---|
| `model_published_total{scope}` | 发布/预览确认次数 |
| `model_draft_total` | 草稿模型数 |
| `model_pending_review_total` | 待审 revision 数 |
| `model_profile_stale_total` | 当前 profile 过期的当前 revision 数 |
| `model_asset_missing_total` | 当前或待发布内容缺资产数 |
| `model_binding_dangling_total` | 指向不可见/不存在 revision 的绑定数 |
| `model_run_active` / `model_import_active` | 进行中的 run 与导入 |
| `model_library_catalog_version` | 当前目录版本号（仅排障） |
| `model_release_total{result}` / `model_profile_cutover_total{result}` | 发行与切换结果 |
| `model_command_duration_seconds{command}` | 命令时延 |

指标是排障与容量依据，不是产品记录；健康视图只读，不展示发布记录、审核记录或删除记录。

### 13.3 健康视图

管理员只读健康视图包含：已发布模型数、草稿与待审 revision 数、当前 profile 过期的当前 revision 数、缺资产数、悬空绑定数、进行中的 run 与导入数、`catalog_version`、`active_runtime_profile`、`current_release_digest`。无数据时显示“状态不可用”，不把空值当作正常。

### 13.4 备份与恢复

- 数据库记录（模型、revision、资产清单与引用、当前指针、工作台终态记录）与资产字节分别由数据库备份与媒体备份覆盖；恢复后必须满足本文件全部不变量。
- 发行物只重建系统当前集与当前 revision，不能重建非当前 revision、家庭模型、工作台记录或物品绑定。
- 恢复不提供按先前时点读取目录的能力；当前指针与绑定以恢复时刻的备份为准。

## 14. 不变量

以下不变量覆盖模型库全部写路径，是可测试的契约：

1. `Model.id` 全局唯一、不可变、不复用；创建入口不接受客户端 `id`；作用域提升、revision 变化与发行物导入都不改变 `id`。
2. `scope` 与 `family_id` 恒匹配；`scope=system` 时 `family_id` 为空，`scope=family` 时必填。
3. 一个模型至多一个 `current_revision_digest`，且该摘要属于本模型。
4. 当前指针非空时，该 revision 在写入时满足 `approved`、RuntimeProfile 为当前值、资产完整；指针与 revision 的复合外键由数据库强制。
5. `(model_id, content_digest)` 唯一；内容列不可变；任何内容变化产生新摘要；审核状态不改变内容身份。
6. 同一模型同时至多一个未终结 target；每个 target 至多一个 run（0..1）；部分唯一索引对活跃 run 作并发兜底，应用层在启动前校验 target 尚无 run。
7. 审核时间与状态成对；同一决定重复提交是 no-op；审核不产生记录。
8. 发布、预览确认、元数据修改、提升、删除、导入、cutover 都使 `catalog_version` 恰好递增一次；失败命令不递增。
9. `library_state` 恰好一行；`current_release_digest` 要么为空，要么等于“最近一次成功导入且系统当前集随后未发生偏离的发行物”的 `manifestDigest`。
10. 硬删除前置为零绑定、零活跃 target/run；删除即行消失；没有删除标记、恢复入口与强制删除。
11. 提升仅 `family → system`，仅管理员执行；不复制模型或 revision；绑定与当前指针不变。
12. 发行物只包含已发布系统模型的当前 revision 与全量资产清单；不含家庭模型、草稿、非当前 revision、工作台记录与 Source。
13. 导入只接受 `runtimeProfile` 等于当前值的发行物；只有目标状态与发行物全量一致才 no-op；有引用删除整包失败；不触碰家庭作用域。
14. RuntimeProfile 切换必须经过 preflight；cutover 单事务完成当前值、当前指针与绑定迁移；提交后不存在指向非当前 profile 的当前指针或绑定。
15. 目录是当前态查询，没有按目录版本读取先前结果的入口；`catalog_version` 只用于缓存失效。
16. 资产按内容摘要寻址且不可变；revision 资产清单与媒体元数据一致、每个资产都有 revision 引用；已发布模型的当前 revision 资产完整。
17. 家庭隔离为谓词加查询过滤；跨家庭读取 404，不泄露存在性；普通成员不能管理系统模型。
18. 模型库不写领域审计；工作台终态记录可清理，清理不改变 revision、当前指针与绑定。

## 15. 扩展约束

实现映射的演进必须保持领域契约不变；以下扩展点在触发条件成立时按约束调整：

| 触发条件 | 允许的变化 | 必须保持 |
|---|---|---|
| 目录规模或资产数量超出单次全量清单承载 | 发行物改为分片或增量格式，导入仍按全量目标状态收敛 | 当前集语义、冲突 fail-closed、无发行记录 |
| 目录读压力增长 | 增加只读缓存或 CDN，缓存键仍含家庭与谓词 | 目录是当前态投影；`catalog_version` 只做失效 |
| 需要新的资产角色（如动画预览） | 扩展角色取值与 manifest 字段，旧角色语义不变 | 内容寻址、不可变、发行物全量资产清单 |
| 出现多 RuntimeProfile 并行需求 | 先改变边界与运行时契约；模型库不引入兼容矩阵 | 环境单一当前值、原子 cutover、无运行时多版本 |
| 出现多个管理员层级或分权需求 | 先改变角色模型，再扩展谓词 | 模型库只保留管理员/普通成员两种角色；审核仍是质量门 |
| 发行物需要携带草稿或非当前 revision | 重新定义发行物边界与冲突语义 | 当前集全量替换、家庭作用域不进入发行物 |

## 16. 相关文档

- 领域权威：[模型库](../backend/model-library.md) · [模型管理](../backend/model-management.md) · [模型系统](../backend/model-system.md)
- 内容链与端口：[模型与 AI](./model-and-ai.md) · [模型 Harness](./model-harness.md) · [Clay 模型生成器实现级设计](./clay-model-generator-design.md) · [模型生成](../backend/model-generation.md) · [模型评价](../backend/model-evaluation.md) · [模型渲染](../backend/model-rendering.md)
- 数据与存储：[数据与接口契约](./data-and-api.md) · [持久化](../backend/persistence.md) · [数据库架构原则](../backend/database-principles.md) · [数据库不变量](../backend/database-invariants.md) · [生成字典](../backend/schema.generated.md)
- 后端实现：[后端实现](./backend.md) · [API](../backend/api.md) · [媒体与模型](../backend/media-and-models.md) · [领域模型](../backend/domain-model.md)
- 界面与交互：[模型库页面设计](../../design/pages/models.md) · [管理台设计](../../design/06-admin-console.md)
- 测试与验收：[测试与质量](../backend/testing-and-quality.md) · [测试编排](./test-orchestrator.md)
