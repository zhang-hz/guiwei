# 领域模型（Domain Model）

> 归位 GUIWEI 的领域实体、聚合边界、关键字段语义、状态机、生命周期与可测试不变量。本文回答“数据代表什么、哪些操作必须原子、哪些关系是派生的”；表结构与索引见 [persistence.md](./persistence.md)，对外 DTO 见 [api.md](./api.md)，结构与容量算法细节见 [placement-and-capacity.md](./placement-and-capacity.md)。
>
> 需求依据：[需求分析](../requirements-analysis.md) DR-3.1～3.4、FR-2xx/3xx/4xx/5xx/6xx、C-03/C-05/C-07/C-08；决策依据 [架构决策](../decisions.md) ADR-108/114/115/117/118。
>
> 实现契约：枚举与状态机以[数据与接口契约](../implementation/data-and-api.md) §3 与 §7 为准，逐列 DDL 以迁移文件与[生成字典](./schema.generated.md)为准；事务与锁以[后端实现](../implementation/backend.md) §6 为准。本文只描述实体语义、聚合边界与不变量。
>
> **规则权威**（AGENTS.md §4.1）：业务规则（库存扣减、容量校验、状态迁移、位置与路径计算）的唯一权威在服务端；iPhone/iPad/PC 共用同一套客户端 Core，用共享纯函数做确定性副本，三端与平台层都不得另写一套规则。本文定义的实体语义与不变量即服务端权威口径，客户端 Core 的展示/预览必须由同一份共享实现驱动。

## 1. 目的与范围

| 本文负责 | 本文不负责（见） |
|----------|------------------|
| 实体语义、字段单位与可空性、稳定 id | 列类型、约束 DDL、索引、迁移（[persistence.md](./persistence.md)） |
| 聚合边界、事务边界、一致性方式 | 请求/响应 schema 与端点（[api.md](./api.md)） |
| 状态机与生命周期（创建/移动/软删/恢复/物理删除） | 上传/模型管线细节（[media-and-models.md](./media-and-models.md)） |
| 不变量清单（可测试） | 库存/商品操作细节（[inventory-and-catalog.md](./inventory-and-catalog.md)） |
| 确定性纯函数契约与共享方式 | 3D 渲染几何（[model-assets.md](./model-assets.md)） |

## 2. 术语与单位

| 术语 | 定义 | 单位/取值 |
|------|------|-----------|
| 家庭（Family） | 数据与权限的最高作用域 | — |
| 成员（Member） | 用户在某个家庭内的身份、角色与称呼 | 角色见 §4.2 |
| 格位（Cell） | 柜体结构确定性生成的最小空间单元 | `cell_key`；坐标归一化 0..1 |
| 收纳盒（Container） | 放在格位内或父盒内的收纳单元 | 类型 box/basket/divider/stack |
| 叠放（Placement） | 顶层容器在格位内的 `layer/column/units` 相对布局 | layer ≥0；units ≥1 |
| 物品（Item） | 用户记录的一件/一组东西 | `quantity` 为正整数 |
| 集合（Collection） | `quantity > 1` 的物品记录 | 可拆分，数量守恒 |
| 库存（Inventory） | 消耗品剩余量与计量 | 最小计量单位整数 |
| 批次（Lot） | 同一物品的一个生产/到期批次 | `batch`、`expires_at`、数量 |
| 流水（StockLog） | 库存操作不可变记录 | in/out/adjust |
| 商品目录（Product） | 条码对应的商品型号资料，不是库存 | scope：家庭/系统/第三方缓存 |
| 待归位（Inbox） | 无已放置祖先的物品/容器 | 派生状态，不落字段 |
| 件位（capacity unit） | 容量展示单位；只用于展示占用估算，不构成写入限制 | 由用户在柜体/层/收纳盒配置实际容量 |

尺寸一律厘米（cm）存储、展示带单位；时间 ISO-8601、存储 UTC、展示按家庭时区；金额分；`family_id` 在所有业务实体上存在（ADR-118）。

## 3. 领域全景与聚合边界

```
User ─ Passkey / PasswordCredential / RecoveryCode
Session
Family ─ Member / Invitation / FamilySettings
  └ Room ─ Cabinet ─ Structure(值对象) ─ Cell ─ Container(placement, 一层嵌套) ─ Item
                                               └ ItemPhoto / 模型绑定（引用模型库的 Model 与 Revision）
Item ─ Inventory ─ Lot / StockLog
Product ─ Barcode（商品型号资料，非实物）
Family ─ Reminder / Notification / AuditLog / Job
```

| 聚合根 | 聚合内实体/值对象 | 为什么是一个边界 | 事务边界 |
|--------|-------------------|------------------|----------|
| `User` | Passkey、PasswordCredential、RecoveryCode | 认证凭据一起变更、一起吊销 | 认证操作单事务 |
| `Session` | —（独立聚合） | 独立创建/吊销/过期，避免每请求加载用户聚合 | 单事务 |
| `Family` | Member、Invitation、FamilySettings | 成员与角色变更需与授权判断一致；邀请有独立有效期 | 单事务 |
| `Room` | — | 房间排序与删除需整体一致 | 单事务 |
| `Cabinet` | `CabinetStructure`（值对象）、`Cell`（物化）、`CabinetStructureRevision` | 结构编辑必须与格位物化、迁移同一事务 | **结构应用为显式 UoW**（跨 items/containers） |
| `Container` | 子容器（深度 ≤1）、`Placement`（值对象） | 整体移动/删除需连同子盒与放置一起生效 | 单事务；删除时跨 items |
| `Item` | ItemPhoto、模型覆盖参数 | 物品位置、状态、集合与照片作为一致性单元 | 单事务；移动跨 cabinet/container 校验 |
| `Inventory` | Lot、StockLog | 剩余量必须与批次汇总、流水一致；并发计数需行锁 | 单事务（行锁） |
| 模型库 | Model、Revision、Target、Batch、Run；不可变内容与当前发布指针 | 执行、质量门禁、审核、发布与发行分别表达；语义见[模型库](./model-library.md) | 单事务；发布/提升/删除/导入的原子性见模型库 |
| `Product` | Barcode 映射 | 目录资料与条码映射一起维护；被 Item 快照引用 | 单事务 |
| `Reminder` | — | 规则与启用状态；提醒本身为派生 | 单事务 |
| `AuditLog` | — | 只追加、不可由业务请求修改 | 与业务写同事务追加 |

