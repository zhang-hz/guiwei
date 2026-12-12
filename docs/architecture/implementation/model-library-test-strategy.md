# 模型库测试策略与验收矩阵

本文把[模型库](../backend/model-library.md)的领域不变量与[模型库实现级详细设计](./model-library.md)的工程契约转成可执行的测试设计：分层归属、关键断言、负向与冲突矩阵、夹具隔离与证据口径。它回答“证明什么、在哪一层证明、失败时断言什么”，不定义测试代码、runner、适配器命令或执行顺序；这些由[测试与质量](../backend/testing-and-quality.md)、[测试编排](./test-orchestrator.md)与[CI 测试体系](../operations/ci-test-strategy.md)承载。

测试设计的权威顺序：领域语义以[模型库](../backend/model-library.md)与[模型管理](../backend/model-management.md)为准；聚合字段、端点、事务序列、锁序、错误码与发行物结构以[模型库实现级详细设计](./model-library.md)为准；错误码注册与跨域契约用例以[数据与接口契约](./data-and-api.md)为准；内容生产链（生成、编译、渲染、评价）的内部由模型系统专题与其回归门禁覆盖，本文只定义端口两侧的契约。

## 1. 边界与原则

### 1.1 覆盖什么

1. **写路径**：创建模型、修改公开元数据、创建 target/batch、启动/取消 run、登记候选 revision、审核、发布、家庭预览确认、家庭 → 系统提升、硬删除、发行物导入、RuntimeProfile cutover。
2. **读路径**：系统目录、家庭目录、模型详情、revision manifest、内容寻址资产、工作台视图、发行预演计划、Profile 计划、健康视图。
3. **横切契约**：作用域归一、权限谓词与家庭隔离、`current_revision_digest` 当前指针、`catalog_version` 与 ETag、幂等与冲突、单事务原子性、资产完整性、删除引用守卫。
4. **端口边界**：内容生产链端口、物品绑定端口、媒体资产端口、身份端口、任务端口在调用方一侧的入参、回调与失败映射。

### 1.2 不覆盖什么

- **内容链内部**：六阶段生成、编译、五视图渲染、评价规则与质量阈值由内容链专题与 `render` 门禁覆盖；模型库测试只断言端口返回值的完整性与模型库自身的校验，不重跑内容链内部断言。
- **物品域内部**：物品 CRUD、绑定列表语义、实例参数展示归物品域；模型库只验证绑定端口在调用方事务内的参与方式与删除守卫。
- **发布、审核、删除与发行历史**：这些持久概念不存在，测试断言的是“没有对应端点、表、UI 入口与恢复路径”，而不是历史行为；取消发布、下架、归档与软删除同样不存在，已发布且有绑定的模型只能发布修正后的 revision，或先解绑再硬删除。
- **应用发布与运维**：镜像、部署、备份与恢复按运维文档验证；本文只覆盖数据库与资产在当前事务边界内的表现。

### 1.3 测试原则

- **服务端权威**：权限、状态迁移、当前指针、发布门禁与删除守卫必须在服务端与数据库层证明，不能只靠组件或端到端断言。
- **真实事务证明原子性**：影响环境级状态的命令（发布、预览确认、提升、删除、导入、cutover）在一次性 PostgreSQL 上验证真实锁、约束与回滚，不用内存替身替代。
- **端口替身只到边界**：内容链、绑定与媒体端口用契约替身返回契约形状的数据与失败，不复制或模拟其内部阶段。
- **fail-closed 有后置断言**：每个失败用例除断言错误码外，还必须断言模型行、当前指针、审核状态、绑定、目录版本号与资产引用没有部分写入。
- **确定性夹具**：固定内容摘要、合成身份与可注入时钟，禁止真实用户数据、生产媒体与外部下载；不依赖执行顺序与真实等待。

## 2. 分层与运行归属

模型库不新增适配器或 profile；测试按既有分层目录组织，由 `unit`、`db`、`e2e` 适配器选择运行。

| 层级 | 验证对象 | 测试组织位置 | 运行 profile（适配器） | 主要证据 |
|---|---|---|---|---|
| 纯领域 | 作用域归一、发布门禁谓词、目录投影谓词、状态机、canonical 摘要与计划映射纯函数 | 被测包同目录单测与 `tests/unit` | `fast`/`ci`/`release`（`unit`） | 用例计数、属性反例、golden 摘要向量 |
| 端口契约 | 内容链回调、绑定端口事务参与、媒体资产端口、身份端口 | 被测模块单测与 `tests/unit` 契约替身 | `fast`/`ci`/`release`（`unit`） | 端口调用序列、入参形状、错误码映射 |
| 数据库事务与约束 | CHECK/复合外键/部分唯一索引、级联、行锁、锁序、回滚 | `tests/integration`、`apps/*/test/integration` | `db`/`release`（`db`） | 行状态、事务结果、迁移与对账检查全 0 |
| API 与授权 | 端点语义、Problem+JSON、`If-Match`、`Idempotency-Key`、ETag/304、分页、家庭隔离 | `apps/api/test/integration` 与 `tests/integration` | `db`/`release`（`db`） | 状态码、响应头、错误码、body 字段 |
| UI 组件 | 目录、工作台、详情、预览、Run 面板、删除阻塞、提升、发行计划、Profile 计划 | `apps/web` 组件测试（jsdom） | `fast`/`ci`/`release`（`unit`） | 渲染快照、交互断言、状态矩阵 |
| 发行链往返 | 导出 → dry-run → apply → no-op、目标删除、双向收敛 | `tests/integration` | `db`/`release`（`db`） | `manifestDigest`、`planDigest`、差异清单、目标系统集 |
| RuntimeProfile | preflight 缺口、映射、cutover 全成或全败 | `tests/integration` | `db`/`release`（`db`） | 协议映射、绑定计数、切换后一致性 |
| 浏览器旅程 | 家庭生成确认、系统审核发布、删除阻塞、提升、发行链与切换操作面 | `tests/e2e` | `e2e`/`release`（`e2e`） | trace、截图、console/pageerror、网络白名单证据 |
| 内容链内部 | 六阶段、编译、渲染 golden、评价阻断 | 内容链既有测试 | `render`/`ci` | 内容链回归与 golden 清单 |

