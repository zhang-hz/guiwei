# AI Harness：运行内核与模型创作集成

本文回答归位 GUIWEI 的 AI Harness 是什么、由哪些组件构成、Run 与工具如何被约束、模型创作如何接入，以及 Harness 不承担哪些职责。它位于后端 AI 执行层；模型语义见[模型库](./model-library.md)、[模型系统](./model-system.md)与[模型生成](./model-generation.md)，AI 平台治理见[AI 系统架构](./ai-usage.md)，接入编排见[AI 接入架构](./ai-integration.md)。

## 1. 边界与不变式

Harness 是 API 与 Worker 共用的 AI 执行内核，承载 Profile/Skill、Run 生命周期、模型会话、工具调用、上下文装配、预算、取消、检查点与人工闸门。它不是通用 Agent 平台，也不是对某家模型接口的封装。

1. **一个内核、两个宿主**：API 承载运行时同步 AI，Worker 承载生产与持久任务，共享同一 `packages/harness`。
2. **AI 只提议、Harness 执行**：工具由 Harness 校验与执行；AI 不能直接写业务数据、不能确认、不能发布，也不能修改模型库或目录读投影。物品模型绑定由物品域在创建成功后执行，AI 只输出候选短码与置信度。
3. **工具串行、静态权限**：工具按 Profile 白名单串行执行，执行策略只有超时与循环上限，没有并行调用、动态 guard 或工具级人工审批；运行时工具循环按 Profile 限制轮次与调用次数。
4. **持久化只做必要部分**：生产任务保存 Run、步骤、检查点与会话；运行时 AI 只写摘要行；不做事件溯源、租约锁或 outbox。
5. **失败不假装成功**：超时、非法输出、工具失败都返回明确状态；禁止降级为成功形状。
6. **作用域隔离**：家庭数据由 Harness 注入，工具不接触其他家庭；系统记忆不含家庭数据。
7. **版本随 Run 固定**：Profile、工具与模型会话版本在 Run 启动时确定，运行中不升级、不改变白名单。

## 2. 组件与依赖

| 组件 | 职责 | 不承担 |
|---|---|---|
| RunEngine | 通用状态机：执行 Profile、校验阶段、预算/超时/取消、暂停与恢复 | 不直接调用模型或工具实现 |
| ProfileRegistry | 定义 Profile 与 Skill：基础工具、延迟工具、预算、人工闸门 | 不执行工具 |
| ContextManager | 装配家庭快照、目标、上下文档与跨阶段产物引用 | 不跨家庭共享上下文 |
| ModelSession | 每次运行独立的模型会话：上下文、工具结果引用、摘要 | 不是家庭长期记忆 |
| ToolRegistry | 工具契约：输入/输出 schema、canonical value、模型可见 content、UI meta、命名空间 | 不实现领域逻辑 |
| ToolExecutor | 串行执行、超时、静态白名单、结果归一化与大结果转存 | 不做动态策略或审批 |
| SystemMemory | 系统公共经验（风格规则、已批准模型摘要、失败模式） | 不保存家庭数据 |
| Trace | 轻量步骤记录，用于排查与有限回放 | 不做事件溯源或评测平台 |
| Gateway | Provider 路由、结构化输出、工具调用能力校验 | 不承载业务工具 |

依赖方向：`apps/*` 依赖 Harness 与领域模块；Harness 只依赖端口（模型、存储、工具注册、时钟/ID），不依赖任何领域模块；领域模块实现工具并注册，不实现 Harness 流程；所有模型调用经 AI Gateway，不直连 Provider。

## 3. 宿主、Profile 与 Skill

| 宿主 | 职责 | 不负责 |
|---|---|---|
| `apps/api` | 运行时同步 AI、创建生产任务、SSE 与结果查询、管理端 | 不跑长任务、不写生产步骤明细 |
| `apps/worker` | 单进程轮询任务、执行生产 Run、启动恢复 | 不处理 HTTP |
| 部署级 CLI | 系统记忆维护、数据库与资产备份恢复 | 不承载运行时 AI，不承载模型库治理 |