**跨聚合规则**：同一事务内只允许一个聚合根被写为“主写”，其他聚合通过对方 service 显式 UoW 参与（例：结构应用由 `spaces` 编排，调用 `items`/`containers` 的移出方法）。派生数据（搜索索引、缩略图、嵌入、提醒、导出）写 `jobs` 最终一致（§12）。

## 4. 身份、家庭与权限

### 4.1 认证与会话实体

| 实体 | 关键字段（语义 / 可空性） | 稳定 id | 生命周期 |
|------|---------------------------|---------|----------|
| `User` | `login_id`（实例内唯一，密码兜底登录标识）、`display_name`（必填，家庭内展示）、`email`（可空，Passkey 可无邮箱）、`avatar_file_id`（可空）、`webauthn_user_handle`（稳定 16 字节，同一账号所有 Passkey 复用）、`locale`/`timezone`（必填，默认 zh-CN / Asia/Shanghai）、`status`（active/suspended/deleted） | `users.id` | 注册→活跃→停用→软删，删除前处理所有权 |
| `AuthChallenge` | `challenge_hash`（唯一；由挑战 id 派生）、`purpose`（register/login/recovery/device_approve）、`context_id`（扫码批准绑定票据，可空）、`user_handle`（注册 begin 生成，可空）、`expires_at`、`consumed_at`（可空） | `auth_challenges.id` | 生成→消费（一次一用，TTL 5 分钟；device_approve 为 60 秒）→过期行保留（无清理任务） |
| `PairRequest` | `device_code_hash`/`qr_secret_hash`（唯一摘要）、`user_code`（8 位 Base32）、`status`（pending/approved/denied/consumed/expired）、`pc_context`、`approved_by`/`session_id`（可空）、`expires_at` | `auth_pair_requests.id` | 创建→手机批准/拒绝→PC 兑换→消费；TTL 5 分钟，单次消费 |
| `Passkey` | `credential_id`（唯一，必填）、`public_key`、`counter`、`transports`、`aaguid`、`device_name`（可空） | `passkeys.id` | 注册→使用→吊销；用户可多把 |
| `PasswordCredential` | `password_hash`（Argon2id，参数版本化） | 与 user 1:1 | 设置→修改→移除；账号可以没有该行 |
| `RecoveryCode` | `hash_kind`（`sha256\|argon2id`）、`code_hash` 或 `code_hash_text`、`expires_at`（历史 SHA-256 码按迁移过期）、`used_at`（可空）；26 位 Base32 码一次性 | `recovery_codes.id` | 生成（明文展示一次）→使用→作废；可轮换（需当前密码或未使用恢复码验证） |
| `Session` | `token_hash`（唯一）、`user_agent`/`ip`（可空）、`created_at`/`last_seen_at`/`expires_at`、`revoked_at`（可空） | `sessions.id` | 创建→滑动续期→吊销/过期；轮换生成新行、旧行失效 |
| `Invitation` | `token_hash`（唯一）、`role`（editor/viewer）、`expires_at`、`max_uses`/`used_count`、`created_by` | `invitations.id` | 创建→（接受次数用尽/过期/撤销）→终态 |

**状态机**：邀请 = `active → accepted | expired | revoked | exhausted`（任一终态不可复用）；会话 = `active → revoked | expired`（轮换后旧会话标记 revoked）。邀请接受不做跨请求幂等：同一账号已在本家庭时返回 410 `INVITE_INVALID`，跨家庭返回 404；网络重试依赖 `Idempotency-Key` 重放首次响应，不重复建成员。

### 4.2 家庭、成员与角色

| 实体 | 关键字段 | 说明 |
|------|----------|------|
| `Family` | `name`、`settings`（AI 可用性/成员访问、容量默认值、时区、通知与目录设置等）、`owner_user_id`、`created_at`、`deleted_at` | `settings` 是家庭级开关的唯一来源 |
| `Member` | `family_id` + `user_id`（唯一）、`role`、`nickname`（家庭内称呼，可空） | 同一用户可加入多个家庭（多家庭预留）；一个家庭一个角色 |
| `UserPreferences` | `recent_searches`、`notification_prefs` | 个人偏好，不承载家庭级策略；外观偏好归 `families.settings.appearance`，AI 可用性由管理员按成员授予（BR-104），无逐人 opt-in |

角色与家庭内权限见 [auth-and-security.md](./auth-and-security.md)；领域层要求：任何成员变更事务后，下一次请求按新成员关系解析角色与会话有效性；角色实际变化同事务吊销目标成员在该家庭的会话。移除成员时保留其 `created_by` 等历史引用（用户可选匿名化），不得级联删除业务记录。

## 5. 空间、柜体与摆放

