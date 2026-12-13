# 归位 GUIWEI 架构文档

> 本目录是归位 GUIWEI 当前有效架构的**知识型总集**：从需求与约束出发，经 B/S 形态、系统与平台架构、后端与模型专题，收敛到实现契约与运维交付。全书只描述当前设计——是什么、为什么、如何工作、边界与扩展点；进度、轮次与历史版本不在本目录。
>
> 本文是全书总目录：说明阅读路径、文档分层与权威关系、术语，以及各组文档的导航。具体结论只在各篇正文定义一次，本文不重复。

## 1. 阅读路径

不同角色不必按目录顺序通读，但应按下列路径建立上下文；路径中的每一篇都假定读者已读过其前驱。

| 读者 | 目标 | 建议顺序 |
|------|------|----------|
| 新人 / 评审者 | 先理解问题、约束与形态，再进入细节 | [需求分析](./requirements-analysis.md) → [B/S 架构](./browser-server-architecture.md) → [系统架构](./system-architecture.md) → [三端平台架构](./platform-architecture.md) → [备选方案与取舍](./alternatives-and-tradeoffs.md) → [实现级详细设计](./implementation/index.md) |
| 后端实现者 | 建立领域边界与契约后编码 | [系统架构](./system-architecture.md) §4 → [后端设计](./backend/index.md) → [领域模型](./backend/domain-model.md) → [持久化](./backend/persistence.md) → [迁移检查单](./backend/migration-checklist.md) → [API](./backend/api.md) → [任务与事件](./backend/jobs-and-events.md) → [数据与接口契约](./implementation/data-and-api.md) → [后端实现设计](./implementation/backend.md) |
| 前端实现者 | 理解权威边界、三端共享与 UI 契约 | [B/S 架构](./browser-server-architecture.md) §5–§7 → [三端平台架构](./platform-architecture.md) → [UI 架构](./implementation/ui-architecture.md) → [设计系统实现契约](./implementation/design-system.md) → [前端实现设计](./implementation/frontend.md) → [UI 契约矩阵](./implementation/ui-contract-matrix.md) → [UI 布局体系](./implementation/ui-layout-system.md) |
| 运维者 | 掌握公网环境、发布、备份与恢复 | [运维总览](./operations/README.md) → [运维平台](./operations/devops-platform.md) → [控制面](./operations/control-plane-design.md) → [CI 与发布](./operations/ci-release-design.md) → [测试策略](./operations/ci-test-strategy.md) → [部署](./operations/deployment-design.md) → [发布与信任](./operations/release-and-trust.md) → [备份与恢复](./operations/backup-restore.md) → [恢复与可观测](./operations/recovery-observability-design.md) → [运行时安全](./operations/runtime-security-design.md) → [静态资源版本](./operations/static-asset-versioning.md) → [公网环境 Runbook](./operations/production-runbook.md) |
| 模型 / AI 方向 | 理解模型库边界、内容链与版本契约 | [模型库](./backend/model-library.md) → [模型系统](./backend/model-system.md) → [模型格式](./backend/model-format.md) → [Clay 配方语言](./backend/clay-recipe-language.md) → [模型生成](./backend/model-generation.md) → [模型渲染](./backend/model-rendering.md) → [模型评价](./backend/model-evaluation.md) → [模型管理](./backend/model-management.md) → [媒体与模型](./backend/media-and-models.md) → [AI Harness](./backend/ai-harness.md) → [AI 接入](./backend/ai-integration.md) → [AI 使用](./backend/ai-usage.md) → [模型库详细设计](./implementation/model-library.md) → [模型库测试策略](./implementation/model-library-test-strategy.md) |
| 追溯者 | 查某个 ADR 编号的由来与现状 | [架构决策登记](./decisions.md)（历史治理记录；当前设计以本目录知识正文为准） |

## 2. 文档分层与权威关系

文档按「问题 → 形态 → 领域 → 契约 → 交付 → 治理」分层。发生表述冲突时，按下列顺序取当前设计依据；低层不得覆盖高层。