Profile 按产品能力划分：添加物品、补全信息、收纳建议、快速找物、模型创作、模型审查、系统记忆等。运行时入口自动激活对应 Profile，不暴露 Skill 目录；生产基础 Profile 自动激活，高级能力通过 Skill 目录按需加载。基础工具随 Profile 常驻，长尾工具延迟加载；管理端只控制 Profile 内工具的启停，不能编辑 Prompt、Skill 或工具实现。

### 3.1 运行时与生产的差异

| 平面 | 能力 | 工具边界 | 人工边界 |
|---|---|---|---|
| 运行时（API 同步） | 添加物品草稿、补全信息、收纳建议、快速找物 | 只读共享快照与运行时工具（`web.search`、`item.model.find` 等）；模型建议最多 3 轮、合计 4 次调用、8 秒；不接触生产工具与模型创作工具 | 结果需用户确认后才写业务数据；视觉识别产生 AI 草稿的 AI 新建物品在创建成功后由物品域 best-effort 绑定已发布模型，失败不回滚；手动新建不自动选择模型 |
| 生产（Worker 持久） | 模型创作与审查、系统记忆维护 | 生产命名空间工具；模型创作只开放 5 个工具 | 家庭模型由成员预览确认（确认即发布当前指针并绑定物品）；系统模型由管理员审核并发布；Harness 不改变当前发布指针 |

两个平面共享同一套 Profile/Tool 契约、同一 Gateway 与同一错误码登记，但资源、状态持久化与人工闸门不同：运行时 AI 请求内完成、只写摘要；生产 AI 可长时间执行、保存检查点、等待人工并恢复。运行时 AI 的检索类能力与生产模型创作的工具集互不开放，避免低延迟路径承担长任务，也避免生产任务获得绕过确认的写权限。运行时 AI 的模型建议只引用已发布模型的当前 revision；生产模型创作的确认、发布与绑定由模型域事务完成，两者不共享写路径。`model.candidates` 不作为运行时工具声明；运行时模型查询只经 `item.model.find`。

## 4. Run、任务与会话

| 对象 | 用途 | 规则 |
|---|---|---|
| Run | 一次 AI 执行的业务单元 | 状态、输入摘要、错误摘要、检查点；生产 Run 可等待人工 |
| Job | 后台任务队列项 | Worker 单并发轮询；启动时把遗留运行中任务重置为排队 |
| Run 步骤 | 轻量记录模型/工具/人工步骤 | 用于排查与有限回放，仅生产 Run 持久化 |
| 模型会话 | 每次 Run 独立的上下文与工具结果引用 | 跨 Run 不共享原始上下文，只交接摘要与产物 |
| 工具产物 | canonical value 的全量结果 | 大结果转存，按保留期清理 |
| 系统记忆 | 系统公共经验 | 结构化摘要，可版本化、可删除、可审计 |

- 等待用户补充、等待重试或等待预览确认时释放 Worker：当前任务结束，用户动作后以新任务恢复同一 Run。
- 生产任务依靠持久状态、当前产物与检查点恢复；Worker 重启后重新认领任务并校验检查点，复用已通过检查的步骤，不从日志猜测内容，也不因重启重跑全部模型调用。
- 运行时 AI 在请求内执行，结束只写摘要，不产生生产步骤明细与检查点。

## 5. 模型创作如何接入 Harness

模型创作是生产 Profile 的一种，Harness 为它提供阶段机器、工具执行、预算、检查点与恢复，不参与几何或质量语义判断。

固定六阶段：`authoring → validating → compiling → rendering → reviewing → drafting`。阶段由 RunEngine 推进，每阶段有进入条件、工具白名单和产物；不能跳过渲染或视觉自检直接进入 drafting。

只开放 5 个工具：

| 工具 | Harness 职责 |
|---|---|
| `clay.docs.read` | 读取版本化语言/组件/风格文档 |
| `clay.source.read` | 读取当前工作 Source 与 `sourceHash` |
| `clay.compile` | 调用编译器完成校验、编译与测量，返回结构化问题 |
| `clay.render` | 调用共享渲染端口生成五视图，返回图片身份与元信息；不向作者返回像素 |
| `clay.source.submit` | 校验 hash 与大小后完整写入工作 Source |

