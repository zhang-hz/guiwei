# 模型与 AI：跨层职责与契约入口

本文回答模型与 AI 能力在实现层由哪些模块承担、哪些不变量跨层成立、实现级契约分布在哪些文档，以及模块之间允许与禁止的依赖。它位于实现级详细设计层，是阅读模型实现的入口；语义权威在[模型系统](../backend/model-system.md)与[Clay 配方语言](../backend/clay-recipe-language.md)，可编码契约分别在[模型库实现级详细设计](./model-library.md)、[Clay 模型生成器实现级设计](./clay-model-generator-design.md)、[模型 Harness](./model-harness.md)与[数据与接口](./data-and-api.md)。

## 1. 分层与职责

| 模块 | 实现职责 | 不承担 |
|---|---|---|
| `packages/clay-kit` | 受限 TSX 组件与纯函数、`RecipeProps`、IR 类型、JSX runtime、参数规范化 | 不生成几何、不读写文件、不判断类别 |
| `packages/clay-compiler` | 语法白名单、沙箱求值、IR v2 规范化与哈希、测量、预算/尺寸门禁与结构化诊断 | 不做视觉评价、不解析 cue/类别、不选择模板、不内嵌运行时回退 |
| `packages/clay-render` | IR 到 Three.js 场景构建、几何构造、材质、相机、灯光、预设、实例变换与五视图运行时；客户端交互画布与全局 Worker 共用 | 不执行 Source、不修改拓扑、不补部件；客户端不得复制第二套实现 |
| `packages/clay-library` | canonical 配方、黄金五视图、统计与版本清单 | 不承载模型身份、发布状态、目录或发行语义；不向 AI 暴露模板、不作为生成骨架 |
| `packages/harness` | Run 状态机、Profile/Skill、模型会话、工具执行、预算、取消、检查点与恢复 | 不理解几何、不判断质量、不写绑定、不发布 |
| 模型库模块 | 模型身份与作用域、不可变 revision、生产工作台（target/batch/run）、审核与预览确认、当前发布指针、目录投影、发行链、RuntimeProfile cutover、权限谓词与删除引用守卫 | 不生成、不编译、不渲染、不评价；不拥有物品绑定与实例参数 |
| 渲染服务 / 客户端 Worker | 受控浏览器中的五视图渲染与媒体写入；客户端 Worker 优先、按部署开关灰度，服务端 renderer 兜底 | 不接受外部网格、不按端降低画质、不接收 Source |
| AI Gateway | Provider 路由、结构化输出、用量与失败归因 | 不执行工具、不承载业务规则 |
| `apps/web` 模型功能 | 阶段展示、五视图预览、补充要求、检查重试、预览确认；R3F 只做挂载/交互适配 | 不执行 Source、不编辑 IR、不自算几何/相机/预设或状态 |

依赖方向固定：`clay-kit` 与共享 IR schema 位于最底层，`clay-compiler` 与 `clay-render` 只向上依赖 Kit；`clay-library` 使用 Kit 与编译器构建资产；模型库通过内容生产链端口（生成、编译、渲染、评价与 Harness）工作，并通过绑定端口与资产存储端口接入其他领域；Harness 只依赖端口，不依赖任何领域模块，也不写模型库表；所有模型调用经 AI Gateway。

## 2. 跨层不变量

1. 模型只有一种原生格式：受限 Clay TSX Source 编译为 Clay Scene IR v2；不保存 GLB、LOD、外部网格、贴图或第二种运行格式。
2. Source 是唯一可修订的创作内容，IR 是唯一运行内容；运行端、后台渲染、测量与评价消费同一份 IR，不执行 Source。客户端渲染只接收 IR，不下发 Source；派生五视图在客户端优先灰度打开且客户端可用时由全局 Worker 生成，否则由服务端 renderer 生成。
3. AI 只产出 Source；AI 不能直接写 IR、几何、渲染缓存、业务表、物品绑定或目录。工具由 Harness 校验并执行。
4. 15 类基础形状是全部几何原语；没有独立几何内核，不做布尔、扫掠、放样、壳体、自由曲面或 CSG 运算。编译器只按 Source 节点参数求真，不按名称/类别/cue 路由骨架。
5. 生成固定六阶段 `authoring → validating → compiling → rendering → reviewing → drafting`，只开放 5 个工具；阶段不可跳过，工具串行执行。
6. 预算为最多 4 轮自动修正、≤1000 次模型调用、≤1800 秒执行墙钟；超限终止并清理工作数据，不续跑。
7. 质量由技术门禁、AI 视觉自检与用户预览确认三层门依次判定；任何一层不通过都不能完成预览确认，评价结论不自动放行。
8. 评价不可用标记检查未完成，保留工作内容并允许同一 Run 重试检查；不得以技术门禁通过或发布当前指针绕过视觉自检。
9. revision 只增不改；内容链起草产物只是候选内容，由模型库校验后登记为 revision，登记不等于绑定或发布；预览确认前物品绑定不变。
10. 家庭模型由成员预览确认：同一事务内批准 revision、设置 `Model.current_revision` 并绑定被生成物品；系统模型由管理员审核并发布。发布是移动当前指针，不改变既有绑定；没有目录条目或发布记录；AI 不确认、不绑定、不发布。
11. 颜色、展示尺寸与朝向是实例参数，不写回 IR；真实尺寸、原型尺寸与展示尺寸分别保存，互不覆盖。
12. Run 终止时清理工作内容，只保留终止状态与脱敏错误摘要；既有绑定、当前发布指针与评价证据不受影响。

