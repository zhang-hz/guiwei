# 后端设计知识库

本目录描述归位 GUIWEI 服务端的**当前有效设计**：需求驱动、可演进、可直接指导实现。它不记录开发进度、迭代轮次或版本差异；历史沿革见 `docs/progress/`。

## 1. 阅读路径

先读 [总览](./overview.md) 建立运行时、进程与模块心智模型，再按任务选读：

| 任务 | 阅读顺序 |
|------|----------|
| 实现某个业务能力 | [领域模型](./domain-model.md) → [持久化](./persistence.md) → [API](./api.md) → 对应专题 |
| 改数据模型或迁移 | [领域模型](./domain-model.md) → [持久化](./persistence.md) → [迁移检查单](./migration-checklist.md) → [失败用例](./edge-cases-and-failures.md) |
| 改认证、权限或上传 | [认证与安全](./auth-and-security.md) → [API](./api.md) §4 → [领域模型](./domain-model.md) §4 |
| 改异步任务或 AI 生产 | [任务与事件](./jobs-and-events.md) → [AI 系统架构](./ai-usage.md) → [AI Harness](./ai-harness.md) |
| 改检索或 AI 网关 | [检索与 AI](./search-and-ai.md) → [AI 接入架构](./ai-integration.md) |
| 改扫码、条码商品或第三方目录 | [库存与商品](./inventory-and-catalog.md) §7 → [API](./api.md) → [持久化](./persistence.md) |
| 改模型库、格式或生成 | [模型库](./model-library.md) → [模型系统](./model-system.md) → [模型格式规范](./model-format.md) → [模型生成](./model-generation.md) → [模型管理](./model-management.md) |
| 改部署、备份或恢复 | [可观测与运维](./observability-and-ops.md) → [问题中心](./problem-center.md) |
| 改测试或质量门禁 | [测试与质量](./testing-and-quality.md) → [自动化测试安全](../test-automation-safety.md) |

## 2. 文档地图

> 机器字段以共享 schema 为唯一契约源，文档不得与之各立一套定义。模型库的领域权威见[模型库](./model-library.md)，模型系统总览与内容链接口见[模型系统](./model-system.md)，工程职责见[模型与 AI](../implementation/model-and-ai.md)；非模型能力按各自实现契约组织。

