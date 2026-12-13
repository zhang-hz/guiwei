# 实现级详细设计

本目录回答“归位 GUIWEI 如何被编码实现”：把需求、架构、交互规格与数据契约收敛成前后端、模型管线与运维脚本可以直接执行的工程级规范。它位于架构知识与代码之间的实现级设计层，向上承接[需求分析](../requirements-analysis.md)、[系统架构](../system-architecture.md)与[三端平台架构](../platform-architecture.md)，向下对接 `packages/shared` 的机器契约与各应用源码。本目录只描述当前有效设计，不记录进度、轮次、日期或版本差异。

## 1. 目的与范围

| 本目录负责 | 本目录不负责（见） |
|---|---|
| 前后端工程结构、模块与依赖、路由与页面矩阵 | 产品目标、需求编号与质量属性（[需求分析](../requirements-analysis.md)） |
| 数据契约：状态机、枚举、约束语义与端点 | 架构风格与技术选型论证（[系统架构](../system-architecture.md)、[备选方案与取舍](../alternatives-and-tradeoffs.md)） |
| 全量 HTTP/SSE/上传/幂等/错误契约与共享 schema 的消费方式 | 视觉方向与设计系统（[设计文档](../../design/index.md)） |
| 模块 service、UoW、事务边界、Worker 与 Run 规格 | 模型格式、生成流程与质量门的语义权威（[模型系统](../backend/model-system.md)及模型专题） |
| 前端数据层、状态分层、失败/替代路径/离线/权限态 | 外部平台事实（[研究](../../research/index.md)） |
| 逐 UI 面 → 接口/缓存/状态映射与空 UI 清零 | 运维命令、发布、备份恢复的执行细节（[运维与交付](../operations/README.md)） |
| 宿主 `ops`、GitHub Actions 与模型 Harness 的实现契约 | 公网环境操作步骤与 runbook（[生产 runbook](../operations/production-runbook.md)） |

**读者**：实现前端、后端、模型管线与交付脚本的工程师与 AI Agent；验收人与评审人。读完本目录即可开始编码，不需要再从聊天记录或进度文档推断契约。

## 2. 权威层级

发生冲突时按以下顺序取权威，低层级不得覆盖高层级：

1. **需求与约束**：[需求分析](../requirements-analysis.md)（FR/DR/NFR/C/A）与[后端开发需求](../backend/requirements.md)（BR 与 E2E）。
2. **架构知识与取舍**：[架构总目录](../index.md)、[系统架构](../system-architecture.md) 及各专题给出边界、不变量与扩展点。
3. **本目录的实现契约**：数据与接口以 [data-and-api.md](./data-and-api.md) 为唯一详细来源（模型库端点、事务、发行链与 RuntimeProfile 切换以 [model-library.md](./model-library.md) 为唯一详细来源）；UI 的分层、优先级与治理以 [ui-architecture.md](./ui-architecture.md) 为准，token/组件/模式/文案的实现契约以 [design-system.md](./design-system.md) 为准；前端行为以 [frontend.md](./frontend.md) 与 [ui-contract-matrix.md](./ui-contract-matrix.md) 为准；后端结构以 [backend.md](./backend.md) 为准；模型与 AI 的边界以[模型系统](../backend/model-system.md)为准，实现入口见 [model-and-ai.md](./model-and-ai.md) 与 [clay-model-generator-design.md](./clay-model-generator-design.md)；宿主与 CI 以 [host-ops.md](./host-ops.md)、[ci-workflows.md](./ci-workflows.md) 为准，模型 Harness 以 [model-harness.md](./model-harness.md) 为准。
4. **代码与共享 schema**：`packages/shared` 是机器可读契约的唯一来源；实现时 schema 与本目录不一致，以评审通过的 schema 为准并同步本目录。

运维/交付命令、发布、备份恢复与生产操作契约不在本目录定义，以[运维与交付](../operations/README.md)为权威入口。[架构决策登记](../decisions.md)保留历史决策与替代关系；知识正文只描述当前有效设计，不以历史决策代替当前契约。