约束：

- 数据库、API 与发行链/切换用例只在编排器提供的一次性 PostgreSQL 上运行，串行、单实例；不得连接共享开发库、演示库或公网数据库。
- 浏览器旅程只经隔离浏览器入口运行，遵守单实例、网络白名单与凭证禁止规则；软件渲染只证明画质不变量与交互，不冒充真机帧时间。
- 同一时间全机只允许一个测试运行；模型库用例不得借并行窗口与其他测试共享数据库或浏览器。

### 2.1 自动化覆盖边界与显式缺口

- **e2e 覆盖边界**：`e2e` 适配器执行 `smoke`、`isolation`、`bundle` 三个登录前浏览器旅程（无认证后端、无真实会话）；DEV 预览页面检查不能替代登录后模型库主链路。
- **`E2E-MODEL-01`～`05` 状态为 pending**：家庭生成确认与绑定、管理员系统审核发布、删除阻塞、家庭 → 系统提升、发行链与 RuntimeProfile 操作均未自动化。旅程目录（`tests/e2e/journeys/catalog.mjs`）以 `pending` 记录原因；模拟旧 `/models/jobs|generate|runs` 端点的浏览器检查不得注册，也不得作为覆盖证据。
- **不得推断通过**：`ci`/`db`/`render`/`release` 中的 API、事务或组件断言不能替代登录后浏览器旅程；模型库主链路的发布门禁不得宣称 e2e 覆盖通过。该链路需要认证的一次性后端、合成会话与受控清理，前提满足后随 `e2e` 适配器逐条转正。
- **UI 单测覆盖范围**（`apps/web`，随 `unit` 适配器运行）：视图模型状态映射（角色/作用域/current 状态/target/run/review/batch/错误码/详情不可用原因）在 `features/model-library/view-model.test.ts`；目录卡与网格、页签内容（目录/工作台/空态/只读角色/加载更多/行主操作）在组件测试；详情面板角色态与危险区、删除/提升/发布/预览确认确认层、发行冲突与 Profile preflight 计划展示在组件测试。RunPanel/BatchPanel/导入表单/Run 轮询等交互不在覆盖范围内，符合覆盖条件前不得声称 ML-UI-01～07 全部通过。

## 3. 关键断言矩阵

编号用于交叉引用；`CT-*` 是[数据与接口契约](./data-and-api.md) §9 注册的跨域契约用例，`E2E-MODEL-*` 与 `PT-MODEL-*` 在[测试与质量](../backend/testing-and-quality.md)定义。

### 3.1 身份、作用域与当前指针

| 编号 | 断言 | 层级 | 通过标准与关联契约 |
|---|---|---|---|
| ML-DOM-01 | `scope` 与 `family_id` 恒匹配：`system` 时空、`family` 时必填；创建家庭模型取会话家庭，客户端提交的 `family_id` 不参与授权 | unit | 非法组合被谓词拒绝；请求体家庭标识被拒绝（400/422）；CT-09 |
| ML-DOM-02 | 发布门禁谓词：revision 属于本模型、`approved`、RuntimeProfile 为当前值、资产完整，四者缺一不可 | unit | 四条独立拒绝路径；谓词与发布/预览确认共用 |
| ML-DB-01 | 数据库强制：`(scope='system') = (family_id IS NULL)`、当前指针复合外键属于本模型、未终结 target 唯一、每个 target 至多一个 run（活跃 run 部分唯一索引作并发兜底）、审核状态与时间成对、指针与发布时间成对 | db | 违例插入失败；迁移后结构快照一致 |
| ML-DB-02 | 发布是单事务移动当前指针：写 `published_at/by`、`version+1`、`catalog_version+1`；同一 revision 重放 no-op；不同 revision 并发后到 409 | db | 任意时刻至多一个当前指针；失败时指针与目录版本不变；CT-09 |
| ML-DOM-03 | 目录投影谓词：仅已发布、当前 RuntimeProfile、资产完整且在可见范围内的模型进入目录；排序、分页与筛选是纯函数 | unit | 草稿、Profile 过期、缺资产与跨家庭行不出现；CT-24 |
| ML-API-01 | 目录、详情与 manifest 的 ETag 派生与条件请求：目录 `catalog_version` 与谓词共同派生，详情与 revision manifest 按模型版本/摘要派生；资产按摘要长期缓存 | db | 谓词不变且内容未变时 `If-None-Match` 返回 304 并保留 ETag；家庭目录缓存键含家庭与用户身份；CT-24 |
| ML-API-02 | `catalog_version` 在发布、预览确认、元数据修改、提升、删除、导入与 cutover 中恰好递增一次；审核、生产与读路径不递增；失败命令不递增；元数据修改立即生效，但不产生 revision、不触发审核、不改变当前指针与绑定 | db | 事件矩阵逐项断言差值为 1；失败用例断言零变化；CT-24 |
| ML-DB-03 | 目录读在单个只读事务中同时读取版本号与结果集；没有按目录版本读取先前结果的端点或表 | db | ETag 与内容一致；不存在目录历史端点；CT-24 |

### 3.2 权限与家庭隔离