| 层 | 文档组 | 回答的问题 | 权威性 |
|----|--------|------------|--------|
| 1 需求与约束 | [需求分析](./requirements-analysis.md)、[后端开发需求](./backend/requirements.md) | 要解决什么问题、必须满足什么、边界在哪里 | 功能/数据/质量需求的编号与验收口径 |
| 2 形态与总体 | [B/S 架构](./browser-server-architecture.md)、[系统架构](./system-architecture.md)、[三端平台架构](./platform-architecture.md) | 为什么是 B/S、权威在哪、系统由什么组成、三端如何共享 | 形态、职责边界、运行时组件、平台分层 |
| 3 领域与专题 | [后端设计](./backend/index.md) 各篇、[模型库](./backend/model-library.md) 与[模型系统](./backend/model-system.md) 各篇 | 各领域的模型、不变量、流程与边界 | 领域概念与专题口径 |
| 4 实现契约 | [实现级详细设计](./implementation/index.md) 各篇 | 表结构、端点、字段、状态机、页面映射如何落地 | 机器契约与实现级细节；`packages/shared` 的 schema 是机器可读唯一来源 |
| 5 运维与交付 | [运维总览](./operations/README.md) 及 operations 各篇 | 公网环境如何构建、发布、回滚、备份、恢复与防护 | 发布单元、命令、备份/恢复、运行安全与操作边界 |
| 6 治理与历史 | [架构决策登记](./decisions.md)；`docs/progress/` | 历史 ADR 编号、过往阶段与证据 | **仅追溯**，不构成当前设计依据 |

四条权威规则：

1. **当前架构文档高于历史登记**：`decisions.md` 是历史治理记录；ADR 摘要与状态只用于追溯，任何 ADR 与新架构冲突时以本目录知识正文为准。
2. **实现契约高于概念描述**：同一事实以第 4 层的实现契约为准；概念文档与契约冲突时回改概念文档，而不是在实现中二选一。
3. **机器契约高于文字示例**：`packages/shared` 的 Zod schema 是唯一机器可读契约源；端点与错误契约在[数据与接口契约](./implementation/data-and-api.md)展开，DDL 由迁移文件与[生成字典](./backend/schema.generated.md)表达。
4. **单一事实来源**：每个结论只在一篇文档定义；其他文档用链接引用，不复制。需求编号（`FR-*`/`DR-*`/`NFR-*`/`C-*`/`A-*`/`OQ-*`、`BR-*`/`E2E-*`）在全目录复用。

## 3. 术语表