> 同一事实只允许在一处定义。端点与错误契约只在 [data-and-api.md](./data-and-api.md) 展开；逐列 DDL 由迁移文件与[生成字典](../backend/schema.generated.md)表达；其他文档用相对链接引用，不复制。模型质量、预览确认与发布分别表达：技术门禁与 AI 视觉自检判定内容质量；家庭模型由成员预览确认后发布当前 revision 并绑定物品，系统模型由管理员审核并发布；模型库只保留 `current_revision`。真实尺寸与显示尺寸独立；21 个 canonical 形状基线用于语言与评价校准，不限制开放品类。

## 3. 文档地图

按“契约 → 服务端 → 客户端 → UI 契约 → 模型实现 → 交付实现”阅读；概念背景按需查阅。

| 顺序 | 文档 | 内容 | 主要读者 |
|---|---|---|---|
| 1 | [data-and-api.md](./data-and-api.md) | 数据约束语义、枚举与状态机、配置 schema、端点与 DTO 语义（含条码解析/第三方缓存/商品图准备、AI 模型建议）、错误码、幂等/分页/上传/SSE、16 视图服务端契约（DDL 见迁移文件与[生成字典](../backend/schema.generated.md)） | 前后端共同 |
| 1.1 | [model-library.md](./model-library.md) | 模型库实现级详细设计：聚合字段、持久化映射契约、命令与事务序列、目录与缓存、硬删除引用守卫、发行链全量替换、RuntimeProfile cutover、权限谓词、并发锁序、端点与错误语义 | 后端、模型、验收 |
| 1.2 | [model-library-test-strategy.md](./model-library-test-strategy.md) | 模型库测试策略：领域与契约、数据库事务与并发、API 权限、发行链、RuntimeProfile cutover、失败矩阵与夹具隔离 | 模型、后端、QA |
| 2 | [backend.md](./backend.md) | 工程结构、模块 service、UoW、事务与锁、Worker handler、商品目录解析与 AI 模型建议、Run 与人工闸门、迁移、观测、测试映射 | 后端 |
| 3 | [frontend.md](./frontend.md) | 工程结构与分层、路由页面矩阵（含扫码批准页）、DataSource/查询缓存、状态分层、认证权限、客户端渲染 daemon、失败/替代路径、上传照片、3D 数据管线、PWA、首屏预算 | 前端 |
| 4 | [admin-console.md](./admin-console.md) | 管理台入口架构与模块边界、16 视图路由/URL 契约、壳层滚动契约、键盘与命令模型、共享桌面组件、复用映射 | 前端、验收 |
| 5 | [ui-contract-matrix.md](./ui-contract-matrix.md) | 逐页面/逐交互 → 读/写接口、SSE、缓存键、状态、权限、空态；空 UI 清零验收 | 前端、验收 |
| 5.1 | [ui-architecture.md](./ui-architecture.md) | UI 架构目的与目标、分层模型、交互/视觉/架构优先级、视觉基线、系统化约束、治理与迁移验收 | 前端、设计、评审 |
| 5.2 | [design-system.md](./design-system.md) | token 四层与命名、`@layer`、组件 API 与清单、页面模板、七态、响应式、内容词表、评审与验收清单 | 前端、设计、验收 |
| 6 | [ui-layout-system.md](./ui-layout-system.md) | App Shell、ScreenScaffold、滚动/安全区/chrome 模型、布局原语与布局门禁 | 前端、验收 |
| 7 | [model-and-ai.md](./model-and-ai.md) | 模型与 AI 的模块职责、revision 与确认/发布边界、Provider 与配额入口 | 模型/AI 与后端 |
| 8 | [clay-model-generator-design.md](./clay-model-generator-design.md) | Clay Source、Clay Scene IR v2、15 类基础形状、编译与渲染、六阶段生成、评价、revision 与迁移的可编码契约 | 模型/AI、渲染与验收 |
| 9 | [model-harness.md](./model-harness.md) | 模型 Harness 实现：Run/工具/阶段检查点/预算/取消与恢复/失败清理、revision 写入与确认绑定、任务类型与队列语义、与 API/UI 的契约 | 模型/AI、后端 |
| 9.1 | [client-rendering.md](./client-rendering.md) | 客户端优先渲染（P0 已实现、默认关闭）：全局 Worker、活跃客户端选择、30 秒心跳 TTL/120 秒任务截止、IR 下发、回退、评价/保存取图，未实现 SSE/预览客户端化/管理端指标 | 模型/AI、前端、后端 |
| 10 | [host-ops.md](./host-ops.md) | 宿主 `ops` 实现契约：脚本职责、状态/审计/部署历史文件、命令参数/退出/幂等、deploy/rollback/backup/restore/drill 步骤、systemd timer/path、失败补偿 | 运维、发布、后端 |
| 11 | [ci-workflows.md](./ci-workflows.md) | GitHub Actions 实现：`ci.yml`/`db-pr.yml`/`release-light.yml`/`release-heavy.yml`/`warm.yml` 的触发、步骤、权限、缓存、发布通道判定、产物清单与命名、`SHA256SUMS`/`build-info`、tag 约束、失败语义、本地兜底 | 运维、发布 |
| 12 | [test-orchestrator.md](./test-orchestrator.md) | 唯一测试入口实现：profile 与适配器契约、fast 改动范围、本机锁/超时/退出码、报告与 JUnit | 运维、发布、全栈 |
| 13 | [ai-results-contract.md](./ai-results-contract.md) | AI 结果与失败契约：成功字段、错误码、模型质量门与结果状态、禁止静默降级 | 前后端、模型、QA |
| 14 | [code-documentation.md](./code-documentation.md) | 代码注释规范、文档生成与命令边界、`ops test --profile docs` | 全栈 |
| 15 | [css-ownership.md](./css-ownership.md) | CSS 文件职责、样式门禁与演进 | 前端 |
| 16 | [ui-diy-exceptions.md](./ui-diy-exceptions.md) | UI 自定义例外的判定、登记与评审规则 | 前端、设计 |
| 17 | [index.md](./index.md) | 本入口：权威层级、阅读路径、契约索引 | 全员 |