| 编号 | 断言 | 层级 | 通过标准与关联契约 |
|---|---|---|---|
| ML-API-03 | 系统作用域管理写（创建、生产、审核、发布、删除、提升、导入导出、cutover、资产暂存）只允许管理员；普通成员与 viewer 返回 403 | db | 按角色矩阵逐端点断言；跨家庭请求统一 404；CT-27 |
| ML-API-04 | 家庭作用域管理动作：所属家庭的普通成员（家庭写权限，editor 语义）可创建、生产、预览确认、发布与删除本家庭模型；viewer 403；其他家庭 404 | db | 双家庭夹具；响应不区分“存在但无权”与“不存在”；CT-27 |
| ML-API-05 | 无四眼复核：同一有管理权限的执行者创建、审核并发布模型不被额外拒绝；普通成员可对本家庭家庭模型的候选 revision 预览确认；系统内不存在多级审批端点或字段 | db | 自审链路成功；不存在审批层级 API、状态或 UI 入口 |
| ML-API-06 | 环境级操作（发行物导出/导入、Profile preflight/cutover、健康视图、导入资产暂存）仅管理员；非管理员 403 | db | 端点组逐项断言；CT-27 |
| ML-API-07 | 管理员范围：管理员（owner/admin）可管理系统库与本家庭家庭模型；普通成员只能管理本家庭家庭模型；管理员访问其他家庭家庭模型返回 404 | db | 管理员、普通成员、另一家庭成员对照用例 |
| ML-API-08 | 无领域审计：模型库命令不写 `audit_logs`；错误响应与运行日志不含 SQL、堆栈、存储路径、其他家庭标识或资产字节 | db | 写表边界检查 + 日志断言 |
| ML-DB-04 | 所有家庭查询先绑定会话家庭集合；查询参数或请求体中的 `family_id` 不产生授权效果 | db | 篡改参数不越权；不存在跨家庭管理查询，任何角色跨家庭一律 404 |

### 3.3 生产工作台与端口

| 编号 | 断言 | 层级 | 通过标准与关联契约 |
|---|---|---|---|
| ML-DB-05 | 同一模型至多一个未终结 target、每个 target 至多一个 run（0..1）；重复启动返回 409 `MODEL_TARGET_CONFLICT` | db | 应用层启动前校验 target 尚无 run；活跃 run 的部分唯一索引作并发兜底；错误码稳定；CT-19 |
| ML-DOM-04 | target/batch/run 状态机只允许契约迁移；失败与取消不产生 revision；审核收束 target 为 done/failed；批次状态由 target 派生；重复审核决定 no-op、并发审核后到者 409、审核不移动当前指针 | unit + db | 非法迁移被拒绝；终态不可逆；CT-18/CT-19 |
| ML-DOM-05 | 失败后的重试语义：同一模型新建 target 与 run，原 target/run 保持终态与行记录，不被覆盖或复用；继续修订与检查重试在同一 Run 内 | unit + db | target/run 行数按新建增加；原记录字段不变；CT-19 |
| ML-CON-01 | 候选登记契约：内容身份、RuntimeProfile 已知（当前值或准备期目标值）、资产摘要可解析且完整、版本向量与测量字段齐全；失败返回 422 `MODEL_VALIDATION_FAILED`，不写 revision，Run 与 target 进入失败 | unit + db | 缺字段/摘要不符/资产缺失/profile 未知各自拒绝；无半成品 revision |
| ML-CON-02 | Run 回调按 `runId` 幂等：`markRunning`、`registerCandidate`、`failRun` 重放不重复副作用；同摘要返回既有 revision；已成功 Run 不再接受候选或失败回调 | unit + db | 回调重复后状态与行数不变；摘要冲突拒绝并记录；CT-19 |
| ML-CON-03 | 取消、继续与检查的前置来自端口当前状态：排队期取消直接终态，执行中取消写 `cancel_requested_at` 并保持 `running`，终态取消 409；等待人工输入期间不新增等待状态 | unit + db | 状态与 `cancelRequested` 字段一致；不重复创建 Run |
| ML-CON-04 | 绑定端口契约：`assertBindable` 拒绝不可见、非当前 Profile 与内容不可用；`countBindings` 供删除守卫；`migrateBindings` 在调用方事务内全成或全败；模型库不直接读写物品表 | unit + db | 端口失败映射为稳定错误码；事务回滚后绑定不变 |
| ML-CON-05 | 媒体资产端口契约：按摘要寻址且不可变；`registerStaged` 幂等；`attachRevision` 在调用方事务内把暂存引用转为 revision 引用；摘要、大小或校验不一致 422 `MODEL_ASSET_INVALID` | unit + db | 同摘要不同内容被拒绝；失败不留引用；CT-25 |
| ML-CON-06 | 身份端口契约：`resolveActor` 返回用户、管理员标志、家庭集合与角色；会话失效 401、身份数据不可用 503 | unit | 失败映射稳定；不作为业务规则重复实现 |
| ML-CON-07 | 内容链端口只做边界断言：生成（run 提交与回调）、评价（证据摘要引用）与渲染（五视图资产摘要）端口由模型库按契约调用并校验返回值完整性；不复制六阶段、编译、渲染或评价规则，内部正确性由内容链测试与 `render` 门禁证明 | unit | 契约替身可替换真实端口；模型库测试不依赖阶段内部实现 |
| ML-UI-01 | Run 面板呈现排队、生成中、等待补充、检查未完成、成功、失败与已取消；终态不提供取消；不展示工作内容正文 | unit（组件） | 每个状态可达且动作可用性正确；与 UI 规格一致 |
| ML-UI-02 | 工作台行呈现草稿、生产中、待审核、已发布、不可用与失败；唯一主操作；不渲染 revision 历史或发布记录 | unit（组件） | 状态矩阵逐项断言；无禁用按钮组伪装可用 |

### 3.4 家庭预览确认与物品绑定