| 术语 | 定义 |
|------|------|
| 公网环境 | 阿里云 VPS `203.0.113.10`、域名 `https://abcde.example.invalid` 上的运行环境；生产级测试环境，数据可重建，但与开发环境严格隔离 |
| 开发环境 | `192.0.2.51`（`https://ab.invalid`）与本地诊断机 `192.0.2.52`；不承载公网流量，不复用公网密钥与数据 |
| 生产级测试环境 | 公网环境的数据定位：允许测试账号与测试数据，可从零重建；已启用的站点、备份、回滚与安全约束仍然适用，破坏性操作须先备份并确认 |
| `ops` | 公网宿主上的单一运维入口；公开 11 个核心运维子命令（bootstrap/doctor/status/backup/verify/drill/restore/deploy/rollback/gc/test），`ci` 为构建兜底，`agent` 为 systemd 内部入口；站点安装/切换由 deploy/rollback 内部调用；CDN、维护态与发布下载分别由受支持的 `ops cdn` / `ops maintenance` / `ops release fetch` 提供 |
| `ops test` | 唯一测试与检查入口；7 个 profile：`fast`、`ci`、`db`、`render`、`e2e`、`docs`、`release` |
| `ops ci` | 本地 release bundle 构建（镜像/站点/迁移包 + 校验清单），仅作为 GitHub 不可用时的构建兜底；传输/部署由部署链消费，不是测试入口 |
| `ops cdn` | CDN 运维子命令：域名状态、回源与缓存配置（站点 `/assets/**` 与公开媒体/模型资产能力 URL）、证书签发/部署/续期、资源刷新与一致性校验；不改 DNS、不删除域名 |
| `ops deploy` | 公网部署入口：`ops deploy --release <tag>` 读取并校验发布产物（GitHub Release 或本地兜底暂存目录）后单槽替换 |
| 单槽部署 | 同一时刻只运行一个应用版本；新版本校验、迁移与备份后替换旧容器，停机 1–5 分钟，失败自动回滚 |
| 发布产物 | GitHub Actions 在语义化 tag 上构建的镜像 tar、站点 tar、迁移包、`SHA256SUMS` 与 `build-info.json` |
| 构建兜底 | GitHub 不可用时由开发机执行 `ops ci` 构建同一产物并传输部署，不改变发布单元与校验口径 |
| OSS 备份 | 数据库与媒体的全量备份唯一权威存储；每日 1 次 + 部署前 1 次，保留 30 天，季度隔离恢复演练 |
| 站点版本目录 | `site/releases/<version>/` 形式的不可变静态产物目录，配合 `releases.json` 清单与 `current`/`previous` 指针 |
| Clay Source | 受限 TypeScript/TSX 源：作者与 AI 产出的模型内容，服务端沙箱编译，运行端不执行 |
| Clay Scene IR v2 | 由 Clay Source 确定性编译得到的唯一运行格式；运行端只消费 IR |
| 基础形状 | 盒、柱、球、回转、环、圆片、轮廓板、楔形、胶囊、空心管与组合节点；模型形态由基础形状 + 参数 + 组合 + 近似表达 |
| 21 个 canonical recipe | 语言校准集、共享渲染回归集与质量评价基线；不是对象模板或类别白名单 |
| Model | 模型身份：名称、公开元数据、作用域（system/family）与当前发布 revision；系统与家庭共用同一聚合 |
| revision | 不可变的模型内容版本（Source/IR 引用、资产、版本向量与 RuntimeProfile），以 `(model_id, content_digest)` 标识；物品绑定指向精确 revision |
| current revision | `Model.current_revision`，模型当前对外发布的 revision；为空表示未发布；发布只保留这一个当前指针 |
| 模型库角色 | 只有管理员与普通成员两种：管理员为身份域 owner/admin，管理全局系统库与本家庭模型；普通成员为具备家庭写权限的成员（editor），在所属家庭内生产、预览确认与发布家庭模型并绑定物品；viewer 为身份域只读状态；不设模型库专属角色层级，不存在跨家庭管理 |
| 预览确认 | 候选 revision 通过质量门后由成员（家庭模型）或管理员（系统模型）作出的决定；家庭模型的确认同时把 revision 设为 `current_revision` 并绑定物品 |
| 模型库 | 模型身份、revision、生产工作台、当前发布指针、目录读投影与系统模型发行链的领域边界；见[模型库](./backend/model-library.md) |
| RuntimeProfile | 运行时内容格式、编译与渲染契约的版本标识；环境只有一个当前值，发布/导出/导入/渲染只接受当前值 |
| 问题中心 | 安全、备份、发布、迁移、健康、证书、容量、运行时与控制面异常的只读设计契约；类型/严重性/状态/指纹与保留期见[问题中心](./backend/problem-center.md)；当前运行面由状态/审计/日志聚合，不新增独立存储/API/页面 |
| 件位 | 容量的展示单位；容量只展示、不裁决，任何写入不因容量被拒绝 |
| 商品条码目录 | ShowAPI 66-22 的条码查询能力；家庭商品优先，第三方正缓存永久、未收录负缓存 7 天；管理台只读 + 硬删除 |
| 模型建议 | AI 新建物品时通过全量短码+名称索引与只读工具 `item.model.find` 选出的模型；最终只返回 code，服务端校验后 best-effort 绑定 |
| 家庭上下文 | 请求解析出的家庭范围与成员角色；所有业务读写携带，是授权与数据隔离的锚点 |

## 4. 总目录

### 4.1 顶层：需求、形态与总体架构

| 文档 | 内容 |
|------|------|
| [requirements-analysis.md](./requirements-analysis.md) | 功能/数据/质量需求、约束与假设、开放外部事实、需求追溯 |
| [browser-server-architecture.md](./browser-server-architecture.md) | B/S 本质、客户端/服务端职责矩阵、权威边界、状态与安全、部署与通信 |
| [system-architecture.md](./system-architecture.md) | 运行时组件、模块划分、典型数据流、存储、安全、部署与交付摘要 |
| [platform-architecture.md](./platform-architecture.md) | 三端共享 Core、平台壳层、设备档与导航矩阵、交付与运行时边界 |
| [alternatives-and-tradeoffs.md](./alternatives-and-tradeoffs.md) | 当前架构取舍、被排除的替代路线与重访条件 |
| [decisions.md](./decisions.md) | ADR 编号与现行状态的历史治理登记（非知识型正文） |
| [test-automation-safety.md](./test-automation-safety.md) | 浏览器自动化与测试基础设施的安全边界 |