概念背景按需阅读：[系统架构](../system-architecture.md)、[B/S 架构](../browser-server-architecture.md)、[三端平台架构](../platform-architecture.md)、[摆放与容量](../backend/placement-and-capacity.md)、[库存与商品](../backend/inventory-and-catalog.md)、[检索与 AI](../backend/search-and-ai.md)。生产操作入口见[运维与交付](../operations/README.md)。

## 4. 阅读路径

| 读者 | 目标 | 建议顺序 |
|---|---|---|
| 后端实现者 | 建立领域边界与契约后编码 | [系统架构](../system-architecture.md) §4 → [后端设计](../backend/index.md) → [领域模型](../backend/domain-model.md) → [持久化](../backend/persistence.md) → [API](../backend/api.md) → [任务与事件](../backend/jobs-and-events.md) → [data-and-api.md](./data-and-api.md) → [model-library.md](./model-library.md)（模型库方向）→ [backend.md](./backend.md) |
| 前端实现者 | 理解权威边界、三端共享与 UI 契约 | [B/S 架构](../browser-server-architecture.md) §5–§7 → [三端平台架构](../platform-architecture.md) → [ui-architecture.md](./ui-architecture.md) → [design-system.md](./design-system.md) → [frontend.md](./frontend.md) → [ui-contract-matrix.md](./ui-contract-matrix.md) → [ui-layout-system.md](./ui-layout-system.md) → [admin-console.md](./admin-console.md) |
| 模型 / AI 方向 | 理解格式、生成链、质量门与模型库语义 | [模型系统](../backend/model-system.md) → [模型库](../backend/model-library.md) → [模型格式](../backend/model-format.md) → [Clay 配方语言](../backend/clay-recipe-language.md) → [模型生成](../backend/model-generation.md) → [模型渲染](../backend/model-rendering.md) → [模型评价](../backend/model-evaluation.md) → [模型管理](../backend/model-management.md) → [model-library.md](./model-library.md) → [model-library-test-strategy.md](./model-library-test-strategy.md) → [model-and-ai.md](./model-and-ai.md) → [clay-model-generator-design.md](./clay-model-generator-design.md) → [model-harness.md](./model-harness.md) → [client-rendering.md](./client-rendering.md) |
| 运维 / 发布 | 掌握公网环境、发布、备份与恢复 | [运维总览](../operations/README.md) → [运维平台](../operations/devops-platform.md) → [控制面](../operations/control-plane-design.md) → [CI 与发布](../operations/ci-release-design.md) → [测试策略](../operations/ci-test-strategy.md) → [部署](../operations/deployment-design.md) → [发布与信任](../operations/release-and-trust.md) → [备份与恢复](../operations/backup-restore.md) → [恢复与可观测](../operations/recovery-observability-design.md) → [运行时安全](../operations/runtime-security-design.md) → [host-ops.md](./host-ops.md) → [test-orchestrator.md](./test-orchestrator.md) → [ci-workflows.md](./ci-workflows.md) |
| 新人 / 评审者 | 先理解问题、约束与形态，再进入细节 | [需求分析](../requirements-analysis.md) → [B/S 架构](../browser-server-architecture.md) → [系统架构](../system-architecture.md) → [三端平台架构](../platform-architecture.md) → [备选方案与取舍](../alternatives-and-tradeoffs.md) → 本目录 |