### 5.1 房间与柜子

| 实体 | 关键字段（语义 / 可空性） | 稳定 id | 生命周期 |
|------|---------------------------|---------|----------|
| `Room` | `name`、`icon`/`color`（可空）、`sort_order`、`cover_file_id`（可空）、`note`（可空） | `rooms.id` | 创建→排序→改名→软删（柜子需先迁移/删除） |
| `Cabinet` | `room_id`、`name`、`template`、`structure`（JSON，值对象）、`structure_revision`、`version`（乐观锁）、`cover_file_id`（可空）、`sort_order` | `cabinets.id` | 创建→结构编辑（revision 递增）→复制→软删（物品进待归位）→恢复/物理清理 |
| `CabinetStructureRevision` | `revision`、`structure_before`/`structure_after`、`migration_report`、`created_by` | `cabinet_structure_revisions.id` | 每次结构应用追加一条；长期保留 |

**柜体结构（值对象）**：`schema` 标识 + `generatorVersion` + `template` + `dimsCm {w,h,d}` + `sections[]`（`id`、`widthRatio`）+ `rows[]`（`id`、`heightRatio`、`kind`=shelf/drawer/hanging、`slots`、可选 `capacity`）+ `doors` + `material`。尺寸唯一来源是结构内 `dimsCm`，不另存重复列。**section/row 的 `id` 创建后不随插入/排序改变**，这是 `cell_key` 稳定的前提；分区 id 在柜体内唯一、行 id 在所属分区内唯一（`cell_key` 组合保证全局唯一）；`generatorVersion` 随结构生成器语义升级递增。

校验边界（服务端权威，共享 schema）：w/h/d 范围 30–300 / 30–300 / 15–100 cm；分区 1–4；`widthRatio` 与 `heightRatio` 各自和 = 1（±0.001）；每分区 1–12 行；`slots` 1–4（挂衣固定 1）；行总数 ≤20、格位总数 ≤200（FR-202）。

### 5.2 格位与容器

| 实体 | 关键字段 | 说明 |
|------|----------|------|
| `Cell` | `cabinet_id`、`cell_key`、`section_index`/`row_index`/`slot_index`、`kind`、归一化 `x/y/w/h`（0..1，原点左上）、`capacity_points`（展示配置）、`structure_revision`、`deleted_at` | 由结构确定性生成并物化；不独立增删，随结构迁移软删/恢复 |
| `Container` | `cabinet_id`、`cell_id`（可空）、`parent_container_id`（可空）、`kind`（box/basket/divider/stack）、`name`、`color`（可空）、`capacity_points`、`placement`（顶层容器：layer/column/units）、`depth`（0/1）、`sort_order`、`version` | 顶层容器（depth=0）绑定格位并参与格位叠放；子容器（depth=1）持久化 `cell_id` 为空、`parent_container_id` 指向顶层容器，参与父盒内部布局；嵌套深度 1 |

**容器状态与生命周期**：`创建 → 放入格位（顶层）或被指定父盒（子容器，depth=1）→ 移动（格位/父盒）→ 软删`。容器整体移动与删除都按整盒处理：内容物位置在单事务内同步，**任何删除策略都不得删除物品**（FR-304）。

**容器整体移动**：顶层盒移动到目标格位时，其直接子盒继续作为子盒、深度保持 1；跨柜移动同步子盒与全部活动物品（含子盒内）的 `cabinet_id`，容器内物品的 `cell_id` 保持为空（格位由容器链推导）。子盒自身移动到格位时脱离父盒，成为目标格位的顶层盒。移动到待归位时，被移动容器的 `cell_id` 清空、子盒保持嵌套（移动子盒自身时脱离父盒）、内部物品保留 `container_id`，`cabinet_id` 作为位置上下文保留。

**容器删除**：总为软删，`strategy` 决定内容物去向。`move_to_parent`（默认）下，顶层盒的直达物品回到原格位成为格位物品，直接子盒提升为同格位顶层盒并分配不与其它顶层盒冲突的叠放槽位（保留被删盒原槽位供回收站恢复，其余取该层空闲列，其它顶层盒槽位不变）；子盒删除时直达物品回到父盒。`inbox` 下，直达物品清空位置进入待归位，直接子盒提升为待归位顶层盒，子盒内物品随子盒保留。响应中的 `movedItems/movedContainers` 只计被删除盒直接持有的物品与直接子盒。

**子容器位置**：子容器不保存格位引用，持久化层 `cell_id` 为空、`parent_container_id` 指向顶层容器；读取 DTO 时 `cellKey` 取直接父容器所在格位。只有顶层容器写 `cell_id` 并参与格位叠放；创建子容器时父容器必须是同一格位的顶层容器，子容器不能继续作为父容器，嵌套深度上限为 1。

**叠放合法性**：同格位顶层容器按 `layer` 分层、层内 `column` 稳定排序、`units` 决定宽度比例；`(cell_id, layer, column)` 唯一。上层应有下层支撑、上层宽度不超过支撑宽度属于**软约束（警告）**：物理支撑需要几何求解，当前不阻止保存，仅提示（与 [placement-and-capacity.md](./placement-and-capacity.md) 一致）。

### 5.3 位置语义（唯一位置与待归位）

物品位置为三列：`cabinet_id`（上下文，可空）、`cell_id`（可空）、`container_id`（可空）。