工具执行细节：

- `clay.source.submit` 是唯一写工作 Source 的工具，必须携带期望 `sourceHash`；hash 不匹配即失败并要求重新读取；
- Harness 不向 AI 暴露 IR 读写、渲染缓存、数据库、文件系统、发布或绑定工具；
- 工具调用与模型调用都计入 Run 预算；工具失败返回结构化错误，按 Profile 有界重试，仍失败交给 AI 修正；
- 预算上限为最多 4 轮自动修正、≤1000 次模型调用、≤1800 秒执行墙钟；超限即终止，不提供续跑。

### 5.1 作者模型路由、思考强度与输出预算

- 作者 Profile `clay-author@6` 使用 Prompt 版本 `clay-author/18`，以顶层 brief 描述观看条件、识别优先的目标、风格锚、整体概念与工作顺序；组件参数、工具规则、形状选择线索与数值阈值由 `clay.docs.read` 提供。评价 Prompt 版本为 `clay-evaluate/9`，规则版本为 `clay-rubric/6`，输出 schema 版本为 `clay-evaluation-output/4`。评价输出包含九个维度的 `context`/`correct`/`wrong`、`notes` 与 `suggestions`；`score`/`decision` 由服务端按维度权重与严重度生成，模型不输出分数或决定。
- 作者 Profile 全流程显式开启思考并使用 `max`：首次规划/理解与收到工具结果后的写源码/修正一致，不做阶段降档。`phase=plan|tool` 只用于审计与错误证据，不改变 effort。部署可用 `AI_AUTHOR_PLAN_REASONING_EFFORT`/`AI_AUTHOR_TOOL_REASONING_EFFORT` 显式覆盖，两者默认都是 `max`；兼容键 `AI_AUTHOR_REASONING_EFFORT` 只在阶段专用键未配置时同时作用于两个阶段。评价模型启用 high 思考（e=high/th=1），且 maxAttempts=1 不自动重试。
- `model.author` 的模型由 `AI_MODEL_AUTHOR` 独立路由；未配置该键时复用 `AI_MODEL_CHAT`。独立作者模型只使用主端点，不自动回退到文本模型或其它 Provider：静默换模型会改变质量与调用版本，跨供应商还会把作者模型名发到不支持的端点；失败显式返回。
- 思考与正文共享 `max_tokens` 输出预算：作者默认 384000 token（与 DeepSeek Harness 默认输出上限对齐；部署可用 `AI_AUTHOR_MAX_OUTPUT_TOKENS` 覆盖，上限 384000），单次调用超时 600 秒。600 秒仍小于 Run 的 1800 秒执行墙钟；多轮调用共享墙钟，不能靠放大单次超时绕过。max 思考先从同一配额扣除，不能按源码大小单独估算正文预算。
- `finishReason=length` 表示输出预算被思考与正文耗尽：作者端口以 `AUTHOR_OUTPUT_TRUNCATED` 终止，消息带 `output/max/attempts` 证据，不自动重试；Run 进入 `failed`、Job 进入 `dead`，保留脱敏错误摘要并清理工作数据。
- 思考参数属于 Provider 能力：只有声明支持思考协议的 Provider（内置能力表为 DeepSeek）才发送 `reasoning_effort` 与 `thinking`；MiMo 与未知 Provider 不接收 DeepSeek 专属字段。回退到不具备该能力的 Provider 时按普通协议继续，不伪造思考结果。
- 带 `tools` 的思考调用必须在后续所有请求中原样回传上一轮 assistant 的 `reasoning_content`，否则 Provider 返回 400。Harness 从响应中捕获思维链并写回会话消息，适配器只在支持思考协议的 Provider 上回传；作者 Run 的检查点只保存会话摘要，不落思维链正文，日志与用量也不含思维链。
- 思考模式不支持 `temperature`：发送思考参数时请求体省略温度，调用版本仍记录配置意图（`e=max,th=1`）。审计看到的是请求配置，不能据此推断 Provider 是否实际生效。
- 思考强度与开关进入调用版本（`e=<low|high|max>`、`th=<1|0>`），并随 `ai_usage.call_version` 归因；切换强度会产生新的调用版本，不与旧评测或缓存混用。

