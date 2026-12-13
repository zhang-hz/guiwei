# 归位 GUIWEI — 设计文档

本目录是归位的设计知识库，回答「产品是什么、视觉与交互如何成立、页面与流程如何组合」；它位于需求与实现之间，向上承接需求与架构决策，向下为前端实现、接口契约与质量检查提供可独立阅读的规格。只描述当前有效的设计，不记录迭代过程、执行状态与变更历史。

## 1. 文档清单与权威边界

| 文档 | 回答的问题 | 主要读者 |
|------|------------|----------|
| [01-concept.md](./01-concept.md) | 产品概念、品牌命名、目标用户与角色、设计原则、信息架构、关键流程与文案语气 | 产品、设计、全员 |
| [02-visual-directions.md](./02-visual-directions.md) | 三个视觉方向（暖瓷/冷光/暮色）、主方向与取舍、玻璃三档、关键视觉约定 | 设计、前端 |
| [03-design-system.md](./03-design-system.md) | 设计 token、玻璃材质、组件规格、数据展示、3D 视觉与管理台视觉规格 | 前端、设计 |
| [04-interaction-spec.md](./04-interaction-spec.md) | 导航与完整路由、逐页 happy-path 交互、页面状态骨架、手势与输入、无障碍 | 前端、设计 |
| [05-system-flows.md](./05-system-flows.md) | 认证/邀请/会话、家庭与权限、待归位、回收站、提醒、房间、冲突、离线、上传、模型库生产/目录/审核/发布/发行、批次、历史、导出、空家庭、错误与降级 | 前端、后端、产品 |
| [06-admin-console.md](./06-admin-console.md) | PC 管理台设计契约：16 视图、壳层、表格与 Inspector、键盘体系、批量、各视图交互（含模型库工作台、第三方目录删除、导入导出与运行时）、运维中心与质量锚点 | 前端、设计、质量检查 |
| [ui-vocabulary.md](./ui-vocabulary.md) | 普通页面与管理台的文案与术语规则：按钮动词、错误三段式、空态/确认/禁用/成功、词表维护与七态文案来源 | 前端、设计、产品 |
| [patterns/](./patterns/README.md) | 跨页面交互模式登记：通知与反馈、后台任务、可关闭表面、统计与摘要、设置行与父子依赖、展示/设置/操作三区分离；每个 Pattern 的结构/状态/验收与组件映射 | 前端、设计、产品 |
| [pages/](./pages/README.md) | 逐页面设计规格（Page Design Spec）：路由与入口、页面任务、IA、Pattern 引用、状态矩阵、内容清单、交互、响应式与验收 | 前端、设计、产品 |
| [typography-and-controls.md](./typography-and-controls.md) | 字体角色矩阵、控件类型与尺寸、表单栅格、Dialog 版面与排版门禁 | 前端、设计 |
| [component-registry.md](./component-registry.md) | 共享组件唯一清单：能力族、准入状态、审批/评审引用、领域组合与待合并清单（由 `scripts/ui-framework-check.mjs --write-registry` 生成，门禁校验指纹） | 前端、设计、质量检查 |
| [component-admission.md](./component-admission.md) | 组件准入规范：默认拒绝、canonical 封闭与 variant 优先、单消费视觉禁令、领域组合条件、Registry 审批字段、评审机器格式与违规处理 | 前端、设计、质量检查 |
| [typography-logic-review.md](./typography-logic-review.md) | 字体逻辑的推导方式、上下文缩放、四层递归校验与控件语义 | 设计、前端 |

- **可运行实现**：`apps/web`（React + Three.js 的 PWA 客户端与 PC 管理台）；实现用于验证设计，不作为规格本身。
- **设计截图**：`docs/design/shots/final/`（按内容命名的视觉参考图，只作为视觉证据，不代替文字规格）。
- **架构与契约**：[平台架构](../architecture/platform-architecture.md) · [实现级详细设计](../architecture/implementation/index.md) · [数据与接口](../architecture/implementation/data-and-api.md) · [UI 契约矩阵](../architecture/implementation/ui-contract-matrix.md) · [公网环境运维](../architecture/operations/README.md)。

## 2. 阅读顺序