- 直接放在格位：`cabinet_id` + `cell_id` 非空，`container_id` 为空。
- 放在收纳盒内：`container_id` 非空；**`cell_id` 为空**，格位由容器链推导（避免两份真相）。
- 无已放置祖先（`cell_id` 空且容器链根也没有 cell）= **待归位**；`cabinet_id` 仅保留上下文，用于“待归位属于哪个柜子”的展示。
- `cell_id` 与 `container_id` 至多一个非空（数据库 CHECK 兜底）。
- 待归位是**派生态**而非 `status` 字段，避免“状态与位置打架”。客户端 Core 的 `ItemStatus.pending` 映射到此派生态（迁移时归一）。

## 6. 物品、照片与模型绑定

| 实体 | 关键字段（语义 / 单位 / 可空性） | 说明 |
|------|----------------------------------|------|
| `Item` | `name`、`description`（可空）、`category_id`（可空）、`tags`、`quantity`（正整数，集合件数）、`unit`、`status`、位置三列（可空）、`brand`/`barcode`（可空）、`color`/`material`（可空）、`dimensions_cm`（可空）、`attributes`（扩展 JSONB）、`purchase_*`/`warranty_until`（可空）、`packaging`（可空）、`specs`、`inventory`（可空）、`model_id`/`model_revision_digest`（可空，绑定精确 revision）、内部模型展示参数（颜色、展示尺寸 cm、朝向）、`sort_order`、`last_used_at`（可空）、`split_from_item_id`（可空）、`version` | 位置/状态/集合/资产的唯一记录；收藏是成员级关系（`item_favorites`），不在物品行上 |
| `ItemPhoto` | `item_id`、`file_id`、`sort_order` | 照片只引用 `files`；原图与缩略图由 media 管理 |
| `ItemMove` | `item_id`、`from`/`to`（JSON）、`reason`（move/structure_migration/container_delete/split/inbox_restore/bulk_import）、`actor`、`at` | 位置变更历史，支撑最近归位与审计 |
| `BorrowRecord` | `item_id`、`borrower_member_id`/`borrower_name`（家庭外）、`quantity`、`out_at`、`due_at`（可空）、`returned_at`/`returned_by_member_id`（可空）、`version` | 借出不改变位置；归还后状态回 `stored`；同一物品最多一条未归还记录 |
| Model | `id`、`scope`、`family_id`、公开元数据、`current_revision`、`version` | 模型身份、作用域与当前发布指针；`id` 全局唯一不可变，`scope` 与 `family_id` 匹配，`current_revision` 属于本模型且满足发布条件（见[模型库](./model-library.md)） |
| 工作内容 | 目标、当前 Source、图片、测量与质量结论，归属于一个活动 Run | 同一 Run 内由新 Source 覆盖；待修改和检查未完成可保留；Run 终止后删除，不形成候选历史 |
| Revision | `model_id`、`content_digest`、`runtime_profile`、Source/IR 引用、资产清单、版本向量、测量、评价证据引用、`review_status` | 不可变内容版本；`(model_id, content_digest)` 唯一；内容列不可变，审核状态是当前元数据 |
| Target / Batch / Run | 生产目标、生产批次与生成运行；只引用模型，不复制作用域 | 工作台操作数据；不是发布或发行记录；终态可清理（见[模型管理](./model-management.md)） |

真实尺寸是对外物品信息，内部展示尺寸缺省时取模型推断的典型厘米尺寸，绑定时写入物品并跨场景复用。具体变换见[模型渲染](./model-rendering.md)；模型身份、revision、审核与当前发布指针见[模型库](./model-library.md)。模型库没有独立的审核记录或发布实体：审核状态与发布指针是 Model/Revision 上的当前值。

**物品状态机**（FR-405）：

```
创建 → stored（已归位）→ lent（借出）→ stored
stored → lost（丢失）→ stored（找回）
stored → discarded / donated（终态，记录保留可恢复）
wishlist（想买）→ stored（购入后录入）
```

`status` 与位置正交：借出物品仍保留位置记录（“家里有、被借走”）；`discarded/donated` 保留历史并软删。待归位不是状态。只读成员不能改变状态；借还写 `BorrowRecord`、状态事件与审计，逾期由服务端按 `due_at` 与当前时间派生（`GET /borrows?status=overdue`）。

**集合与拆分**（FR-403）：库存型物品不提供拆分（FR-505）；普通集合拆分数量守恒，默认 `keep_original`（原记录保留 1 件与历史/照片/借还，其余生成独立记录，名称加序号），幂等键必填，拆分写 `ItemMove(reason=split)` 与审计。

## 7. 库存、批次与流水

| 实体 | 关键字段（语义 / 单位 / 可空性） | 说明 |
|------|----------------------------------|------|
| `Inventory` | `item_id`（唯一，1:1）、`total`、`remaining`（整数最小单位）、`unit`、`low_threshold`（可空） | 库存与集合语义分离；存在库存则 `quantity` 与 `remaining` 同步（ADR-114）；有批次时 `remaining` 由批次汇总 |
| `Lot` | `item_id`（所有物品可填）、`batch_no`（可空）、`expires_at`（可空）、`quantity`（>0）、`note`（可空）、`version` | 库存型物品 `remaining = Σ lots.quantity`；非库存型物品批次仅信息记录；FEFO 只建议不强制（FR-502） |
| `StockLog` | `item_id`、`inventory_id`、`action`（in/out/adjust）、`amount`（带符号）、`note`（可空）、`request_id`、`by_member_id`、`at` | 只追加不可改；跨批次共享 `request_id`；支撑低库存、最近使用、消耗预测（FR-503） |