| 编号 | 断言 | 层级 | 通过标准与关联契约 |
|---|---|---|---|
| ML-DB-06 | 预览确认是单事务：审核置 `approved`、写当前指针与发布字段、经绑定端口把 target 关联物品切换到该 revision 并写实例参数、target 置 done、`catalog_version+1` | db | 提交后四项同时可见；目录立即显示新当前版本；CT-20 |
| ML-DB-07 | 预览确认任一环节失败整体回滚：绑定端口失败、物品已删除、并发修改、审核冲突都不提交审核状态、当前指针、绑定或目录版本 | db | 失败后物品仍使用原 revision；审核状态与指针保持；CT-20 |
| ML-DB-08 | 预览确认仅家庭作用域：系统模型调用返回 422 `MODEL_SCOPE_INVALID`；同一 revision 重复确认 no-op；并发第二次确认 409 | db | 错误码稳定；无重复目录版本递增；CT-20 |
| ML-DB-09 | 未关联物品的确认只发布当前指针；其他既有绑定保持不变；系统模型发布不迁移任何既有绑定 | db | 绑定快照前后对比；新绑定只能指向当前 revision |
| ML-UI-03 | 预览确认交互：候选 revision 五视图、评价证据与资产完整性可读；确认按钮在门禁不满足时不可用并说明原因；失败保留当前内容 | unit（组件） | 门禁四项各自呈现；失败后无乐观状态 |

### 3.5 家庭 → 系统提升

| 编号 | 断言 | 层级 | 通过标准与关联契约 |
|---|---|---|---|
| ML-DB-10 | 提升前置：当前为家庭作用域、至少一个 approved 且当前 Profile 的 revision、已有指针时指针 revision 满足条件；单事务置 `scope=system`、`family_id` 为空、`version+1`、`catalog_version+1`、清空 `current_release_digest` | db | `id`、revision、当前指针与绑定不变；未发布模型提升后仍是系统草稿；CT-22 |
| ML-API-09 | 提升仅管理员：普通成员与 viewer 403；已是系统作用域返回 409 `MODEL_NOT_PROMOTABLE`；不存在系统 → 家庭端点或入口 | db | 权限与错误码矩阵；提升后目录从家庭移到系统；CT-22 |
| ML-DB-11 | 提升与发布、删除、导入、cutover 经全局模型库写锁串行；版本守卫冲突返回 409 且不改变作用域与指针 | db | 并发用例只有一方提交；无半提升状态 |

### 3.6 硬删除与并发引用

| 编号 | 断言 | 层级 | 通过标准与关联契约 |
|---|---|---|---|
| ML-DB-12 | 无引用删除成功：零绑定、零活跃 target/run 时单事务删除模型并级联 revision/target/run、把 target 从 batch 移除、`catalog_version+1` | db | 行消失、目录不再返回；`id` 不复用；CT-23 |
| ML-DB-13 | 有引用删除失败：返回 409 `MODEL_IN_USE` 与 `references {bindings, activeTargets, activeRuns}`；不删除任何行、目录版本不变、不提供强制删除；重复删除 404 | db | 引用清单与实际一致；解绑后重试成功；CT-23 |
| ML-DB-14 | 绑定与删除并发由模型行锁互斥：绑定先提交则删除失败，删除先提交则绑定校验返回 404；锁顺序与文档一致，不产生死锁残留 | db | 两种交错各断言一次；重试语义只作用于未产生副作用的死锁 |
| ML-DB-15 | 删除与发布、导入、cutover 经全局模型库写锁串行；不存在半删除状态；提交后资产失去 revision 引用进入回收候选 | db | 删除后资产引用计数归零；在途读不返回已删除模型 |
| ML-DB-16 | 家庭删除（身份域流程）级联该家庭模型，目录与当前指针随行消失；不经过模型库删除命令，绑定由物品域清理 | db | 目录不再返回；不触发模型库删除守卫错误 |
| ML-API-10 | 删除端点使用 `If-Match` 实体版本与幂等键；缺失前置 428、版本冲突 409、成功 204 | db | 状态码与响应头正确；CT-23 |
| ML-UI-04 | 删除阻塞对话框展示绑定数、活跃 target/run 数与处置出口；不渲染强制删除 | unit（组件） | 引用清单与后端一致；无强制删除入口 |

### 3.7 发行链（双向、全量替换）

