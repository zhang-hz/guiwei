# 模型与 AI：跨层职责与契约入口

本文回答模型与 AI 能力在实现层由哪些模块承担、哪些不变量跨层成立、实现级契约分布在哪些文档，以及模块之间允许与禁止的依赖；同时说明物品 AI 如何用请求内模型索引、`item.model.find` 只读工具与成功阶段 best-effort 绑定选择模型。它位于实现级详细设计层，是阅读模型实现的入口；语义权威在[模型系统](../backend/model-system.md)与[Clay 配方语言](../backend/clay-recipe-language.md)，可编码契约分别在[模型库实现级详细设计](./model-library.md)、[Clay 模型生成器实现级设计](./clay-model-generator-design.md)、[模型 Harness](./model-harness.md)、[AI 结果契约](./ai-results-contract.md)与[数据与接口](./data-and-api.md)。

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
| 物品 AI 运行时 | 视觉识别草稿、请求内模型索引、`item.model.find` 只读工具循环、模型建议与短码映射 | 不写物品、绑定或模型库；不发布；不把工具候选当权威 |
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
13. 物品 AI 的模型索引是请求内投影：每行只有短码与名称，不含分类、作用域、简介、尺寸、标签、revision 或封面；短码不落库、不跨请求复用。
14. 自动模型候选按规范化名称去重，系统模型优先；家庭同名模型可手动绑定，但不进入自动候选。模型简介只通过 `item.model.find` 结果参与匹配，不进入全量索引。
15. 模型自动绑定只发生在 AI 新建路径：至少一次 `item.model.find` 调用，AI 输出 `{code, confidence, reason}` 由服务端映射并校验可见性、当前发布 revision 与置信度；不满足则不绑定。手动新建不自动选模型。
16. 模型建议与自动绑定都不发布模型、不移动当前发布指针、不创建 revision；模型生成的家庭预览确认才是“批准 revision + 当前指针 + 物品绑定”的同事务路径。

## 3. 物品 AI：模型索引、工具与自动绑定

物品创建有两条入口：拍照或条码 AI 草稿（AI 新建，以视觉识别成功产生草稿为前提）与纯手工填写（手动新建）。模型选择只在 AI 新建路径自动发生：服务端先构建当前请求的可见模型快照与短码索引，AI 通过 `item.model.find` 读取候选简介/标签后给出短码与置信度，服务端把短码映射回当前发布 revision 作为表单预选；物品保存成功后由成功阶段 best-effort 绑定。手动新建不请求模型建议，也不预选模型；条码分支没有商品图时只做目录预填，不产生 AI 草稿，也不进入模型建议与自动绑定。

### 3.1 请求内全量索引

- 快照谓词与目录一致：scope 对当前会话可见、当前指针非空、revision RuntimeProfile 等于环境当前值、资产完整；草稿、审核材料与不可见家庭不进入快照。快照只服务当前 AI 新建请求，不落库、不跨请求复用、不产生公开端点。
- 索引每行只有 `M001 名称`。短码按快照内的稳定顺序分配，只在当前请求内有效，不是模型身份；输出的短码必须由服务端映射回模型 id 与当前 revision digest。
- 索引不含分类、作用域、简介、尺寸、标签、封面、测量或 revision。模型简介与标签只通过 `item.model.find` 的候选结果返回；这样既压缩提示预算，也让 AI 必须先查询再选择，而不是从索引猜字段。
- 同名模型按规范化名称去重（去首尾空白、折叠内部空白、全角/半角与大小写归一），系统模型优先。家庭同名模型不进入自动候选，但仍出现在表单与详情页的模型选择器中，可由用户手动绑定。
- 单次索引上限 800 个模型；497 个模型在提示预算内。超过上限时按分类或分段生成索引，并用工具分页读取，不静默截断。
- 公开目录投影可以包含分类、简介、封面、标签与测量，并使用 `catalog_version`/ETag 缓存；AI 索引不复用该投影、DTO 或缓存，避免把完整目录与目录缓存语义带进提示上下文。索引投影的字段与去重规则见[模型库实现级详细设计](./model-library.md) §5.6。

### 3.2 `item.model.find` 工具契约

`item.model.find` 是物品 AI 的模型检索工具，属于 `shared.read`，只读、无副作用；它进入共享工具注册表（`AI_TOOL_NAMES`、`AI_TOOL_REGISTRY`）与 `ai.add_item` Profile 的工具白名单。

| 项 | 契约 |
|---|---|
| 输入 | `{ queries: string[1..3], limit?: number }`；每个 query 是互补的短检索词（名称、别名、材质/形态等），`limit` 取值 1–10；一次提交多个互补查询，服务端合并、规范化去重后返回候选。 |
| 输出 | `{ candidates: [{ code, name, description, tags }] }`；`code` 是当前请求的短码，`description` 是模型简介，`tags` 是模型标签；不返回分类、作用域、尺寸、封面、revision、当前指针或资产。 |
| 工具说明 | 先为同一物品组织多个互补查询并一次提交，不要对同一物品逐条反复查询；候选不足时再换检索词，不重复相同 query。 |
| 预算 | 工具循环最多 3 轮、合计最多 4 次工具调用、整体 8 秒；至少调用 1 次工具才允许进入自动绑定。 |
| 失败 | 输入非法、超时、工具不可用等返回结构化工具错误，不伪造空候选；工具失败不产生自动绑定。 |

物品查询 harness 不执行 `model.candidates` 作为模型工具：该名称只存在于共享工具注册表与 Profile 名单，没有可执行 handler，也不作为 `ai.add_item` 的运行时工具声明；模型检索由 `item.model.find` 执行。`web.search` 是另一类只读检索工具，其结果不参与模型短码映射。