## 5. 实现原则（全栈不变量）

1. **服务端是业务事实的唯一权威**：身份、家庭、权限、结构、摆放、库存、检索索引、文件、模型、AI 用量、任务、审计。客户端只持有确定性副本与缓存。
2. **共享纯函数、单一契约源**：格位生成、叠放布局、容量估算、路径文案、条码校验、库存不变量、DTO/错误码/枚举由 `packages/shared` 提供；API 请求/响应、前端表单、Mock、契约测试消费同一份 Zod schema。
3. **容量只展示，不裁决**：任何写入（添加、编辑、移动、建盒、批量、导入）都不因容量被拒绝，也不产生容量错误；容量可配置，占用估算只用于提示。
4. **一个物品只有一个有效位置**：直接位于格位或位于某个收纳盒内；没有有效放置祖先时派生为“待归位”。待归位是派生结果，不是可写状态字段。
5. **库存只能通过原子处理器变更**：取用/补货/盘点写流水；不接受负库存；库存型物品剩余量由批次汇总同步；并发用行锁 + 版本。
6. **写操作可重放**：所有可变实体带版本；条件写使用 `If-Match`；创建类与库存类操作使用幂等键；冲突返回 409 与当前资源，不做自动合并。
7. **异步任务不占用 HTTP 生命周期**：长任务写 `jobs`，Worker 单并发执行；AI 生产写 `runs + run_steps` 与工作内容；进度经 SSE，断线可续传；`queued` 是唯一排队状态。
8. **AI 只产建议**：AI 结果经 schema 校验后作为草稿、建议或质量证据返回，用户确认后才写业务数据；AI 不直接发布模型、不直接写物品绑定、不修改 Clay Kit 与基础形状库、不写库存。AI 新建物品的模型建议来自 `item.model.find` 与 `POST /ai/model-suggestion`，绑定由物品域在创建成功后 best-effort 执行。
9. **模型只有一种运行格式**：受限 Clay TSX Source 编译为 Clay Scene IR v2；运行端只消费 IR，客户端不编译、不执行 Source；不引入网格、GLB、LOD、贴图或独立几何引擎。基础形状固定为 15 类，生成固定六阶段与 5 个受限工具。
10. **预览确认与当前发布指针**：模型内容以不可变 revision 登记；家庭模型由成员预览确认后，在同一事务内发布当前 revision 并切换物品绑定；系统模型由管理员审核并发布；模型库没有目录条目或发布记录。
11. **失败可解释且不静默降级**：外部能力失败不阻塞录入、查看与关键词找物；错误使用 RFC 9457 + 稳定错误码，前端按错误码映射文案。模型生成与评价不可用时标记检查未完成并可重试，不得以技术门禁通过代替质量门。
12. **端无关 DTO**：API 不返回导航、布局或设备字段；iPhone / iPad / PC 消费同一契约，导航来自客户端唯一 `PRIMARY_NAV`。
13. **UI 按层收敛、体验优先**：交互与展示逻辑 > 视觉 > 架构；视觉值只有 token 一个来源，视觉归属组件，页面只布局；状态与文案走统一入口；架构调整不得改变既有视觉与已有组件的对外 API。