**操作语义**：取用 `take` 只从 `remaining` 扣减且不超取；补货 `restock` 同时增加 `total` 与 `remaining`（或写入指定批次）；盘点 `adjust` 把剩余量修正到实际值并写差异流水；拆包/拆零若跨单位需换算链（扩展）。每类操作必须带 `Idempotency-Key` 且事务内行锁，保证并发不超取（§10 INV-STOCK-3）。

**派生提醒**：低库存阈值 = `low_threshold ?? max(1, round(total * 0.25))`，`remaining ≤ threshold` 即低库存；临期 = 批次 `expires_at` 落在家庭时区的提醒窗口内；两者都是派生，不落“是否提醒”字段。口径由共享函数唯一实现，首页/列表/管理台必须同源（FR-504）。

## 8. 商品目录与条码

| 实体 | 关键字段 | 说明 |
|------|----------|------|
| `Product` | `scope`（family/system/third_party_cache）、`family_id`（family 时必填，其余可空）、`name`、`brand`、`manufacturer`、`category`、`description`、`specs`、`packaging`（outer/inner/base/perOuter/perInner/level）、`color`、`size`（cm）、`suggested_stock`、`suggested_place`（可空）、`tags`、`source_ref`（第三方 `showapi:<barcode>`）、`source_image_url`/`source_image_fetched_at`（服务端内部）、`status`（active/deprecated/merged）、`merged_into_id`、`version` | 商品资料不是库存；`source_image_url` 不进入客户端 DTO；`merged_into_id` 支持管理台合并（FR-604） |
| `Barcode` | `barcode`（EAN-13/UPC 归一化）、`product_id`、`is_primary` | 一个条码可对应多个商品条目（不同版本/包装），解析按家庭自建 → 系统/第三方正缓存优先级 |
| `LookupCache` | `barcode`、`source`、`payload`、`fetched_at`、`expires_at` | 仅保存第三方未收录结果，7 天有效；正缓存不进入此表 |

**规则**：条码只标识商品型号，不携带剩余量、有效期或价格；同一条码可对应多条 `Item`（不同批次/位置）（FR-603）。物品创建时对目录做**快照**（名称/品牌/厂家/分类/描述/规格/包装写进 Item，保留 barcode），目录变更或删除不自动改历史物品；未知条码回退手动，不阻塞。第三方查询可关闭，关闭后仅家庭自建 + 手动（FR-602/605）。

**第三方正缓存生命周期**：`scope='third_party_cache'` 的行以 `source_ref='showapi:<barcode>'` 写入，永久有效，不设过期时间、年龄上限或版本历史；`source_ref` 在 `third_party_cache` 上由 partial unique index 保证唯一，`product_barcodes` 维护条码映射。命中且 `source_image_url` 有效时不外呼；图片 URL 缺失或超过约 24 小时时，在同一次逻辑查询内调用 ShowAPI，成功则整条覆盖商品字段与图片 URL，失败保留旧字段、无图。未收录结果写入 `catalog_lookup_cache` 并保留 7 天。

**第三方目录删除**：管理台对 `third_party_cache` 只读并可硬删除；删除要求 admin、`If-Match` 与审计，移除正缓存行与条码映射并清理对应未收录负缓存，不触碰已创建物品与家庭商品；删除后下一次查询重新请求 ShowAPI。不提供第三方目录编辑。

## 9. 提醒、审计、任务与 Run

| 实体 | 关键字段 | 说明 |
|------|----------|------|
| `Reminder` | `type`（low_stock/expiring/borrow_due/inbox/seasonal）、`target_type`/`target_id`（可空）、`rule`（如提前天数、重复规则）、`enabled`、`next_run_at` | 规则与派生服务；站内提醒不依赖 Push（ADR-110） |
| `Notification` | `family_id`、`member_id`（可空=家庭广播）、`kind`、`target`、`state`（unread/read/dismissed/handled）、`created_at` | 首页提醒卡与提醒列表的唯一来源 |
| `AuditLog` | `actor_user_id`（可空）、`action`、`entity_type`/`entity_id`、`summary`（脱敏前后字段）、`request_id`、`ip`/`user_agent`、`at` | 只追加；业务请求不可删改；保留策略见 persistence |
| `Job` | `type`、`payload`、`status`、`run_at`、`attempts`、`max_attempts`、`progress`/`stage`、`idempotency_key` | 执行队列；状态机见 [jobs-and-events.md](./jobs-and-events.md) |
| `Run` | `job_id`、`profile`、`status`、`input`/`output`/`error`、`checkpoint` | AI 生产运行；可 `waiting_human` |
| `RunStep` | `run_id`、`seq`、`type`、`data` | 模型/工具/人工步骤；30 天过程日志 |

提醒的“已处理/忽略”写入 `Notification.state`，不影响派生口径；重复派生同一提醒不重复打扰（按 target+窗口去重）。

## 10. 不变量与失败策略（可测试）