| 编号 | 断言 | 层级 | 通过标准与关联契约 |
|---|---|---|---|
| ML-REL-01 | 导出只读：构建导出环境全部已发布系统模型的当前集（不含草稿、家庭模型、非当前 revision、工作台记录与 Source）；确定性排序与摘要；同内容重复导出得到同一 `manifestDigest`；不写 `catalog_version` 与 `current_release_digest` | db + unit | 不产生部分发行物；目录与状态不变；CT-25 |
| ML-REL-02 | 导出前置：任一已发布系统模型的当前 revision 非当前 Profile、缺资产或资产校验失败时整体失败并返回缺口清单 | db | 无部分发行物；错误码 409 `MODEL_REVISION_NOT_PUBLISHABLE`；CT-25 |
| ML-REL-03 | 发行物规范化：对象键排序、无空白、数组约定顺序、资产摘要去重；`manifestDigest` 不覆盖 `exportedAt`；规范化摘要为确定性纯函数 | unit | golden 向量逐字节一致；篡改任一字段摘要变化；CT-25 |
| ML-REL-04 | dry-run 零写：计算新增、更新、移除与冲突；冲突类型覆盖家庭作用域同 `id`、被移除模型仍有绑定、被移除模型仍有活跃工作台、非法 revision、重复 `id`、资产缺失与校验不符；`planDigest` 对同一目标状态稳定 | db | 预演前后行数与目录版本不变；CT-25 |
| ML-REL-05 | apply 单事务全量替换：按 `id` 升序 upsert 系统模型与当前 revision、登记资产引用、删除目标独有的系统模型（含本地提升与草稿）、不触碰家庭作用域、写 `current_release_digest`、`catalog_version+1` | db | 提交后目标系统集等于发行物；目标非当前 revision 保留；CT-25 |
| ML-REL-06 | no-op 判定以目标状态全量一致为准：元数据、当前 revision、资产摘要与校验都一致时返回 `action: "noop"` / `applied:false` 且不写；`current_release_digest` 相同但状态不同仍重新应用 | db | 重复 apply 不产生二次写入；CT-25 |
| ML-REL-07 | 冲突整包失败：移除被绑定模型、移除仍有活跃工作台的模型、同 `id` 家庭作用域模型使整个包返回 409 `MODEL_RELEASE_CONFLICT` 与冲突清单，零写 | db | 绑定与工作台引用原样保留；CT-25 |
| ML-REL-08 | 发行物校验失败在任何写入前：格式版本、`manifestDigest`、结构、RuntimeProfile 与资产校验和任一不满足返回 422 `MODEL_RELEASE_INVALID` 与逐项原因 | db | 目标状态不变；CT-25 |
| ML-REL-09 | 双向全量：导出与导入不区分方向，也不要求固定源环境；A → B 与 B → A 两个方向各自收敛到发行物；目标独有系统模型被删除；没有合并、自动同步或源环境标记；家庭模型在两个方向都不被触碰 | db | 两个方向的起点状态由夹具独立重建；CT-25 |
| ML-REL-10 | 同 `id` 系统模型由发行物权威覆盖公开元数据与当前指针，目标自身非当前 revision 保留以服务既有绑定；同 `id` 家庭作用域模型使整包失败 | db | 绑定 revision 仍可读；冲突时不写入任何行；CT-25 |
| ML-REL-11 | 并发与锁：apply 与发布、删除、cutover 共用全局模型库写锁；非阻塞获取失败返回 409 `MODEL_RELEASE_LOCKED`；计划过期返回 409 `MODEL_RELEASE_PLAN_STALE`；导入提交前读请求继续服务旧状态 | db | 无等待阻塞、无部分写入；CT-25 |
| ML-REL-12 | 暂存资产生命周期：apply 成功把暂存引用转为 revision 引用；失败或过期释放暂存引用，无引用资产进入宽限期回收；引用对账检查全 0 | db | `file_refs` 无残留暂存引用；CT-25 |
| ML-REL-13 | `current_release_digest` 只作状态提示：导入写入；系统作用域已发布模型的公开元数据修改、系统模型发布、提升、系统模型删除与 cutover 置空；家庭作用域与草稿修改不变；不存在发行记录表、端点或回滚入口 | db | 事件矩阵断言字段变化；不存在先前状态查询路径 |
| ML-REL-14 | 端点语义：导出与 dry-run 只读且不使用幂等键；apply 仅管理员、要求幂等键与 `planDigest`；非管理员 403 | db | 请求前置与权限矩阵；CT-25 |
| ML-UI-05 | 发行预演面板呈现 noop/apply、新增/更新/移除/冲突清单与计划摘要；应用前二次确认；计划过期可重新预演；不展示发行记录 | unit（组件） | 状态与冲突清单逐项断言；无历史入口 |

### 3.8 RuntimeProfile

| 编号 | 断言 | 层级 | 通过标准与关联契约 |
|---|---|---|---|
| ML-PRF-01 | 非当前 Profile 拒绝：发布、预览确认、导出、导入、渲染与绑定只接受当前值；准备期目标 Profile 的 revision 不能发布、进入目录、导出或导入 | db | 场景逐项断言错误码；不产生部分结果；CT-26 |
| ML-PRF-02 | preflight 只读：枚举两种作用域中所有当前指针与全部绑定指向的 revision；每个原 Profile revision 要求存在同模型、目标 Profile、approved、资产完整的映射；输出映射、缺口与 `planDigest`；有缺口时 `canApply=false` | db | 缺口类型覆盖无法重编译、未 approved、资产缺失、绑定无映射；不写表；CT-26 |
| ML-PRF-03 | cutover 单事务全成：按 `modelId` 升序锁受影响的模型；切换 `active_runtime_profile`、按映射移动当前指针、经绑定端口迁移全部绑定且实例参数原样保留、`catalog_version+1`、清空 `current_release_digest` | db | 提交后不存在指向原 Profile 的当前指针或绑定；同 `fromDigest` 映射到同一 `toDigest`；CT-26 |
| ML-PRF-04 | cutover 全败：任一映射目标失效、资产缺失、绑定在 preflight 后变化或绑定端口失败时整体回滚；`planDigest` 与重算结果不一致返回 409 `MODEL_PROFILE_PLAN_STALE`；缺口返回 422 `MODEL_PROFILE_PREFLIGHT_GAP` | db | 当前值、当前指针与绑定全部保持；不自动重试；CT-26 |
| ML-PRF-05 | 同 Profile 切换 no-op：返回 `applied:false`，不要求映射、不写表、不递增目录版本 | db | 状态与版本不变；CT-26 |
| ML-PRF-06 | 切换后一致性：目录只显示当前 Profile；原 Profile revision 作为内容锚点保留但不可发布、导出、导入或渲染；发行物需重新导出，旧 Profile 发行物导入被 422 拒绝；没有回退入口与兼容矩阵 | db | 只读路径显式不可用或过滤；CT-26 |
| ML-PRF-07 | 准备期 revision 边界：允许生成、登记与审核目标 Profile 的 revision，即使当前值仍是原值；这些 revision 不出现在目录、不能导出或导入，是切换的候选内容 | db | 候选内容可读但门禁拒绝发布；准备期不执行导入由操作顺序约束 |
| ML-UI-06 | Profile 计划面板呈现映射、待迁移绑定数、缺口与计划摘要；缺口阻塞切换；计划过期提示重新 preflight；二次确认说明不可回退 | unit（组件） | 状态逐项断言；无回退按钮 |

### 3.9 资产、健康与可观测性