### 3.3 输出、服务端映射与建议接口

- AI 只输出 `{ code, confidence, reason }`；`code` 必须来自当前索引，不接受 `modelId`、模型名称、revision digest、分类或作用域。名称只用于人类可读解释，不参与绑定；作用域由服务端映射时附带，供表单预选显示系统/家庭徽标。
- 服务端把短码映射回模型 id、作用域与当前 revision，并校验：短码属于当前快照、模型对当前会话可见、模型有当前发布指针、映射到的 digest 仍是当前 revision、`confidence ≥ 0.6`。任一不满足即不产生建议、不自动绑定；不存在“取置信度最高的候选”或“回退第一个候选”。
- 自动绑定的前置是至少一次成功的 `item.model.find` 调用；零工具调用时即使 AI 输出了合法短码也不绑定。
- 模型建议由独立端点 `POST /ai/model-suggestion` 返回：输入是合并后的草稿名称、分类与标签，输出 `suggestion: { modelId, modelName, scope, revisionDigest, confidence, reason } | null` 与稳定 `reason`。`null` 表示无匹配或低于阈值，是合法空结果；请求失败按 AI 契约返回 Problem+JSON，不以 200 + `null` 伪装成功。
- AI 配额并入 `add_item` 的一次用户动作，不新增 AI 能力枚举或迁移。

### 3.4 预选、自动绑定与模型生成绑定的边界

| 路径 | 模型选择 | 绑定时机 | 失败语义 |
|---|---|---|---|
| AI 新建（拍照/条码 AI 草稿） | 以合并后的草稿名称/分类/标签请求模型建议，成功后作为表单预选；用户可更换或清除 | 物品创建成功后，成功阶段用预选的 `modelId`/`revisionDigest` 调用 `PATCH /items/:id/model`，只尝试一次 | 绑定失败不回滚物品，不删除照片/批次/库存/位置；显示原因与重试/手动选择入口 |
| 手动新建 | 不请求模型建议，表单预选为空 | 无自动绑定 | 无 |
| 模型生成的家庭预览确认 | 用户在模型库预览候选 revision | 预览确认事务内批准 revision、设置当前发布指针并绑定关联物品 | 事务失败整体回滚，保留原绑定 |

- 自动绑定不是发布：不创建 revision、不改变 `Model.current_revision`、不写审核状态，也不影响其他物品的绑定。
- 建议返回的 `revisionDigest` 是当时的当前发布 revision；若模型在建议与绑定之间发布了新 revision，绑定按当前 revision 校验失败，物品保持已保存且未绑定。
- 模型生成的预览确认是家庭模型唯一的“批准 + 当前指针 + 绑定”事务路径；AI 不能代替确认，也不能用自动绑定绕过预览确认。

### 3.5 模型简介与编辑提示

模型简介（`Model.description`，≤2000 字符，可空）参与服务端模型匹配，并随 `item.model.find` 候选返回给 AI；它不进入全量索引，也不属于 revision 内容。编辑模型公开元数据时，界面提示「简介会用于 AI 新建物品时自动匹配」；修改简介不产生 revision、不移动当前指针。

## 4. 契约入口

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
| 模型建议、自动绑定与物品创建的失败边界 | [AI 结果契约](./ai-results-contract.md) |
| `item.model.find` 工具、请求内索引、短码映射与自动绑定 | 本文 §3 · [模型库实现级详细设计](./model-library.md) §5.6 |
| 后端模块、UoW、Worker 与任务组合 | [后端实现级设计](./backend.md) |
| 通用 AI Run、Profile、工具与恢复机制 | [AI Harness](../backend/ai-harness.md) |

机器字段以 `packages/shared` 的共享 schema 为唯一契约源；文档不重复维护字段表。预算、形状参数范围、评价阈值等常量以代码为唯一权威，文档只定义语义与边界。

## 5. 边界

- 不引入独立几何引擎或第三方几何库；新增形态只能通过 15 类基础形状的组合与近似，或走完整形状准入，不以运算节点或外部网格绕过。
- 不做类别路由、对象专用组件、模板骨架、旧配方回退与占位模型；失败一律显式暴露。
- 不提供客户端执行 Source、手工编辑 Source/IR/几何、用户可见 revision 历史或回滚入口。
- 不做冻结评测集，也不以其结果自动放行；不以评分替代用户确认，评价不可用即检查未完成。
- 物品 AI 的模型索引不得扩成公开目录投影，也不得包含分类、作用域、简介、尺寸、标签、封面或测量；自动候选不得来自全表扫描、客户端提交或 `model.candidates`。
- 自动绑定不是发布或预览确认；不得借自动绑定移动当前发布指针、创建 revision 或改变家庭模型的确认语义。
- 模型相关 API、状态机、工具契约或质量门变化，必须同步本组文档、模型库详细设计、生成器设计与数据接口契约。

## 6. 相关文档

- 架构权威：[模型系统](../backend/model-system.md) · [Clay 配方语言](../backend/clay-recipe-language.md) · [模型格式](../backend/model-format.md)
- 生成与评价：[模型生成](../backend/model-generation.md) · [模型评价](../backend/model-evaluation.md) · [模型管理](../backend/model-management.md)
- 内容与媒体：[模型内容库](../backend/model-assets.md) · [媒体与模型](../backend/media-and-models.md)
- 执行内核：[模型 Harness](./model-harness.md) · [AI Harness](../backend/ai-harness.md)
- 实现级详细设计：[模型库](./model-library.md) · [Clay 模型生成器实现级设计](./clay-model-generator-design.md) · [AI 结果契约](./ai-results-contract.md) · [数据与接口](./data-and-api.md)