- **新人通读**：01 → 02 → 03 → 04 → 05；管理台相关开发与质量检查再读 06；写界面文案前读 ui-vocabulary。
- **做页面与交互**：04（页面结构与路由）+ 05（失败路径与文案）+ pages（该页面的 IA/状态/验收）+ patterns（通知/反馈/任务/统计/设置行等横向模式）+ 03（组件与数据展示）+ ui-vocabulary（术语与写作规则）；管理台页面以 06 为权威。
- **做前端工程与接口**：04 + 05 + [实现级契约](../architecture/implementation/index.md)；逐页面读写映射看 [UI 契约矩阵](../architecture/implementation/ui-contract-matrix.md)；UI 分层、token/组件契约与治理看 [UI 架构](../architecture/implementation/ui-architecture.md) 与 [设计系统实现契约](../architecture/implementation/design-system.md)。
- **做排版与控件**：typography-and-controls（规则与数值）+ typography-logic-review（推导与校验方法）。
- **做后端**：05（用户可见状态与失败文案）+ [后端开发需求](../architecture/backend/requirements.md)；权威数据模型与接口见实现级契约。

## 3. 分层与单一事实源

| 层 | 位置 | 职责 |
|----|------|------|
| 需求与决策 | `docs/architecture/requirements-analysis.md`、`docs/architecture/decisions.md` | FR/BR/NFR/C、优先级与架构决策 |
| 设计（本目录） | `docs/design/` | 概念、视觉、组件、交互、流程与文案 |
| 实现级契约 | `docs/architecture/implementation/` | 前端工程、接口、数据表、状态机、契约矩阵 |
| 进度与验证证据 | `docs/progress/` | 迭代记录、截图历史、性能与审计数据；不进入设计引用 |

单一事实源：

- 页面路由、壳层与端入口以 [04-interaction-spec.md](./04-interaction-spec.md) §1 为唯一权威。
- 设计 token、组件外观与数据展示以 [03-design-system.md](./03-design-system.md) 为权威；字体角色、控件尺寸与排版规则以 [typography-and-controls.md](./typography-and-controls.md) 为权威；共享组件的存在性、归属与禁止重复以 [component-registry.md](./component-registry.md) 为唯一权威；新增组件的准入流程与批准规则以 [component-admission.md](./component-admission.md) 为唯一权威。
- 页面态词汇、失败路径与用户可见文案以 [05-system-flows.md](./05-system-flows.md) §2、§17 为唯一权威；普通页面文案与术语的写作规则以 [ui-vocabulary.md](./ui-vocabulary.md) 为准，词表在代码中的唯一来源是 `apps/web/src/copy/lexicon.ts`。
- 具体页面的信息架构、页面级状态与验收以 [pages/](./pages/README.md) 为权威；跨页面交互模式（通知/反馈/任务/统计/设置行/可关闭表面）以 [patterns/](./patterns/README.md) 为权威；页面 Spec 必须引用 Pattern ID，两者冲突时先修订 Pattern 再改页面。
- PC 管理台的视图清单、壳层、键盘与运维中心边界以 [06-admin-console.md](./06-admin-console.md) 为唯一权威。
- 当前产品边界（不渲染入口的 P1/P2 能力）统一由 [05-system-flows.md](./05-system-flows.md) §1.1 维护，其他文档引用而不重复列举。

## 4. 设计与实现的边界

- 视觉方向（暖瓷 / clay / 玻璃 / 3D 沙盘）已确定；实现与截图只用于验证 3D 渲染、布局与手势，不产生新的视觉方向。
- 管理台是同一 SPA 内的独立入口路由（`/admin`），只编排 Core、DataSource 与共享领域组件，不复制业务规则；16 视图与实现契约一致。
- 模型内容只有一种运行格式：受限 Clay TSX Source 编译为 Clay Scene IR v2，再由共享渲染器生成五视图与场景几何；设计不承诺独立几何引擎、高保真 CAD 或外部网格导入。
- 当前产品不提供发布、回滚、恢复、演练或任意命令的 Web 入口；这些操作只经宿主 `ops` CLI。管理台运维中心只做只读状态与固定低风险队列。
- 问题中心只保留设计契约：运行面不新增独立存储、API 或页面，管理台不渲染问题页。

## 5. 写作与维护规则

- 遵循 `AGENTS.md` §1.1：只写是什么、为什么、如何工作、边界与扩展点；不写开发进度、迭代编号、日期与版本差异。
- 同一事实只在一处定义，其余用相对链接引用；需求追溯使用 FR/BR/NFR/ADR 编号。
- 术语统一：尺寸 cm、时间 ISO-8601 UTC（展示按家庭时区）、容量「件位」、任务 `job`、模型内容 revision；同一概念在各文档使用同一名称。
- 设计变更影响接口或数据时，同步更新 `docs/architecture/implementation/` 对应契约文档；影响视觉方向或交互模型的变更属于结构性修改，须先更新权威章节再同步引用。
- 测试与门禁只经 `ops test` 的 profile 表达；`ops ci` 仅作构建兜底，不作为测试或质量结论入口。