| 编号 | 断言 | 层级 | 通过标准与关联契约 |
|---|---|---|---|
| ML-CON-08 | 资产完整性四入口（登记、发布、导出、导入）都校验摘要、大小与校验和；同摘要不同内容被拒绝；缺资产时目录、详情与 manifest 返回明确不可用状态，不替换占位或其他 revision | unit + db | 校验失败 422 `MODEL_ASSET_INVALID`；不可用状态稳定；CT-10 |
| ML-API-11 | 健康视图只读：已发布模型数、草稿与待审 revision 数、Profile 过期当前 revision 数、缺资产数、悬空绑定数、进行中 run 与导入数、目录版本号、当前值；无发布/审核/删除记录；状态不可用时显式说明 | db | 字段与计数来自当前状态；只读端点无写副作用 |
| ML-API-12 | 结构化日志与指标：`event`、`command`、`outcome`、`requestId`、`actorId`、`modelId`、`scope`、`contentDigest`、`catalogVersion`、`planDigest`、`errorCode`、`durationMs`、`deadlock`；不记录描述正文、Source、资产字节、其他家庭标识或存储路径 | db | 日志字段与脱敏断言；指标名与实现契约一致 |
| ML-API-13 | 草稿、审核材料与工作台按作用域可见：系统模型仅管理员，家庭模型仅所属家庭成员，viewer 不进入工作台；跨家庭 404 | db | 可见性与可管理性逐角色断言；CT-27 |
| ML-API-14 | 精确 revision 读取：可见成员读取当前 revision 的 manifest 与资产；管理者可读本模型任意 revision；manifest 不含 Source、工作内容或检查点；越权资产读取 404 | db | 字段集合与授权矩阵断言；已绑定但不再可见的 revision 可读不代表运行时可用 |
| ML-API-15 | 不存在取消发布、下架、归档、软删除、恢复、按先前时点读取目录或 revision 历史选择的端点与 UI 入口；已发布且仍有绑定的模型只能发布修正 revision 或先解绑再删除 | db + unit（组件） | 路由/表/组件清单检查断言无入口；没有删除标记与回收站 |
| ML-DB-17 | 工作台终态清理与资产回收：`ops.cleanup` 目标 `model-library` 按终态 run 90 天、target/batch 30 天分批清理；清理 run 置空 `registered_by_run_id`；清理 target 先删其 run；清理 batch 置空 `batch_id`；删除与 cutover 后无引用资产进入媒体回收候选 | db | 清理不改 revision、当前指针与绑定；重复执行幂等（删除 0 行）；生命周期对账检查全 0 |
| ML-UI-07 | 页面七态（loading/ready/empty/error/offline-readonly/permission-denied/conflict）各自可达；离线只读禁用写并解释；跨家庭 404 不渲染空壳；系统与家庭、客户端与管理台共享同一组件与状态 | unit（组件） | 状态矩阵逐项断言；无旧设计入口；与[模型库页面设计](../../design/pages/models.md)验收一致 |

## 4. 负向、冲突与边界对照矩阵

对照行确认系统没有过度限制；其余行确认失败语义为 fail-closed。

| 场景 | 期望语义 | 层级与用例 | 状态保证 |
|---|---|---|---|
| 普通成员对系统模型执行管理动作 | 403 `FORBIDDEN`；不泄露存在性 | db：ML-API-03 | 不写任何表 |
| viewer 对本家庭模型执行写操作 | 403；工作台与草稿不可见 | db：ML-API-04 | 不写任何表 |
| 跨家庭读取模型、manifest、资产、工作台 | 统一 404 `NOT_FOUND`，与不存在不可区分 | db：ML-API-03/04 | 不泄露存在性 |
| 管理员访问其他家庭家庭模型 | 统一 404，与不存在不可区分 | db：ML-API-07 | 不泄露存在性 |
| 管理员审核并发布本人创建的内容（自审） | 允许：审核是质量门，不是审批层级，无四眼复核 | db：ML-API-05 | 成功且无额外审批端点 |
| 普通成员预览确认本家庭家庭模型的候选 revision | 允许：同一事务批准 revision、发布当前指针并绑定物品 | db：ML-DB-06 | 与管理员审核门禁相同 |
| 删除零引用模型 | 成功 204，行消失，`id` 不再可用 | db：ML-DB-12 | 不因发布状态被额外阻塞 |
| 删除有绑定或活跃工作台的模型 | 409 `MODEL_IN_USE` 附引用清单；解绑后重试成功 | db：ML-DB-13 | 引用与目录版本不变 |
| 导入移除仍有绑定的系统模型 | 409 `MODEL_RELEASE_CONFLICT`，整包不应用 | db：ML-REL-07 | 绑定与目标系统集不变 |
| 发行物含非当前 RuntimeProfile 内容 | 导出 409 并返回缺口；导入 422 `MODEL_RELEASE_INVALID`，任何写入前失败 | db：ML-REL-02/08、ML-PRF-01 | 不产生部分发行物、目标不变 |
| 发行物缺少资产或校验和不符 | 422 `MODEL_RELEASE_INVALID` 与逐项原因 | db：ML-REL-08 | 不写引用 |
| revision 资产缺失或 RuntimeProfile 不符 | 登记、发布、导出拒绝；读取与运行时返回明确不可用 | db：ML-CON-08、ML-REL-08 | 不替换占位或其他 revision |
| 发行物内部 `id` 重复 | 422 `MODEL_RELEASE_INVALID` | db：ML-REL-08 | 零写 |
| 目标环境存在同 `id` 家庭模型 | 409 `MODEL_RELEASE_CONFLICT`，整包失败 | db：ML-REL-10 | 零写 |
| `scope` 与命令不匹配（系统带家庭、家庭缺家庭、系统走预览确认） | 422 `MODEL_SCOPE_INVALID` | db：ML-DB-08、ML-REL-10 | 不写 |
| 并发审核、发布、确认 | 后到者 409 `MODEL_REVIEW_CONFLICT` 或 `CONFLICT`；不覆盖先到结果 | db：ML-DB-02/08 | 单一当前指针 |
| 并发绑定与删除 | 一方成功一方失败：先绑定则删除 409，先删除则绑定 404 | db：ML-DB-14 | 锁序一致，无半删 |
| 导入/cutover 计划过期 | 409 `MODEL_RELEASE_PLAN_STALE` / `MODEL_PROFILE_PLAN_STALE` | db：ML-REL-11、ML-PRF-04 | 目标状态不变 |
| 导入/cutover 与另一环境级写并发 | 409 `MODEL_RELEASE_LOCKED`；非阻塞、零写 | db：ML-REL-11 | 在途操作状态不变 |
| 幂等键重放（发布、确认、审核、apply、cutover、删除） | 返回首次结果，不重复副作用；同键不同体冲突 | db：ML-CON-02、ML-REL-06、ML-PRF-05 | 行数与版本不变 |
| 缺少 `If-Match` 或前置版本过期 | 428 `PRECONDITION_REQUIRED` / 409 `CONFLICT` 并返回当前版本 | db：ML-API-01/10 | 不写 |
| 当前发行摘要相同但目标状态不同 | 判定为非 no-op，重新应用全量 | db：ML-REL-06 | 收敛到发行物 |
| 家庭删除身份域流程 | 模型、目录与当前指针随行消失；绑定由物品域清理 | db：ML-DB-16 | 不经过模型库删除命令 |
| 已不存在或不可见的模型、revision、Run | 404，不泄露存在性 | db：ML-API-03/10 | 无副作用 |