## 3. 契约入口

| 主题 | 权威文档 |
|---|---|
| 语言白名单、15 类基础形状语义、新增形状准入 | [Clay 配方语言](../backend/clay-recipe-language.md) |
| Source/IR v2 字段、坐标、量化、哈希与版本向量 | [模型格式](../backend/model-format.md) |
| 编译器阶段、技术门禁、尺寸容差、五视图渲染、评价维度与阻断 | [Clay 模型生成器实现级设计](./clay-model-generator-design.md) |
| Run 状态、六阶段检查点、5 个工具、预算、取消/恢复/清理、revision 写入与确认绑定、任务队列 | [模型 Harness](./model-harness.md) |
| 生成流程、修正循环与失败语义 | [模型生成](../backend/model-generation.md) |
| 视觉自检规则、质量门与 50 件盲评口径 | [模型评价](../backend/model-evaluation.md) |
| 模型聚合、目录、发行链、RuntimeProfile 切换与家庭预览确认事务 | [模型库实现级详细设计](./model-library.md) |
| 五视图、相机、实例变换与图片身份 | [模型渲染](../backend/model-rendering.md) |
| 客户端优先渲染、全局 Worker 与任务回退 | [客户端优先渲染](./client-rendering.md) |
| canonical 内容库与回归基线 | [模型内容库](../backend/model-assets.md) |
| 表结构、枚举、端点、错误码与确认事务 | [数据与接口](./data-and-api.md) |
| 后端模块、UoW、Worker 与任务组合 | [后端实现级设计](./backend.md) |
| 通用 AI Run、Profile、工具与恢复机制 | [AI Harness](../backend/ai-harness.md) |
| AI 结果、错误与禁止静默降级 | [AI 结果契约](./ai-results-contract.md) |

机器字段以 `packages/shared` 的共享 schema 为唯一契约源；文档不重复维护字段表。预算、形状参数范围、评价阈值等常量以代码为唯一权威，文档只定义语义与边界。

## 4. 边界

- 不引入独立几何引擎或第三方几何库；新增形态只能通过 15 类基础形状的组合与近似，或走完整形状准入，不以运算节点或外部网格绕过。
- 不做类别路由、对象专用组件、模板骨架、旧配方回退与占位模型；失败一律显式暴露。
- 不提供客户端执行 Source、手工编辑 Source/IR/几何、用户可见 revision 历史或回滚入口。
- 不做冻结评测集，也不以其结果自动放行；不以评分替代用户确认，评价不可用即检查未完成。
- 模型相关 API、状态机、工具契约或质量门变化，必须同步本组文档、模型库详细设计、生成器设计与数据接口契约。

## 5. 相关文档

- 架构权威：[模型系统](../backend/model-system.md) · [Clay 配方语言](../backend/clay-recipe-language.md) · [模型格式](../backend/model-format.md)
- 生成与评价：[模型生成](../backend/model-generation.md) · [模型评价](../backend/model-evaluation.md) · [模型管理](../backend/model-management.md)
- 内容与媒体：[模型内容库](../backend/model-assets.md) · [媒体与模型](../backend/media-and-models.md)
- 执行内核：[模型 Harness](./model-harness.md) · [AI Harness](../backend/ai-harness.md)
- 实现级详细设计：[模型库](./model-library.md) · [Clay 模型生成器实现级设计](./clay-model-generator-design.md) · [数据与接口](./data-and-api.md)