| 文档 | 内容 |
|------|------|
| [requirements.md](./requirements.md) | 后端开发需求：从前端已有界面/交互推导的服务端能力、权威原则、验收、前后端对齐项 |
| [overview.md](./overview.md) | 运行时与进程模型、模块划分、请求生命周期、配置与环境、扩展点 |
| [domain-model.md](./domain-model.md) | 领域实体、聚合边界、不变量、状态机、生命周期 |
| [persistence.md](./persistence.md) | 数据表、约束、索引、事务、并发、迁移、保留与备份 |
| [database-principles.md](./database-principles.md) | 数据库定位、五条原则、迁移规则、自愈边界、文档/生成物维护 |
| [database-invariants.md](./database-invariants.md) | 7 条数据库不变量、只读检查 SQL 映射、输出约定与执行面 |
| [migration-checklist.md](./migration-checklist.md) | 每次结构变更的 8 项检查单、破坏性变更附加项与证据口径 |
| [schema.generated.md](./schema.generated.md) | 运行库结构快照：表、列、键、约束、索引（脚本生成，禁止手写） |
| [api.md](./api.md) | HTTP 契约、资源与端点、错误、幂等、分页、上传、SSE、版本与兼容 |
| [auth-and-security.md](./auth-and-security.md) | Passkey（严格 UV）/密码/恢复码、手机扫码登录、会话、邀请、RBAC、对象级授权、上传与密钥 |
| [jobs-and-events.md](./jobs-and-events.md) | 任务队列、Run、调度、重试/死信、导出/索引/提醒 |
| [search-and-ai.md](./search-and-ai.md) | 检索索引管线、混合检索、AI 网关、配额、隐私、降级与评测 |
| [media-and-models.md](./media-and-models.md) | 文件上传/内容寻址、参考源、模型视图资产、`file_refs` 引用保护与 GC |
| [workspace-image-ownership.md](./workspace-image-ownership.md) | 生成工作区图片来源登记、晚回传补偿与物理删除边界 |
| [model-library.md](./model-library.md) | 模型库领域架构：Model/Revision、生产工作台、当前发布指针、目录、系统模型发行链、RuntimeProfile、权限与不变量 |
| [model-system.md](./model-system.md) | 模型系统总览：内容链、质量门、版本契约与模型库边界 |
| [model-format.md](./model-format.md) | 唯一模型格式：受限 Clay TSX Source → Clay Scene IR v2；15 类基础形状、版本、哈希与校验门禁 |
| [model-generation.md](./model-generation.md) | 6 阶段生成流程、5 个工具、预算与失败语义、质量修正与持久恢复 |
| [model-rendering.md](./model-rendering.md) | 同源渲染、五视图、客户端优先（P0 已实现、默认关闭）、实例展示尺寸与真实尺寸、颜色、坐标与缓存 |
| [model-evaluation.md](./model-evaluation.md) | 技术门禁、AI 多模态自检（评价阻断）与评价证据边界 |
| [model-management.md](./model-management.md) | 生产工作台与治理操作：生产、审核、发布、提升、硬删除、发行与 RuntimeProfile 升级 |
| [parametric-clay-recipes.md](./parametric-clay-recipes.md) | 原生参数化配方、内容库与实例参数的边界 |
| [clay-recipe-language.md](./clay-recipe-language.md) | 受限 Clay TSX 语言：白名单、组件、参数与错误诊断 |
| [ai-usage.md](./ai-usage.md) | AI 系统架构：运行时/生产两平面、能力契约、网关、生产闭环、评测、成本、访问、失败与可观测 |
| [ai-integration.md](./ai-integration.md) | AI 接入架构：能力编排器、工具层、上下文/产物、运行时与生产接入、人机反馈闭环 |
| [ai-harness.md](./ai-harness.md) | AI Harness 软件架构：API/Worker 宿主、Profile/Skill、工具契约与结果栈、运行模型、状态与恢复 |
| [model-assets.md](./model-assets.md) | 21 个 canonical 模型（IR v2 回归基线）、工程内容库与开放覆盖度 |
| [inventory-and-catalog.md](./inventory-and-catalog.md) | 库存/批次/有效期、出入库流水、低库存；商品目录、ShowAPI 66-22 条码查询、永久正缓存/7 天负缓存、商品图与管理台硬删除 |
| [placement-and-capacity.md](./placement-and-capacity.md) | 结构生成、叠放布局、容量展示、结构迁移、并发控制 |
| [observability-and-ops.md](./observability-and-ops.md) | 日志/指标/追踪、SLO 与问题检测、构建发布、备份恢复、容量规划与 runbook |
| [problem-center.md](./problem-center.md) | 安全问题、备份、发布、迁移、健康检查与系统异常的设计契约与只读边界 |
| [testing-and-quality.md](./testing-and-quality.md) | 业务不变量、测试案例矩阵、测试数据与设备验收；测试入口与 profile 见运维测试策略 |
| [edge-cases-and-failures.md](./edge-cases-and-failures.md) | 失败模式目录、边界用例、恢复策略与产品降级 |
| [自动化测试安全](../test-automation-safety.md) | 浏览器工厂、网络放行、单实例与真机性能验证边界 |

产品需求与系统级权衡见：

- [需求分析](../requirements-analysis.md)
- [B/S 架构与职责边界](../browser-server-architecture.md)
- [备选方案与取舍](../alternatives-and-tradeoffs.md)
- [系统架构](../system-architecture.md) · [架构决策](../decisions.md)

## 3. 设计前提

### 3.1 产品与环境