### 4.2 运维与交付（operations）

| 文档 | 内容 |
|------|------|
| [operations/README.md](./operations/README.md) | 公网环境运维总览：拓扑、入口、铁律与阅读顺序 |
| [operations/devops-platform.md](./operations/devops-platform.md) | 运维平台总体设计：运行面、交付面、数据面、容器与边界 |
| [operations/control-plane-design.md](./operations/control-plane-design.md) | 宿主控制面：`ops` CLI、scripts、systemd、命令契约、权限、状态与幂等 |
| [operations/ci-release-design.md](./operations/ci-release-design.md) | GitHub Actions 构建与发布：tag、产物、`SHA256SUMS`、`build-info`、缓存与失败语义 |
| [operations/ci-test-strategy.md](./operations/ci-test-strategy.md) | `ops test` 唯一入口、7 个 profile、范围选择、时长与本地/GHA 一致性 |
| [operations/deployment-design.md](./operations/deployment-design.md) | 单槽部署、备份、迁移、健康门禁、自动回滚、版本保留与停机语义 |
| [operations/runtime-security-design.md](./operations/runtime-security-design.md) | 公网入口、容器与网络、Renderer、管理员、SSH、secrets 与日志脱敏 |
| [operations/recovery-observability-design.md](./operations/recovery-observability-design.md) | OSS 备份/校验/演练/恢复、状态采集、问题中心设计契约与无远程告警 |
| [operations/release-and-trust.md](./operations/release-and-trust.md) | 发布单元、工件、`SHA256`/`build-info` 信任、公开仓约束与回退语义 |
| [operations/backup-restore.md](./operations/backup-restore.md) | 备份对象、流程、恢复、演练与 RPO/RTO |
| [operations/static-asset-versioning.md](./operations/static-asset-versioning.md) | 站点版本目录、清单、`current`/`previous` 与保留清理 |
| [operations/production-runbook.md](./operations/production-runbook.md) | 日常检查、发布、回滚、备份/恢复与禁止事项 |

### 4.3 后端领域（backend）

| 文档 | 内容 |
|------|------|
| [backend/index.md](./backend/index.md) | 后端知识库入口、设计前提与阅读顺序 |
| [backend/requirements.md](./backend/requirements.md) | 后端开发需求：前端契约映射、服务端能力（含条码商品与 AI 新建模型自动绑定）、权威约束与验收 |
| [backend/overview.md](./backend/overview.md) | 进程模型、模块划分、请求生命周期、配置与环境 |
| [backend/domain-model.md](./backend/domain-model.md) | 实体、聚合、不变量、状态机与一致性 |
| [backend/persistence.md](./backend/persistence.md) | PostgreSQL 表清单、不变量语义、事务、并发、保留与备份 |
| [backend/database-principles.md](./backend/database-principles.md) | 数据库定位、五条原则、迁移规则、自愈边界与文档/生成物维护 |
| [backend/database-invariants.md](./backend/database-invariants.md) | 7 条数据库不变量、只读检查 SQL 与执行面 |
| [backend/migration-checklist.md](./backend/migration-checklist.md) | 每次结构变更的 8 项检查单、破坏性变更附加项与证据口径 |
| [backend/schema.generated.md](./backend/schema.generated.md) | 运行库结构快照：表、列、键、约束、索引（脚本生成） |
| [backend/api.md](./backend/api.md) | REST 契约、端点、错误、幂等、分页、上传、SSE 与兼容 |
| [backend/auth-and-security.md](./backend/auth-and-security.md) | 认证（Passkey 严格 UV/恢复码/扫码登录）、会话、邀请、RBAC、对象级授权、上传与密钥 |
| [backend/jobs-and-events.md](./backend/jobs-and-events.md) | 任务队列、Run、调度、重试/死信、SSE 与可观测 |
| [backend/search-and-ai.md](./backend/search-and-ai.md) | 索引管线、混合检索、AI 网关、配额、隐私与评测 |
| [backend/inventory-and-catalog.md](./backend/inventory-and-catalog.md) | 库存/批次/流水、低库存、商品目录、ShowAPI 66-22 条码查询、永久正缓存/7 天负缓存、商品图与管理台硬删除 |
| [backend/placement-and-capacity.md](./backend/placement-and-capacity.md) | 结构/格位/叠放/容量权威、结构迁移与并发 |
| [backend/observability-and-ops.md](./backend/observability-and-ops.md) | 日志/指标/SLO、状态采集、备份恢复与运行边界 |
| [backend/problem-center.md](./backend/problem-center.md) | 问题来源、生命周期、保留与管理台只读边界 |
| [backend/testing-and-quality.md](./backend/testing-and-quality.md) | 业务不变量、测试案例矩阵、测试数据与门禁映射 |
| [backend/edge-cases-and-failures.md](./backend/edge-cases-and-failures.md) | 失败模式目录、恢复与降级策略 |
| [backend/workspace-image-ownership.md](./backend/workspace-image-ownership.md) | 工作区镜像的归属、可见性与生命周期边界 |