终止与清理：Run 因预算耗尽、不可恢复失败、用户取消或被新请求覆盖而终止时，删除工作 Source、IR、渲染图、参考媒体与工具产物，只保留终止状态与脱敏错误摘要；已绑定的 revision、当前发布指针与质量证据不受影响。通过质量门后由 `drafting` 写入候选 revision，预览确认、发布与绑定由模型库与物品域完成，Harness 不参与写入。

## 6. 工具契约与结果

每个工具必须同时定义：

| 契约 | 内容 |
|---|---|
| 输入 schema | 共享 JSON Schema，Registry 在执行前校验 |
| 输出 schema | canonical value 的结构校验 |
| 模型可见 content | 给模型的摘要，可裁剪但不得伪造 |
| UI meta | 回放与展示所需的最小元信息 |
| 超时 | `timeoutMs`，唯一的执行策略参数 |

工具结果分三层：canonical value 给 API/Worker 消费；content 给模型；meta 给 UI。工具不能自由返回字符串让上层猜测语义。历史工具结果按 retention 规则保留头尾并标注省略计数，全量结果存工具产物；需要细节时通过会话级读取工具按 locator 分页读取。裁剪只影响模型上下文，不改变 canonical value。

`item.model.find` 是运行时物品查询的模型工具：登记于共享 `AI_TOOL_NAMES`/`AI_TOOL_REGISTRY`，命名空间 `shared.read`、只读，只在 `ai.add_item` Profile 声明；输入 `{queries: string[1..3], limit?: 1..10}`，输出 `{candidates:[{code,name,description,tags}]}`。候选来自全量短码+名称索引（`M001 名称`），不含分类、作用域、尺寸；同名按规范化名称去重，系统模型优先；家庭同名模型不进入自动候选，仍可在表单或详情中选择手动绑定。工具说明要求优先一次完成查询，不对同一物品逐条反复查询。工具由 Harness 串行执行；草稿识别调用的 `web.search` 为单轮只读参考，模型建议调用最多 3 轮、合计 4 次工具调用、8 秒，至少 1 次工具调用才产生建议并允许自动绑定。`model.candidates` 不作为运行时工具声明或执行。

命名空间静态划分：共享只读工具对运行时与生产可用；运行时专属工具只对运行时 Profile 可用；生产工具只对生产 Profile 可用；发布、删除、业务写入、任意代码与任意文件永不出现在工具集中。权限在注册与 Run 启动时确定，不做运行时动态授权。

工具错误与结果语义统一：输入 schema 不合法、权限不允许、超时、执行失败与输出 schema 不合法使用不同错误类别，均带工具名与可重试标记；模型可见 content 只描述事实与可执行建议，不包含堆栈、内部路径或密钥；canonical value 保留完整结构供服务端与 UI 消费。失败结果不得伪装成空结果，也不得触发自动换 Provider 或换能力。Run 的失败摘要最多保留一条最终原因，中间步骤明细按保留策略清理。

## 7. 人工闸门与失败语义

| 情形 | Harness 行为 |
|---|---|
| 等待用户预览确认 | 释放 Worker；确认由模型域事务完成，Harness 不代为确认 |
| 工具失败或超时 | 结构化错误；按 Profile 有界重试；区分可修正内容问题与基础设施故障 |
| 模型超时/5xx | 有界重试并记录实际用量；响应丢失标记为不确定调用，不承诺跨供应商恰好一次计费 |
| 输出非法 | 交给 AI 在预算内修正；无法通过则终止并清理，不降级为模板或占位结果 |
| 视觉自检不可用 | 质量门不能通过；不得以技术门禁或人工绕过视觉自检 |
| 用户取消/新请求覆盖 | 终止当前 Run 并清理工作数据；原绑定不变 |
| 找不到可用 Provider | 显式失败并报告配置缺失，不自动切换 Provider 或缓存结果 |