## 6. 系统实现总览

```text
浏览器（PWA，三端共享 Core）
  App Shell ── 路由/导航/转场/错误边界/PWA 更新
  Screens/Features ── 只编排 Core 与 DataSource
  Core ── 领域模型、纯函数、状态派生（确定性副本）
  Data Layer ── DataSource(HTTP)、查询缓存、上传、SSE、离线读缓存
  3D ── CabinetScene（结构/布局）+ ClayScene(IR v2) → 共享渲染
        │  HTTPS 同源（Cookie 会话）
        ▼
服务器 ops 的宿主 Caddy（交付面外）── TLS、静态 PWA/文档站、安全头、SSE 直通
  │  静态 /srv/example-prod/site/current、文档 /srv/example-prod/docs；/api、/healthz、/readyz → 127.0.0.1:3000
  ▼
api 容器（Fastify API）── 鉴权、业务事务、任务入队 ──┐
                                                      ├── PostgreSQL（官方镜像）
worker 容器（单并发任务消费）── 任务执行与定时器 ─────┘
    ├── MediaStore（内容寻址文件）
    ├── renderer 容器（可选 override；隔离浏览器，后台五视图渲染）
    └── 外部 AI Provider、联网搜索、第三方商品目录（可关闭）
```

- 自建运行镜像有三个：`api`、`worker`（同一代码库、独立镜像与服务）与 `renderer`（受控浏览器渲染）；PostgreSQL 使用官方镜像。宿主 Caddy 由服务器 ops 管理，不进入本栈镜像或发布产物。
- 服务端按领域模块划分，跨模块只经 service 或任务调用，禁止跨模块查表。模块清单与依赖规则见 [backend.md](./backend.md)；运行组件与部署摘要见[系统架构](../system-architecture.md)。
- 公网 80/443 由服务器 ops 的宿主 Caddy 监听；api 只发布宿主回环 `127.0.0.1:3000`，worker、renderer、PostgreSQL 与控制面均不监听公网。详见[运维与交付](../operations/README.md)。

## 7. 关键状态与词典