## 5. 不变量到用例的索引

[模型库实现级详细设计](./model-library.md) §14 的 18 条不变量与测试用例的对应关系：

| 不变量 | 主要用例 |
|---|---|
| 1. `Model.id` 全局唯一、不可变、不复用；创建不接受客户端 `id`；提升、导入不换 `id` | ML-DOM-01、ML-DB-12、ML-REL-10、ML-DB-10 |
| 2. `scope` 与 `family_id` 恒匹配 | ML-DOM-01、ML-DB-01、ML-API-03 |
| 3. 至多一个当前指针且属于本模型 | ML-DB-01、ML-DB-02 |
| 4. 当前指针写入时满足 approved、当前 Profile、资产完整 | ML-DOM-02、ML-DB-06、ML-PRF-01 |
| 5. revision 唯一、内容不可变、审核状态不改变内容身份 | ML-DB-01、ML-CON-01、ML-CON-02 |
| 6. 未终结 target 与活跃 run 唯一 | ML-DB-05、ML-CON-03 |
| 7. 审核状态与时间成对；重复决定 no-op；无审核记录 | ML-DB-01、ML-API-05、ML-API-08 |
| 8. 目录版本在发布、确认、元数据、提升、删除、导入、cutover 恰好 +1 | ML-API-02、ML-REL-05、ML-PRF-03 |
| 9. `library_state` 单行；发行摘要为空，或等于最近一次成功导入且系统当前集随后未偏离的发行物摘要 | ML-REL-06、ML-REL-13、ML-DB-01 |
| 10. 硬删除前置零引用；删除即行消失 | ML-DB-12、ML-DB-13、ML-DB-14 |
| 11. 提升仅家庭 → 系统、仅管理员、不复制 | ML-DB-10、ML-API-09 |
| 12. 发行物只含已发布系统模型当前 revision 与全量资产 | ML-REL-01、ML-REL-02、ML-REL-09 |
| 13. 导入只接受当前 Profile；全量一致才 no-op；引用冲突整包失败；不触碰家庭 | ML-REL-04/06/07/08/09、ML-PRF-01 |
| 14. Profile 切换经 preflight，cutover 单事务全成或全败 | ML-PRF-02、ML-PRF-03、ML-PRF-04 |
| 15. 目录是当前态查询，无按版本读取历史 | ML-DOM-03、ML-DB-03、ML-API-01 |
| 16. 资产内容寻址不可变；清单与媒体一致；当前 revision 资产完整 | ML-CON-05、ML-CON-08、ML-REL-02/12 |
| 17. 家庭隔离为谓词加过滤；跨家庭 404；成员不能管理系统模型 | ML-API-03、ML-API-04、ML-DB-04 |
| 18. 不写领域审计；终态工作台可清理且不改语义 | ML-API-08、ML-API-12、ML-DB-17 |

## 6. 夹具、数据与隔离

| 夹具 | 内容 | 使用约束 |
|---|---|---|
| 身份 | 管理员（owner/admin）、普通成员（家庭写权限，editor 语义）、viewer（身份只读状态）、另一家庭成员 | 合成身份与会话夹具；viewer 只读是身份域状态而非第三种模型库角色；禁止真实账户、密码、Passkey 或恢复码凭据；跨家庭夹具至少两个家庭 |
| 模型 | 家庭草稿、家庭已发布、家庭待审候选、系统草稿、系统已发布、含第二个 approved revision 的模型、已提升模型 | 固定 `id` 与摘要；每个用例独立重置；破坏性用例之间不共享可变状态 |
| 当前指针与 revision | 已发布当前 revision、非当前但 approved 的 revision、rejected revision、准备期目标 Profile revision | 覆盖“当前/非当前/审核三态/两 Profile”组合 |
| 引用 | 零引用、仅有绑定、仅有活跃 target、仅有活跃 run、绑定与活跃工作台并存 | 删除守卫与导入冲突各自有对照用例 |
| 发行物 | no-op 包、含 create/update/remove 的包、冲突包（作用域冲突、被移除模型有绑定、被移除模型有活跃工作台）、非法格式包、缺资产包、混合 Profile 包 | 摘要与资产夹具固定；同一摘要可复现；两个方向各有独立起点夹具 |
| Profile | 当前 Profile 与目标 Profile 各自的 approved/未审核/缺资产 revision，以及完整/部分/缺失的摘要映射 | 映射覆盖测试要求每个被引用 revision 都有缺口对照 |
| 端口替身 | 内容链成功/失败/非法候选回调、绑定端口提交失败注入、媒体端口校验失败注入、身份端口 503 | 只在 unit 层模拟端口边界；事务参与与锁语义在 db 层用真实实现验证 |
| 浏览器 | 隔离浏览器、合成会话、团队自造预览与资产 | 单实例与网络白名单；不加载生产模型、真实家庭媒体或外部资源；不输入凭据 |