失败分类码与可重试性由共享错误码登记表定义；API 与 UI 只消费明确的状态与错误码，不根据文案猜测失败原因。

## 8. 安全与可观测

- 家庭作用域由 Harness 注入；工具不接触其他家庭数据；系统记忆不含家庭数据。
- 工具调用记录工具名、参数摘要、状态、耗时与实际用量；不记录敏感全文与图片字节。
- 每次模型调用记录能力、Provider、模型、调用版本、状态、token、图片数量、时延与 requestId；失败必须可回溯。
- 预算与成本记入 Run/Job，按 Profile 与 Provider 归因。
- 管理端只做工具启停与过程数据清理；模型库不保留发布、审核或确认记录，质量证据随 revision 保留，不因清理丢失。

### 8.1 调用版本与审计口径

- 调用版本格式为 `cv1:<provider>/<model>#p=<promptVersion>#s=<outputSchemaVersion>#g=<生成参数>`；身份段以 `/` 分隔，版本段以 `#` 分隔并以 `#` 终止。
- `provider`/`model` 不得含空白、`#`、`/`；`promptVersion`/`outputSchemaVersion` 保留版本注册表原始值（允许 `/`，如 `clay-author/5`、`clay-evaluate/9`），不得含空白与 `#`，序列化不做 sanitize。
- 审计消费方按首个 `#` 取身份段、再按首个 `/` 拆 provider/model、其余按 `#` 分段；不得对整串按 `/` 全量切分。不含 `e`/`th` 的生成参数段仍然合法，缺失即表示未配置思考参数。
- `ai_usage.call_version` 是每次 Provider 尝试的完整调用版本，成本、缓存与评测归因以它为准；`runs.call_version` 是 Run 提交时冻结的 Profile/Prompt 绑定摘要，不替代前者。

观测数据与业务证据分离：Run 摘要、成本归因与失败原因用于运营排查，按保留期清理；模型 revision 的质量证据与绑定引用属于业务证据，不随 Run 清理；模型库不保留确认、审核或发布记录。日志与追踪只记录标识、状态与计量，不记录 Source 全文、图片字节或用户输入原文；排查需要细节时走受审计的管理读取路径，而不是把敏感内容复制进日志。

## 9. 边界与扩展

- 不构建通用 Agent 平台、事件溯源、独立 Harness 服务、消息队列中间件或多租户调度。
- 不做并行工具调用、动态策略审批、运行时工具发现或 Prompt/Skill 在线编辑。
- 不自动 Provider 回退；回退是部署配置的显式选择并需在响应与日志中标注。
- 运行时模型查询只有只读工具 `item.model.find`，不提供模型写、绑定写或发布工具；自动绑定由物品域在创建成功后执行，不是工具。
- 模型建议的轮次、调用次数与时长是硬上限；无工具调用不产生建议，低置信或无效 code 一律不自动绑定。
- 模型建议复用 `ai.add_item` Profile 与配额，不新增 Profile 或能力枚举。
- 新增 AI 能力 = 新增 Profile 与工具契约 + 领域工具实现，不修改 Harness 内核；新增工具必须属于既有命名空间并带完整 schema。
- 模型创作阶段的语义（几何、质量门、revision）归模型库与内容链；Harness 只执行与记录，不在内核里复制这些规则。

## 10. 相关文档

- 模型系统总览与质量门：[模型系统](./model-system.md)
- 六阶段生成、5 个工具与预算语义：[模型生成](./model-generation.md)
- 评价阻断与预览确认：[模型评价](./model-evaluation.md) · [模型库](./model-library.md) · [模型管理](./model-management.md)
- AI 系统能力、Provider 与配额：[AI 系统架构](./ai-usage.md)
- 能力编排与接入：[AI 接入架构](./ai-integration.md)
- 任务、事件与 SSE 语义：[任务与事件](./jobs-and-events.md)
- 实现级 Run/工具/恢复契约：[模型与 AI](../implementation/model-and-ai.md) · [Clay 模型生成器实现级设计](../implementation/clay-model-generator-design.md)