| 名称 | 定义 | 权威存储 |
|---|---|---|
| 家庭上下文 | 请求解析出的 `family_id` + 成员角色；所有业务读写携带 | 会话 + `family_members` |
| 待归位（inbox） | 物品/容器没有有效放置祖先的派生结果 | 由 `cell_id`/`container_id`/`deleted_at` 派生，不落状态列 |
| 容量（件位） | 展示用占用估算；容量可配置；不构成写入限制 | `capacity_points` 列 + 共享估算函数 |
| 任务（job） | 异步工作单元；状态 `queued/running/done/dead/canceled` | `jobs` |
| 运行（run） | AI Harness 执行单元；生产有检查点，运行时仅摘要 | `runs`（+ 生产 `run_steps`） |
| 工作内容 | Run 内未确认的 Source/IR v2、测量、五视图与评价证据；确认前不改变物品绑定 | 工作内容存储 + 共享 schema（表名见详细设计） |
| 当前发布 revision | `Model.current_revision` 指向的不可变 revision；物品绑定指向精确 revision | 模型库当前指针 + 物品绑定列 |
| 发布状态 | 模型当前对外发布的 revision；为空表示草稿 | `Model.current_revision` |
| 内容状态 | 模型 revision 内容可用性 | revision 内容与资产状态（见详细设计） |
| 第三方商品缓存 | 外部条码商品在 `catalog_products(scope='third_party_cache')` 的永久单行；`source_ref='showapi:<barcode>'`，刷新整条覆盖，不设过期时间、无版本历史 | `catalog_products` + `product_barcodes`；未收录负缓存见 `catalog_lookup_cache`（7 天） |
| 扫码逻辑查询 | 一次扫码弹窗生命周期内的一次条码解析；最多 2 次 HTTP 尝试，失败即停，关闭重扫是新的一次 | 由请求生命周期派生，不落库 |
| 问题中心 | 安全、备份、发布、迁移、健康、CDN 证书、容量、运行时与控制面异常的只读设计契约；当前无独立 DB/API/页面 | 状态快照/审计/证据聚合，设计见[问题中心](../backend/problem-center.md) |
| 维度 | 尺寸 cm、件位、金额分、时间 ISO-8601 UTC（展示按家庭时区） | 共享 schema |
| 权限角色 | owner/admin/editor/viewer；当前不设儿童模式 | `family_members.role` |
| 模型库角色 | 管理员（owner/admin）管理全局系统库与本家庭模型；普通成员（editor）管理本家庭模型并绑定物品；viewer 只读 | 模型库权限谓词（见[模型库详细设计](./model-library.md) §9） |

## 8. 契约索引

| 契约面 | 权威文档 | 主要读者 |
|---|---|---|
| 需求编号与验收口径 | [需求分析](../requirements-analysis.md)、[后端开发需求](../backend/requirements.md) | 产品、实现、QA |
| 表结构与迁移 | [data-and-api.md](./data-and-api.md)、[持久化](../backend/persistence.md) | 后端、数据 |
| HTTP 端点、错误码、幂等与 SSE | [data-and-api.md](./data-and-api.md)、[API 契约](../backend/api.md) | 前后端 |
| 领域模型与不变量 | [领域模型](../backend/domain-model.md) | 后端、QA |
| 任务、队列与事件 | [任务与事件](../backend/jobs-and-events.md)、[backend.md](./backend.md) | 后端、Worker |
| 模型库详细契约 | [model-library.md](./model-library.md) | 后端、模型、验收 |
| 模型库测试策略 | [model-library-test-strategy.md](./model-library-test-strategy.md)、[测试与质量](../backend/testing-and-quality.md) | 模型、QA |
| 模型格式与生成 | [模型格式](../backend/model-format.md)、[模型生成](../backend/model-generation.md)、[clay-model-generator-design.md](./clay-model-generator-design.md) | 模型、Worker、前端 |
| 模型评价与质量门 | [模型评价](../backend/model-evaluation.md)、[模型管理](../backend/model-management.md)、[ai-results-contract.md](./ai-results-contract.md) | 模型、QA |
| 模型 Harness | [AI Harness](../backend/ai-harness.md)、[model-harness.md](./model-harness.md) | 模型、后端 |
| 客户端优先渲染 | [client-rendering.md](./client-rendering.md)、[模型渲染](../backend/model-rendering.md) | 模型、前端、后端 |
| UI 面与数据映射 | [ui-contract-matrix.md](./ui-contract-matrix.md)、[frontend.md](./frontend.md) | 前端、QA |
| UI 架构与设计系统 | [ui-architecture.md](./ui-architecture.md)、[design-system.md](./design-system.md)、[CSS 所有权](./css-ownership.md) | 前端、设计、评审 |
| UI 文案与术语 | [设计层文案规范](../../design/ui-vocabulary.md)、`apps/web/src/copy/lexicon.ts`、`apps/web/src/app/states/page-state-copy.ts` | 前端、设计、QA |
| 管理台 16 视图 | [admin-console.md](./admin-console.md)、[ui-contract-matrix.md](./ui-contract-matrix.md)、[data-and-api.md](./data-and-api.md) §7.16 | 前端、验收 |
| 布局与门禁 | [ui-layout-system.md](./ui-layout-system.md) | 前端、QA |
| 宿主运维 | [host-ops.md](./host-ops.md)、[运维总览](../operations/README.md)、[控制面](../operations/control-plane-design.md) | 运维、发布 |
| CI 与发布工作流 | [ci-workflows.md](./ci-workflows.md)、[CI 与发布](../operations/ci-release-design.md)、[测试策略](../operations/ci-test-strategy.md) | 运维、发布 |
| 机器契约 | `packages/shared` schema | 全栈 |