| 编号 | 不变量 | 验证方式 |
|------|--------|----------|
| INV-TEN-1 | 所有业务实体带 `family_id`；跨家庭资源一律 404，且 `family_id` 不可由请求体指定 | 授权矩阵测试 |
| INV-USER-1 | 用户至少一种可用认证方式；被停用/删除后会话失效 | 认证测试 |
| INV-INV-1 | 邀请 token 只存哈希；过期/用尽/撤销不可用；重复接受幂等 | 邀请测试 |
| INV-SESS-1 | 会话 token 只存哈希；吊销/轮换后旧 token 立即失效 | 会话测试 |
| INV-SPACE-1 | 柜子与房间同家庭；结构 JSON 满足 §5.1 校验边界 | schema 测试 |
| INV-CELL-1 | `cell_key` **全局唯一**（软删不占位）：`cab-{cabinetShortId}-s{sectionId}:r{rowId}:c{slot}`；含柜体短 id，与位置序号无关；服务端按前缀解析柜体并校验家庭 | 属性测试 + 唯一索引 |
| INV-CELL-2 | 活动格位的 key、分区/行/格序号、kind、坐标、容量与结构修订号均与共享 `generateCells` 输出逐项一致 | 结构 apply 事务内断言 + golden 测试 |
| INV-STRUCT-1 | 结构变更前后物品总数不变；丢失格位的物品进待归位；不静默删物品 | 迁移用例矩阵 |
| INV-STRUCT-2 | A→B→A 往返后物品可回到原格（软删格位复用）；结构变更整体回滚不留半成品 | 属性/集成测试 |
| INV-CONT-1 | 容器嵌套深度 ≤1；子容器 `cell_id` 为空并以 `parent_container_id` 定位；`cell_id` 与 `parent_container_id` 不可同时非空 | CHECK + 测试 |
| INV-CONT-2 | 同格位顶层容器 `(layer, column)` 唯一；排序按整组重排生效 | 唯一约束 + 并发测试 |
| INV-CONT-3 | 删除容器后其物品仍可用（上移或进待归位），物品总数不变 | 集成测试 |
| INV-PLACE-1 | 一个物品最多一个位置；`cell_id` 与 `container_id` 至多一个非空 | CHECK + 测试 |
| INV-PLACE-2 | 无已放置祖先 = 待归位（派生）；待归位计数可见 | 查询测试 |
| INV-CAP-1 | `itemUnits = min(4, max(1, ceil(quantity/3)))`；`used = Σ直接物品件位 + Σ顶层容器件位`；容量只用于展示估算，任何写入都不因容量被拒绝，也不产生容量错误 | 纯函数 + API 测试 |
| INV-CAP-2 | 容量超限不影响数据可见性；渲染上限与容量互不参与对方计算 | 契约测试 |
| INV-ITEM-1 | 库存型物品 `quantity` 与 `inventory.remaining` 同步；非库存物品无库存字段 | 领域服务测试 |
| INV-ITEM-2 | 借出/丢失不改变位置；状态与位置正交 | 状态机测试 |
| INV-SPLIT-1 | 拆分数量守恒；库存型物品禁止拆分；拆分幂等 | 集成测试 |
| INV-STOCK-1 | `0 ≤ remaining ≤ total`；库存型物品有批次时 `remaining = Σ item_lots.quantity` | CHECK + 测试 |
| INV-STOCK-2 | 每次库存操作恰好一条流水；流水不可变 | 集成测试 |
| INV-STOCK-3 | 并发取用不超取；同幂等键重放不重复扣减 | 并发/幂等测试 |
| INV-STOCK-4 | 低库存阈值口径全端一致（共享函数） | 契约测试 |
| INV-CAT-1 | 条码 EAN-13/EAN-8/UPC-A/UPC-E 校验通过才查询；条码不携带库存/价格 | 纯函数 + API 测试 |
| INV-CAT-2 | 物品对目录做快照；目录更新或删除不改历史物品 | 测试 |
| INV-CAT-3 | 家庭自建优先；第三方失败回退手动；未收录负缓存 7 天 | 适配器测试 |
| INV-CAT-4 | `third_party_cache` 正缓存永久有效，`source_ref` 唯一；同一条码最多一条正缓存 | 唯一索引 + 缓存测试 |
| INV-CAT-5 | 图片 URL 缺失或超过约 24 小时时同一次逻辑查询刷新并整条覆盖；失败保留旧字段、无图；一次弹窗最多 2 次 HTTP 尝试 | 外呼计数 + 缓存测试 |
| INV-CAT-6 | 第三方目录只读 + 硬删除只作用于 `third_party_cache`，写审计且不影响已创建物品 | API/权限/审计测试 |
| INV-MODEL-1 | 模型 `id` 全局唯一不可变、不复用；revision 以 `(model_id, content_digest)` 唯一且内容不可变；当前发布 revision 唯一且必须 approved、RuntimeProfile 当前、资产完整 | 契约与跨层测试 |
| INV-MODEL-2 | 家庭模型提升为系统模型不换 `id`、revision 与绑定；硬删除前无物品绑定与活跃 target/run；跨家庭读取返回 404 | 提升/删除/授权测试 |
| INV-SEARCH-1 | 索引可重建；索引延迟不阻塞写；删除/移动后结果路径最终一致 | 重建测试 |
| INV-AUDIT-1 | 审计只追加；写审计与业务变更同事务 | 事务测试 |

**失败策略**：违反上述不变量的写操作一律拒绝并整体回滚，返回 409（冲突/容量/库存）或 422（结构/位置/拆分校验），不得「部分成功 + 警告跳过」；派生数据失败（索引、缩略图、嵌入、提醒）不回滚业务写，但必须可重试且可观测，最终由修复任务收敛（§12）。失败模式目录见 [edge-cases-and-failures.md](./edge-cases-and-failures.md)。

## 11. 确定性纯函数契约

以下函数位于 `packages/shared`，服务端与浏览器共用同一实现（ADR-117）；函数语义变更视为契约变更，必须同步 golden 快照与迁移说明。