### 4.4 模型与 AI

| 文档 | 内容 |
|------|------|
| [backend/model-library.md](./backend/model-library.md) | 模型库领域架构：单 Model 聚合、revision、生产工作台、当前发布指针、目录、发行链、RuntimeProfile、权限与不变量 |
| [backend/model-system.md](./backend/model-system.md) | 模型系统总览：内容链、质量门、版本契约与模型库边界 |
| [backend/model-format.md](./backend/model-format.md) | 唯一模型格式：Clay Source、Clay Scene IR v2、基础形状库、预算与门禁 |
| [backend/clay-recipe-language.md](./backend/clay-recipe-language.md) | Clay 配方语言：语法、组件、限制与编译契约 |
| [backend/parametric-clay-recipes.md](./backend/parametric-clay-recipes.md) | 参数化配方、编译参数与渲染实例参数 |
| [backend/model-generation.md](./backend/model-generation.md) | 生成流程：6 阶段、5 个工具、修正预算、恢复与失败清理 |
| [backend/model-rendering.md](./backend/model-rendering.md) | 共享渲染、五视图、坐标、真实/展示尺寸、实例变换与缓存 |
| [backend/model-evaluation.md](./backend/model-evaluation.md) | 技术门禁、视觉自检、质量证据与 50 件盲评验收 |
| [backend/model-management.md](./backend/model-management.md) | 生产工作台与治理操作：生产、审核、发布、提升、硬删除、发行与 RuntimeProfile 升级 |
| [backend/model-assets.md](./backend/model-assets.md) | 21 个 canonical 基线、工程内容库与开放品类覆盖 |
| [backend/media-and-models.md](./backend/media-and-models.md) | 上传与文件生命周期、派生资产、引用与 GC |
| [backend/ai-harness.md](./backend/ai-harness.md) | Harness 软件架构：宿主、Profile/Skill、工具契约、状态与恢复 |
| [backend/ai-integration.md](./backend/ai-integration.md) | AI 接入：能力编排、工具层、上下文/产物与人机闭环 |
| [backend/ai-usage.md](./backend/ai-usage.md) | AI 系统架构：两平面、能力契约、网关、评测、成本与访问 |

### 4.5 实现级详细设计（implementation）