## 9. 需求追溯

| 能力域 | 需求 | 实现契约 |
|---|---|---|
| 身份、家庭与权限 | FR-101～106、BR-1xx、NFR-301/304 | data-and-api §7.1–§7.2；frontend §8；ui-contract-matrix §1–§3 |
| 空间、结构、摆放、容量 | FR-201～205、FR-301～305、BR-2xx/3xx | data-and-api §7.3–§7.5；backend §4.2；frontend §11；ui-contract-matrix 柜体/容器 |
| 物品、集合、状态、历史 | FR-401～406、BR-4xx | data-and-api §7.6；backend §4.3；frontend §9/§11；ui-contract-matrix 物品 |
| 库存、批次、提醒 | FR-501～505、FR-1001、BR-5xx/11xx | data-and-api §7.7/§7.13；backend §4.3；frontend §11 |
| 商品目录与条码 | FR-601～605、BR-6xx | data-and-api §7.8；backend §4.4；frontend 扫码/商品管理；第三方缓存只读 + 硬删除 |
| 检索与 AI | FR-701～704、FR-801～804、BR-7xx/10xx | data-and-api §7.9–§7.10；backend §4.7；ai-results-contract；frontend 找物/AI 失败态；`item.model.find`、模型建议与静默合并 |
| 媒体与模型平台 | FR-901～904、BR-8xx/9xx | data-and-api §7.11–§7.12；模型专题；frontend §12 |
| 管理台与数据管理 | FR-1101～1104、BR-12xx | data-and-api §7.16；admin-console；ui-contract-matrix 管理台（含第三方目录删除） |
| 质量与交付 | NFR-1xx～5xx、BR-13xx | backend §12；frontend 性能预算；[CI 测试策略](../operations/ci-test-strategy.md)、[host-ops.md](./host-ops.md)、[ci-workflows.md](./ci-workflows.md) |

## 10. 验收门禁

实现阶段以本目录为基线，以下门禁全部通过才视为功能完成：