| 函数 | 输入 | 输出 | 用途 |
|------|------|------|------|
| `generateCells(cabinetId, structure, revision)` | 柜体标识、结构值对象、结构修订号 | `CellDTO[]`（key、索引、kind、x/y/w/h、capacityPoints、revision） | 服务端物化格位；前端 3D/2D 生成同一格位 |
| `buildCellKey` / `parseCellKey` | 柜体 id + 结构内稳定 section/row id + slot 序号 | 全局唯一 `cellKey`（`cab-<短id>-s<sectionId>:r<rowId>:c<slot>`）与解析结果 | 结构迁移比较、深链 |
| `resolveStackPlacement(container)` | 容器的 placement 或旧 `stackIndex` | 归一化 `{layer, column, units}` | 兼容旧数据、统一布局输入 |
| `layoutContainerStack(containers)` | 同格位顶层容器列表 | `{slots[{containerId,layer,column,units,xRatio,widthRatio,layerHeightRatio}], layerCount}` | 3D 布局、列表顺序、容量展示 |
| `itemUnits(item)` / `containerUnits(container)` | 数量/类型 | 件位（数值） | 容量计算与管理台统计 |
| `cellCapacity(kind, override)` / `containerCapacity(kind, override)` | 类型与可选覆盖值 | 件位（展示值） | 容量展示与 UI 预览 |
| `usedUnitsOf(target, items, containers)` | 格位或容器、其内容 | 已用件位 | 展示计算与管理台统计 |
| `validateStructure(structure)` | 结构 JSON | `{ok, errors[], stats}` | `POST /structure/validate` 与保存前校验 |
| `diffStructureCells(old, new)` | 旧/新结构 | `{kept, added, removed}` | 迁移预检与迁移执行 |
| `formatLocationPath(...)` | 房间/柜子/格位/容器链 | 一致的中文路径文本；无有效位置时固定返回「待归位」，不拼接上下文 | 物品详情、找物结果、面包屑 |
| `validateBarcode(raw)` | 字符串 | `{ok, normalized, format}` | 扫码输入、商品查询前校验 |
| `stockState(inventory, lots, now)` | 库存、批次、当前时间（家庭时区） | `{low, expiring, expired, threshold}` | 提醒与全端口径 |

**确定性约束**：相同输入必须产生逐字节相同输出（不依赖当前时间、随机数、迭代顺序）；输入顺序变化时输出按稳定键排序；数值一律使用整数件位或明确小数位。浏览器用这些函数做即时展示，服务端用它们做展示计算与统计，二者不允许出现第二套算法。

**消费方与平台边界**：上述函数与 schema 同时被服务端模块与客户端 Core（iPhone/iPad/PC 共用的 store、`core/stock`、`core/itemQuery` 等）消费；唯一 `PRIMARY_NAV`、导航表面（底栏/顶栏/侧栏/桌面工作台）、布局与输入差异只存在于客户端 `platform/` 与壳层，不得改变函数语义或在任一平台复制规则。服务端是权威，客户端 Core 是确定性副本（AGENTS.md §4.1）。

## 12. 聚合间一致性

| 操作 | 涉及聚合 | 一致性方式 |
|------|----------|------------|
| 结构 validate/apply | Cabinet + Cell + Item + Container | 单事务显式 UoW：`spaces` 编排，调用 items/containers service 移出，写 revision 与审计；失败整体回滚 |
| 物品移动 | Item + Cell/Container（容量） | 单事务：校验目标容量/合法性 → 更新位置 → 写 `ItemMove` 与审计 |
| 容器删除/整体移动 | Container + Item | 单事务 UoW：先处理子对象，再删除/移动容器，永不级联删物品 |
| 集合拆分 | Item（+ ItemPhoto/ItemMove） | 单事务，数量守恒，幂等键 |
| 库存操作 | Inventory + Lot + StockLog（+ Item.quantity 同步） | 单事务行锁；`items` 只通过 service 同步数量 |
| 物品创建（扫码/条码） | Item + Product（只读）+ Media（商品图）；AI 新建路径还涉及模型建议 | 单事务写 Item 快照；商品图经 `POST /catalog/barcode/prepare` 读取缓存并下载，失败跳过；模型建议只做默认预选，绑定在物品创建成功后 best-effort 执行，失败不回滚物品 |
| 第三方正缓存刷新 | Product（third_party_cache） | 同一次逻辑查询内整条覆盖商品字段与图片 URL；外部调用在事务外，写缓存单事务；失败保留旧字段、无图；不保留版本 |
| 第三方目录硬删除 | Product + Barcode | 单事务删除 `third_party_cache` 行与条码映射并写审计；不触碰已创建物品与家庭商品；下一次查询重新外呼 |
| 删除/恢复 | 业务聚合 + 引用检查 | 软删 → 回收站窗口 → 物理清理任务（先检查文件/模型引用） |

| 派生数据 | 触发 | 允许延迟 | 失败修复 |
|----------|------|----------|----------|
| 搜索索引/嵌入 | 物品写操作后写 `jobs`（item.created/updated/deleted/moved） | 秒级 | 重建任务 + 幂等 upsert |
| 缩略图/媒体派生 | 媒体上传完成写 `jobs` | 秒级 | 重试任务 |
| 模型审核与发布 | 管理员审核通过后发布当前指针 | 即时 | 重新发布；失败保持原指针 |
| 模型提升 / 硬删除 / 导入 | 管理员命令 | 即时；导入为单事务全量替换系统集 | 冲突时重新读取状态后处置；删除要求引用归零（见[模型库](./model-library.md)） |
| 提醒/通知 | Worker 定时器 + 派生查询 | 分钟级 | 重新派生（幂等去重） |
| 导出产物 | 任务 | 分钟级 | 重新导出 |
| 审计投影（管理台） | 业务写同事务写审计 | 即时 | 不适用（审计是事实） |

## 13. 备选与取舍