- 客户端是 **iOS 主屏 PWA + iPad/桌面浏览器**，不自研原生 App；服务端是自有 VPS 上的 **B/S 后端**。
- 公网环境为阿里云 VPS（2 vCPU / 1.7 GiB + 2 GiB swap / 40 GiB），域名 `https://abcde.example.invalid`，是**生产级测试环境、数据可重建**；开发环境（`ab.invalid` 与本地诊断机）与之严格隔离。
- 单家庭自托管为目标，数据模型与授权保留多家庭扩展；部署形态为容器化单机：应用栈 `api`、`worker`、`postgres`，需要渲染时叠加 `renderer` override，api/worker/renderer 各自独立镜像与服务；公网入口由服务器 ops 的宿主 Caddy 提供。
- 交付方式：GitHub Release 链启用时由 `release-light.yml`/`release-heavy.yml` 在语义化 tag 上构建并发布 Release；链未启用时由开发/构建机 `ops ci` 构建同口径本地包并受控暂存。公网环境只经 `ops deploy --release <release-id>` 校验、备份、迁移、单槽替换与健康门禁，失败自动回滚到上一 release。`ops ci` 不是测试入口。
- 测试统一入口是 `ops test`，profile 为 `fast`/`ci`/`preview`/`db`/`render`/`e2e`/`docs`/`release`（`preview` 仅 dev）；所有测试、扫描与质量门禁由它编排。
- 备份唯一权威存储在 OSS（数据库 + 媒体）：每日 1 次 + 部署前 1 次，保留 30 天，季度隔离恢复演练；RPO ≤24h、RTO ≤4h。
- 离线为**只读**；多人并发使用**乐观锁 + 冲突提示**；通知为**站内提醒**，不依赖 Web Push。
- AI 默认开启、服务端调用、Provider 可切换；成员可用性由后台管理员配置；AI 添加/补全/收纳建议/快速找物/模型生成由服务端能力提供。
- 模型只有一种原生内容格式：受限 Clay TSX Source 编译为 **Clay Scene IR v2**；形态表达限定为 15 类基础形状的组合与参数，不做布尔/扫掠/曲面等几何运算。开放家庭物品通过基础形状创作，21 个 canonical 模型作为风格与渲染回归基线。模型库是模型身份、revision、生产工作台、当前发布指针、目录读投影与系统模型发行链的唯一边界；系统与家庭由 `scope` 属性区分，共用同一流程；生成、评价、渲染与编译是外部端口。系统模型由管理员生产、审核与发布；家庭模型由成员生成与预览确认，确认即发布当前 revision 并绑定物品；普通成员浏览已发布内容并按精确 revision 绑定到物品。没有发布记录、目录副本或取消发布，硬删除受引用守卫约束。见[模型库](./model-library.md)。
- 库存支持**批次与有效期**；扫码录入接入 **ShowAPI 66-22 商品条码**：扫码弹窗一次逻辑查询、第三方正缓存永久、未收录负缓存 7 天，管理台只读 + 硬删除。

### 3.2 实现基线

| 关注点 | 当前基线 | 备选/边界 |
|--------|----------|-----------|
| API 运行时 | Node.js 24 + TypeScript + Fastify 5 | NestJS / Hono / Go / Python |
| 持久化 | PostgreSQL 17 | SQLite / MySQL / 文档库 |
| 任务队列 | **PostgreSQL jobs + 单 Worker** | Redis + BullMQ / 外部队列 |
| 会话 | 数据库会话表 + 不透明 Cookie | JWT / Redis 会话 |
| 文件存储 | 本地磁盘 + `MediaStore` 抽象（内容寻址） | S3 兼容对象存储 / MinIO |
| 检索 | PostgreSQL FTS + pg_trgm +（可选）pgvector | Meilisearch / Elasticsearch |
| 实时 | REST + SSE | WebSocket / 长轮询 |
| 模型 | 受限 Clay TSX Source → IR v2；`@guiwei/clay-render`；15 类基础形状；模型库单 Model 聚合 + 当前发布指针 + 跨环境发行物 | 仅追加基础形状或 IR/RuntimeProfile 版本演进 |
| 交付 | GitHub Release 或本地 `ops ci` 包 + `ops deploy` 单槽部署（自动回滚） | 在公网主机构建 |
| 部署 | Docker Compose 应用栈 + 服务器 ops 的宿主 Caddy 入口 | 裸机 systemd / K8s |
| 文档 | VitePress（知识型文档静态站） | 仅 Markdown |

> 变更技术基线的顺序：先更新知识正文与实现契约，再改实现；[架构决策](../decisions.md)仅作历史追溯。

## 4. 文档编写约定

- 遵循根目录 `AGENTS.md`（仓库规范，不在本站内）：知识型文档只写「是什么、为什么、如何工作、边界与扩展点」；禁止进度、轮次、日期、版本差异与完成状态语气。
- 术语与单位：尺寸 `cm`，容量 `件位`（展示口径），金额 `分`，时间 ISO-8601 UTC；同一概念在所有文档同名。
- 每篇文档结构固定：**目的与范围 → 术语 → 设计（含数据/接口/流程）→ 不变量与失败策略 → 备选与取舍 → 边界与扩展点 → 交叉引用**。
- 接口与数据结构以 `packages/shared` 的 schema 为唯一契约来源；文档中示例必须能映射到 schema。
- 引用其他文档用相对路径；不要复制大段内容，保持单一事实来源。
- 测试入口、发布命令、备份命令等运维事实只在 [operations/](../operations/README.md) 定义；后端文档引用而不另立一套。