| 文档 | 内容 |
|------|------|
| [implementation/index.md](./implementation/index.md) | 实现设计入口、权威层级、实现原则与验收门禁 |
| [implementation/model-library.md](./implementation/model-library.md) | 模型库实现级详细设计：聚合与持久化映射、命令与事务序列、目录与缓存、发行链全量替换、RuntimeProfile cutover、权限谓词、并发锁序与端点契约 |
| [implementation/model-library-test-strategy.md](./implementation/model-library-test-strategy.md) | 模型库测试策略：领域与契约、事务与并发、API 权限、发行链、RuntimeProfile cutover、失败矩阵与夹具隔离 |
| [implementation/data-and-api.md](./implementation/data-and-api.md) | 数据约束语义、状态机与枚举、配置 schema、全量端点契约、错误码（DDL 见迁移文件与生成字典） |
| [implementation/backend.md](./implementation/backend.md) | 后端工程结构、模块 service、UoW、事务、Worker/Run、迁移与观测 |
| [implementation/frontend.md](./implementation/frontend.md) | 前端分层、路由页面矩阵、DataSource、状态分层、认证、客户端渲染 daemon、PWA 与首屏预算 |
| [implementation/admin-console.md](./implementation/admin-console.md) | 管理台入口架构、路由、壳层、共享桌面组件与复用映射 |
| [implementation/ui-contract-matrix.md](./implementation/ui-contract-matrix.md) | 逐 UI 面 → 接口/缓存/状态/权限/空态的映射与验收 |
| [implementation/ui-architecture.md](./implementation/ui-architecture.md) | UI 架构目的与目标、分层模型、交互/视觉/架构优先级、视觉基线、系统化约束、治理与迁移验收 |
| [implementation/design-system.md](./implementation/design-system.md) | token 四层与命名、`@layer`、组件 API 与清单、页面模板、七态、响应式、内容词表、评审与验收清单 |
| [implementation/ui-layout-system.md](./implementation/ui-layout-system.md) | 布局体系、响应式容器、管理台与设备壳的布局契约 |
| [implementation/code-documentation.md](./implementation/code-documentation.md) | 代码文档规范、注释边界与生成同步 |
| [implementation/css-ownership.md](./implementation/css-ownership.md) | CSS 模块归属与样式职责边界 |
| [implementation/ui-diy-exceptions.md](./implementation/ui-diy-exceptions.md) | UI 自定义例外与允许的偏离边界 |
| [implementation/model-and-ai.md](./implementation/model-and-ai.md) | 模型与 AI 模块职责、跨层不变量与详细契约入口 |
| [implementation/clay-model-generator-design.md](./implementation/clay-model-generator-design.md) | Clay Source、IR v2、编译器、渲染、评价、Harness 与恢复的实现契约 |
| [implementation/ai-results-contract.md](./implementation/ai-results-contract.md) | AI 结果与失败契约：成功字段、错误码与禁止静默降级 |
| [implementation/model-harness.md](./implementation/model-harness.md) | 模型 Harness 实现：Run 生命周期、阶段检查点、工具、预算、取消/恢复与清理 |
| [implementation/client-rendering.md](./implementation/client-rendering.md) | 客户端优先渲染（P0 已实现、默认关闭）：全局 Worker、心跳/租约、单任务串行、IR 下发、回退与来源记录 |
| [implementation/host-ops.md](./implementation/host-ops.md) | 宿主 `ops` 实现：脚本职责、命令契约、状态/审计文件、部署/备份/恢复步骤 |
| [implementation/ci-workflows.md](./implementation/ci-workflows.md) | GitHub Actions 实现：workflow 触发/权限/步骤、产物与校验、缓存与发布约束 |

### 4.6 相邻知识层

| 文档组 | 内容 |
|--------|------|
| [设计文档](../design/index.md) | 概念、视觉方向、设计系统、交互规格与系统流程；回答「长什么样、怎么交互」 |
| [研究文档](../research/index.md) | 外部平台事实、能力验证与性能结论；回答「外部世界允许什么」 |
| `docs/progress/` | 迭代记录、验证证据与截图历史；回答「何时做了什么、结果如何」，不属于本知识集 |

## 5. 约定与维护

- **只写当前设计**：知识型文档不出现日期、轮次、版本差异、进度状态与决策过程；需要记录执行状态时写入 `docs/progress/`。
- **单位统一**：尺寸厘米（cm）、容量件位、金额分、时间存储 UTC、展示按家庭时区。
- **命名统一**：同一概念在各文档使用同一名称；命令、profile、容器、形状、工具、IR、预算、质量门、备份与保留等事实只在其权威文档定义一次。
- **链接可验证**：跨文档引用使用相对路径；标题或章节调整时同步更新引用，避免失效锚点。
- **决策与知识分离**：新架构结论写入知识正文；ADR 登记只保留编号、历史摘要与现行状态，不重复架构描述，也不作为实现依据。