| 主题 | 当前选择 | 理由 | 替代方案与代价 | 重访条件 |
|------|----------|------|----------------|----------|
| 库存存储 | `inventory` 独立表 + `lots` 表 + `stock_logs` 表 | 需要低库存查询、批次过期、并发行锁、流水审计（FR-501～504） | `items.inventory` JSONB：查询/约束/锁弱，流水仍需表 | 若库存语义被证明过度复杂，可隐藏 UI 但保留表（ADR-114 重访） |
| 空间层级 | 邻接外键（room→cabinet）+ 物化格位（cell 由结构生成） | 层级固定四层，无通用树需求；格位需要 FK 与容量字段 | 物化路径/闭包表：为固定层级增加复杂度；通用树：无需求 | 出现“货架分区/子柜”等新层级时评估 |
| 结构存储 | 结构 JSONB + revision 快照 | 结构整体读写、2D/3D/格位同源；只需按柜读取 | 完全关系化（sections/rows 表）：读写繁琐、收益低 | 需要跨柜统计结构字段时再列化部分字段 |
| 容器叠放 | 显式 `layer/column/units` 列（DTO 输出为 `placement` 对象） | 需要唯一约束、排序、索引与布局纯函数 | JSONB 放置：约束与排序困难 | 需要自由坐标/旋转/多边形占位时扩展字段 |
| 批次 | 独立 `lots` 表 | 一个物品多批次、临期查询、FEFO 扩展（FR-502） | `expiry_date` 单字段：无法表达多批次；JSONB：查询弱 | 若默认不启用批次，保留表但可选写入 |
| 商品目录关系 | Item 存目录快照 + barcode 保留 | 目录会变，历史物品不能被改写（FR-603/604） | Item 外键引用可更新 Product：历史语义漂移、删除受限 | 需要“同款聚合统计”时增加 `product_id` 引用作补充 |
| 收藏 | 按成员保存：`item_favorites(member_id, item_id)` | 多成员家庭各自收藏，API 返回当前成员 `isFavorite`（ADR-145） | 家庭级布尔：需要共享收藏时 | 用户反馈需要共享收藏时 |
| 待归位 | 位置派生，不落状态字段 | 避免位置与状态两份真相（FR-203） | `status=pending`：与位置冲突、易漏改 | 不重访（派生是正确方向） |
| 位置唯一 | Item 上三列 + CHECK | 读路径简单（无需 JOIN 放置表）、约束直接 | 独立 placement 表：多一次 JOIN、但可挂历史 | 需要物品多位置/多家庭共享时评估 |

## 14. 边界与扩展点

> 以下为能力边界与扩展触发条件，不进入当前实现依据；重访条件见[架构决策](../decisions.md)。

| # | 问题 | 影响 | 关联 |
|---|------|------|------|
| Q1 | 收藏按成员还是家庭共享？ | 数据模型与 API 契约 | FR-405、§13 |
| Q2 | 批次是否对全部库存型物品默认启用（还是可选）？ | 表单复杂度、库存不变量 | OQ-05、FR-502 |
| Q3 | 借还记录是否支持家庭外借出人与到期提醒？ | 状态机与提醒类型 | FR-405、P1 |
| Q4 | 容量配置的粒度（柜体/层/收纳盒）与默认值来源；只展示不限制的 UI 口径 | 容量展示 | FR-301、[placement-and-capacity.md](./placement-and-capacity.md) |
| Q5 | 结构迁移时被移除格位的顶层容器：进待归位后是否提供“一键建议新格位”？ | 交互与迁移体验 | FR-203、P1 |
| Q6 | 商品目录合并重复后，历史物品快照是否需要标记 `merged_into`？ | 管理台语义 | FR-604 |
| Q7 | `wishlist`（想买）/`donated`/`discarded` 是否暴露 UI？ | 状态范围 | FR-405 |
| Q8 | 待归位是否按柜子分组展示（保留 cabinet 上下文）？ | 查询与页面结构 | FR-203 |
| Q9 | 成员移除/用户注销后 `created_by` 引用保留为匿名还是软删用户？ | 审计与隐私 | FR-106、FR-1103 |
| Q10 | 客户端 Core 允许在本地派生哪些状态（只读投影 vs 可写草稿）的边界，与共享包的版本一致性策略 | 三端实现一致性 | AGENTS.md §4.1、NFR-401 |

## 15. 交叉引用

- 表结构、约束、索引、事务、迁移、保留： [persistence.md](./persistence.md)
- 端点与 DTO（与浏览器 DataSource 字段对齐）： [api.md](./api.md)
- 结构生成、叠放布局、容量校验与结构迁移： [placement-and-capacity.md](./placement-and-capacity.md)
- 库存操作、批次与商品目录适配： [inventory-and-catalog.md](./inventory-and-catalog.md)
- 任务状态机与 Run： [jobs-and-events.md](./jobs-and-events.md)
- 模型库领域架构：[模型库](./model-library.md) · 管理操作：[模型管理](./model-management.md)
- 模型格式、IR v2 与生成：[model-format.md](./model-format.md)、[model-generation.md](./model-generation.md)、[模型资产与上传](./media-and-models.md)
- 模型内容库： [model-assets.md](./model-assets.md)
- 位置模型与摆放/容量：[摆放与容量](./placement-and-capacity.md)（含可视化布局模型）；库存/批次/商品目录：[库存与商品](./inventory-and-catalog.md)
- 认证与角色权限： [auth-and-security.md](./auth-and-security.md) · 任务与失败策略： [edge-cases-and-failures.md](./edge-cases-and-failures.md)