1. **契约**：`packages/shared` 生成 OpenAPI；请求/响应 schema 与本目录一致；契约测试覆盖全部端点；未注册错误码不得上线。
2. **权限**：角色矩阵（owner/admin/editor/viewer）与跨家庭访问的自动化测试覆盖所有写操作；只读成员收到 403 时前端呈现禁用与解释，而非静默失败。
3. **并发与幂等**：库存、结构迁移、集合拆分、批量移动、上传完成、模型确认/发布、邀请接受具备并发与重放测试。
4. **容量**：全部写路径存在“超容量仍成功、仅提示”的负向断言。
5. **空 UI**：ui-contract-matrix 中每个保留入口都有真实接口或明确属纯客户端状态；扩展边界入口默认不渲染。
6. **模型**：Clay Scene IR v2 是唯一运行格式；15 类基础形状与 5 个受限工具构成的六阶段生成流程可复现；评价不可用标记检查未完成并允许重试，不自动放行；家庭模型由成员预览确认后，同一事务内发布当前 revision 并绑定物品；系统模型由管理员审核并发布；系统与家庭完全归一化，硬删除受引用守卫，发行物双向全量替换，RuntimeProfile 原子 cutover；50 件常见家庭物品人工盲评 ≥80% 可辨识；AI 新建物品的模型建议经 `item.model.find` 产生 code 并由服务端校验，至少调用一次工具才允许自动绑定，绑定失败不回滚物品，手动新建不自动绑定；不引入 Geometry Kernel、Manifold、WASM 或 8 阶段流程。
7. **问题中心**：只保留设计契约，当前运行面没有独立问题表、API 或页面；管理台无问题页，只提供只读状态/任务/存储与固定低风险队列。
8. **管理台**：16 视图（总览/物品/低库存/柜子/收纳盒/分类与标签/借还/商品目录/模型工作室/导入导出/成员/运维中心/任务/审计/存储/设置）均有服务端契约或明确纯客户端状态；系统集发行物与 RuntimeProfile 分别由导入导出与运维中心的页签/区块承载，不单独占视图；不提供应用发布、回滚、恢复、演练的 Web 入口。
9. **性能**：NFR-101/102/103/106/107/108 有可复现压测记录；3D 达到 NFR-105 且画质档位显式、无静默降级。
10. **离线**：断网时读缓存可用、写操作禁用并解释、恢复后按版本失效重取。
11. **测试入口**：全部测试、扫描与质量门禁只由 `ops test` 的 7 个 profile（`fast/ci/db/render/e2e/docs/release`）编排；`ops ci` 是本地发布包构建（GitHub Release 链未启用时的生产来源），不是测试入口；公网部署只经 `ops deploy --release <release-id>`。
12. **文档**：知识文档链接有效；进度记录在 `docs/progress/`；旧文档不再被引用为实现依据。

## 11. 相关文档

- 需求与约束：[需求分析](../requirements-analysis.md)、[后端开发需求](../backend/requirements.md)
- 架构与取舍：[架构总目录](../index.md)、[系统架构](../system-architecture.md)、[B/S 架构](../browser-server-architecture.md)、[三端平台架构](../platform-architecture.md)、[备选方案与取舍](../alternatives-and-tradeoffs.md)
- 运维与交付：[运维总览](../operations/README.md)、[运维平台](../operations/devops-platform.md)、[控制面](../operations/control-plane-design.md)、[CI 与发布](../operations/ci-release-design.md)、[CI 测试策略](../operations/ci-test-strategy.md)、[部署设计](../operations/deployment-design.md)、[发布与信任](../operations/release-and-trust.md)、[备份与恢复](../operations/backup-restore.md)、[恢复与可观测](../operations/recovery-observability-design.md)、[运行时安全](../operations/runtime-security-design.md)、[静态资源版本](../operations/static-asset-versioning.md)、[生产 runbook](../operations/production-runbook.md)
- 后端专题：[领域模型](../backend/domain-model.md)、[持久化](../backend/persistence.md)、[API](../backend/api.md)、[认证与安全](../backend/auth-and-security.md)、[任务与事件](../backend/jobs-and-events.md)、[检索与 AI](../backend/search-and-ai.md)、[媒体与模型](../backend/media-and-models.md)、[模型系统](../backend/model-system.md)、[模型格式](../backend/model-format.md)、[模型生成](../backend/model-generation.md)、[模型评价](../backend/model-evaluation.md)、[模型管理](../backend/model-management.md)、[AI Harness](../backend/ai-harness.md)、[库存与商品](../backend/inventory-and-catalog.md)、[摆放与容量](../backend/placement-and-capacity.md)、[可观测与运维](../backend/observability-and-ops.md)、[问题中心](../backend/problem-center.md)、[测试与质量](../backend/testing-and-quality.md)、[失败用例](../backend/edge-cases-and-failures.md)
- 设计与交互：`docs/design/`（概念、视觉、设计系统、交互规格、系统流程）
- 模型与 AI 实现：[model-and-ai.md](./model-and-ai.md)、[clay-model-generator-design.md](./clay-model-generator-design.md)、[model-harness.md](./model-harness.md)、[ai-results-contract.md](./ai-results-contract.md)
- 交付实现：[host-ops.md](./host-ops.md)、[ci-workflows.md](./ci-workflows.md)