- **一次性数据库**：`db` 层使用编排器启动的一次性 PostgreSQL，空库迁移后执行；每个破坏性用例以夹具重建起点状态并在结束清理，不依赖执行顺序。
- **确定性**：内容摘要、`manifestDigest`、`planDigest` 与排序都使用固定构造；时间相关字段通过可注入时钟控制，不 sleep 等待。
- **清理**：浏览器在 `finally`/退出路径关闭；数据库容器与一次性数据卷由编排器清理；失败不留下共享状态。

## 7. 证据与可观测性

| 证据 | 来源 | 证明什么 |
|---|---|---|
| 目录 `ETag` 与条件请求响应头 | 目录/详情/manifest 读取 | 缓存失效协议与当前态语义；没有按版本读取历史的入口 |
| `catalog_version` 前后差值 | 写命令结果与只读事务 | 目录版本在正确事件上恰好递增、失败不递增 |
| 发行预演计划：`action`、`manifestDigest`、`planDigest`、新增/更新/移除与冲突清单 | dry-run 响应 | 全量替换、冲突分类、no-op 与计划凭证 |
| Profile 计划：当前/目标 Profile、`revisionMappings`、`bindingCount`、`gaps`、`planDigest` | preflight 响应 | 映射覆盖、缺口阻塞与计划过期判定 |
| 命令结构化日志与指标 | 运行日志与指标端点 | `errorCode`、`deadlock`、`contentDigest`、`planDigest`、耗时；脱敏与无领域审计 |
| 失败后置状态：指针、审核状态、绑定、行数、目录版本、引用计数 | 事务回滚后的读取 | fail-closed；没有半成品或部分成功 |
| 迁移与对账检查：结构快照与只读不变量全 0 | `db` profile 的空库迁移与对账检查 | 数据库约束、级联与引用完整；模型库专属检查见[数据库不变量](../backend/database-invariants.md) |
| 浏览器 trace、截图与 console/pageerror | 隔离浏览器 | 页面状态可达、交互闭环、无旧设计入口；仅软件渲染证据 |

- 证据随运行归档，失败原样保留；不接受缺失报告、跳过或重跑覆盖作为通过结论。
- 模型库不承诺发布、审核、删除或发行历史：证据只记录当前状态与操作结果，`current_release_digest` 是状态提示而不是发行记录。

## 8. 入口、并发与失败处理

- **唯一入口**：模型库测试与其他测试一样只能由 `ops test` 编排；不提供独立脚本、包级测试命令或直接 runner 作为入口。模型库不新增 profile 或适配器，测试文件落入既有分层目录。
- **profile 归属**：纯领域、端口契约与 UI 组件随 `unit` 适配器在 `fast`/`ci`/`release` 运行；事务、并发、API 授权、发行链往返与 Profile cutover 在 `db` 运行；浏览器旅程在认证一次性栈满足前提时随 `e2e` 执行。具体编排见[测试编排](./test-orchestrator.md) §4.2。
- **单运行约束**：全机同一时间只允许一个测试运行；模型库数据库用例串行，不与浏览器或其他数据库用例并行；失败后不并发重跑。
- **环境隔离**：数据库只使用一次性 PostgreSQL；不连接共享开发库、演示库或公网环境；浏览器只经隔离入口启动，遵守单实例、网络白名单、`finally` 清理与凭证禁止。
- **e2e 边界**：`E2E-MODEL-*` 需要认证的一次性后端、合成会话/虚拟认证器与受控清理；前提满足时随 `e2e` 适配器执行，不满足时该旅程不判为通过，也不能由其他 profile 推断覆盖。
- **失败归属**：`unit` 失败阻断 `ci` 与发布；`db` 失败阻断 `db` 与 `release`；`e2e` 失败只在实际执行该 profile 时阻断发布。测试失败后先保留现场并修复，再运行完整 profile，不以局部重跑覆盖失败记录。

## 9. 边界与扩展

| 触发条件 | 测试策略的变化 | 必须保持不变 |
|---|---|---|
| 发行物改为分片或增量格式 | 往返、dry-run、冲突与 no-op 用例按新格式扩展；增加分片顺序与合并确定性断言 | 当前集全量替换语义、冲突 fail-closed、无发行记录 |
| 出现新的权限层级或分权 | 权限矩阵扩展到新角色与动作；补充家庭隔离与作用域对照 | 管理员/普通成员两角色以外的角色不进入模型库；审核仍是质量门 |
| 新增资产角色或 manifest 字段 | 资产完整性、规范化摘要与导出/导入用例扩展 | revision 身份、当前指针与全量资产清单语义 |
| 运行时需要多 Profile 并行 | 先改变运行时与模型库边界；测试改为多 Profile 契约 | 当前单值、preflight 与原子 cutover、无兼容矩阵 |
| 引入发布/审核/删除历史作为产品能力 | 需先改变领域边界；测试新增历史读取与保留断言 | 模型库断言不存在历史端点、表与恢复入口 |
| 目录或资产规模增长 | 增加分页、排序稳定性与缓存键断言，不改变投影语义 | 目录是当前态投影；`catalog_version` 只用于缓存失效 |

## 10. 相关文档

- 领域语义：[模型库](../backend/model-library.md) · [模型管理](../backend/model-management.md) · [模型系统](../backend/model-system.md)
- 实现契约：[模型库实现级详细设计](./model-library.md) · [数据与接口契约](./data-and-api.md)（§8 错误码注册、§9 契约用例）· [数据库不变量](../backend/database-invariants.md)
- 测试体系：[测试与质量](../backend/testing-and-quality.md) · [测试编排](./test-orchestrator.md) · [CI 测试体系](../operations/ci-test-strategy.md) · [自动化测试安全边界](../test-automation-safety.md)
- 失败目录与降级：[失败用例与降级](../backend/edge-cases-and-failures.md)
- 界面验收：[模型库页面设计](../../design/pages/models.md) · [管理台设计契约](../../design/06-admin-console.md)
- 内容链边界：[模型与 AI](./model-and-ai.md) · [模型 Harness](./model-harness.md) · [Clay 模型生成器实现级设计](./clay-model-generator-design.md)
