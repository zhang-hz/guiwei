# 模型 Harness 实现：Run、工具、预算与恢复

本文回答一次模型生成 Run 在实现层如何被约束执行：三层状态如何对应、六个阶段如何推进与保存检查点、四个作者工具与内部 render 各自能读写什么、预算如何扣减、取消/重启/恢复/失败如何收尾、候选 revision 如何写入、预览确认与发布绑定，以及模型任务在队列中的语义。它位于实现级详细设计层；模型身份、预览确认与发布语义的权威在[模型库](../backend/model-library.md)，六阶段与质量门的语义权威在[模型生成](../backend/model-generation.md)与[模型评价](../backend/model-evaluation.md)，Source/IR、编译与渲染契约在[Clay 模型生成器实现级设计](./clay-model-generator-design.md)，通用 AI 执行内核在[AI Harness](../backend/ai-harness.md)，表结构、端点与确认事务见[数据与接口](./data-and-api.md)。

## 1. 职责与边界

模型 Harness 是生产 Profile 的执行内核，负责把模型创作约束在固定阶段、固定工具集与固定预算内，并把可恢复状态持久化。它不判断几何是否正确、不判断视觉质量、不写物品绑定、不设置当前发布指针；这些职责分别属于编译/渲染/评价端口与模型库。模型 Harness 只执行 `model.author` 生产 Profile，不注册也不执行 `item.model.find`，不参与 AI 新建物品的模型建议或绑定；`item.model.find` 属于运行时 `ai.add_item` Profile 的只读工具，其建议由 AI 接口返回，绑定由物品域在物品创建成功后 best-effort 执行。

| 组件 | 实现职责 | 不承担 |
|---|---|---|
| RunEngine | 推进阶段、校验进入条件、扣减预算、设置等待态、处理取消与恢复 | 不调用模型或工具实现 |
| ProfileRegistry | 固定 `model.author` 生产 Profile：工具白名单、阶段、预算、评价能力 | 运行中不改变白名单或版本 |
| ContextManager | 装配目标快照、工作内容引用、文档、五视图与评价证据 | 不跨家庭共享上下文，不复制 canonical 源码 |
| ModelSession | 创作会话与评价会话的上下文、工具结果引用、阶段摘要 | 不保存家庭长期记忆，不跨 Run 共享原始上下文 |
| ToolRegistry / ToolExecutor | 四个作者工具 + 内部 render 的 schema、canonical value、content、meta、超时、串行执行与审计 | 不实现领域逻辑，不做动态授权 |
| CheckpointStore | 阶段检查点、工作内容版本栅栏、预算账本与恢复核验 | 不以日志推断内容身份 |
| Gateway | 模型调用、结构化输出、Provider 能力校验与用量记录 | 不承载业务工具 |

Harness 只依赖端口（模型、工具注册、存储、时钟、ID），不依赖领域模块；模型域实现工具并注册，不实现 Run 流程。所有模型调用经 AI Gateway，不直连 Provider。

## 2. Run 生命周期与状态

### 2.1 三层状态

一次生成同时由三个对象表达，各自只回答一个问题：

| 对象 | 关键字段 | 回答的问题 |
|---|---|---|
| `jobs` | `status`、`stage`、`progress`、`cancel_requested_at` | 这次后台任务是否在执行、执行到哪一步 |
| `runs` | `status`、`waiting_reason`、`checkpoint`、`error` | 这次 AI 执行是运行、等待、完成还是终止 |
| `model_workspaces` | `status`、`workspace_version`、`source_hash`、`ir_hash` | 当前工作内容是生成中、检查中、待确认、待修改还是检查未完成 |

`jobs.stage` 只用于展示与恢复定位，不参与状态判定。Run 等待用户时 `waiting_reason='model_action'`；具体用户动作由工作区状态区分。`job` 完成不代表质量通过，`run` 等待也不代表内容可确认。

### 2.2 状态机

```text
jobs:       queued ──领取──▶ running ──成功──▶ done
                              │ ├─可重试失败──▶ queued（退避）
                              │ ├─不可恢复──▶ dead
                              │ └─取消─────▶ canceled

runs:       queued ──▶ running ──▶ waiting_human ──▶ running ──▶ done
                         │                │
                         ├──▶ failed      └──▶ done（确认后）
                         └──▶ canceled

workspace:  generating ──▶ checking ──┬──▶ ready_for_confirmation
                                      ├──▶ needs_revision ──▶ generating
                                      └──▶ check_incomplete ──▶ checking
```

| 场景 | `runs.status` | `model_workspaces.status` | `jobs` |
|---|---|---|---|
| 已入队、未领取 | `queued` | `generating` | `queued` |
| 创作、校验、编译、渲染 | `running` | `generating` | `running` |
| 视觉自检 | `running` | `checking` | `running` |
| 通过并写入候选 revision | `waiting_human` | `ready_for_confirmation` | `done`（`result.waitingHuman=true`） |
| 质量不通过、需要用户补充 | `waiting_human` | `needs_revision` | `done`（等待用户） |
| 评价不可用 | `waiting_human` | `check_incomplete` | `done`（等待用户） |
| 用户预览确认 | `done` | 清理 | 无活动 job |
| 预算耗尽或不可恢复失败 | `failed` | 清理 | `dead` |
| 取消或被新请求覆盖 | `canceled` | 清理 | `canceled` |

等待用户预览、补充要求或检查重试时释放 Worker：当前 job 结束，用户动作后以新 job 恢复同一 Run。活动 Run 由 `(family, runId)` 与工作内容版本栅栏保护；Worker 每次持久化前核验 Run 仍是该物品的活动 Run，且 workspace 版本与 Source 身份未被替换。

### 2.3 命令与守卫

| 命令 | 允许的前置状态 | 守卫 | 结果 |
|---|---|---|---|
| `generate` | 无活动 Run，或旧 Run 被替代 | 目标快照、可选参考、物品行锁、幂等键 | 旧 Run 终止清理后创建从空 Source 开始的新 Run |
| `continue` | `needs_revision` 或用户拒绝预览 | `expectedWorkspaceVersion`、`expectedSourceHash` | 同一 Run 内定向修改，预算共享 |
| `check` | `check_incomplete` | `expectedWorkspaceVersion`、`expectedSourceHash` | 只重试评价，不重新创作 |
| `confirm` | `ready_for_confirmation` | `expectedWorkspaceVersion`、候选 revision 与证据身份 | 由模型库事务发布当前指针并绑定物品，Run 完成 |
| `cancel` | 活动 Run 或等待 Run | `expectedWorkspaceVersion`、`expectedSourceHash` | 请求取消，检查点生效后清理 |

版本/hash 不匹配返回冲突并附带当前工作内容版本，不覆盖新内容。取消、覆盖、确认都不能由 AI 发起。

## 3. 六阶段与检查点

### 3.1 阶段契约

阶段固定为 `authoring → validating → compiling → rendering → reviewing → drafting`，不可跳过、不可重排。

| 阶段 | 进入条件 | 执行者 | 产物 | 通过条件 |
|---|---|---|---|---|
| `authoring` | Run 领取、目标快照就绪 | 创作会话（作者可用 4 个工具） | 工作 Source 与 `sourceHash` | Source 已提交且可进入校验 |
| `validating` | 当前 Source 身份与工作区一致 | 编译器端口（`clay.compile` 校验段） | 语法、白名单、沙箱与预算结论 | 无 error 级问题 |
| `compiling` | 校验通过 | 编译器端口（`clay.compile` 编译段） | IR v2、测量、版本向量、`irHash` | IR schema、资源与三轴尺寸门禁通过 |
| `rendering` | IR 身份与版本向量一致 | 共享渲染端口（客户端优先 P0 已实现、默认关闭；关闭或不可用时服务端 renderer 回退） | 五视图图片与图像身份 | 五视图完整、可读、身份匹配 |
| `reviewing` | 五视图完整 | 隔离评价会话（无工具） | 结构化质量结论与证据 | 结论为通过且关键缺陷为零 |
| `drafting` | 评价通过 | Harness 编排、模型域写入 | 候选 revision | 内容、版本、统计与证据一致落库 |

创作会话在授权阶段可调用四个作者工具自检；系统 rendering 阶段使用内部 render；评价会话不获得工具，只接收目标、参考图与五视图、测量与规则。视觉自检不通过时不得进入 `drafting`：可自动修正的问题消耗修正轮次继续创作，需要用户补充目标或明确要求的问题转 `needs_revision`；技术门禁通过不能替代评价。五视图由共享渲染端口生成：客户端优先灰度打开且客户端可用时为客户端图，否则为服务端图。心跳 TTL 30 秒、作者自检 30 秒与最终五视图 120 秒截止见[客户端优先渲染](./client-rendering.md)。

### 3.2 检查点

每个阶段成功结束、工作内容写入并取得新版本后保存检查点；检查点与工作内容版本推进在同一事务语义内完成，不先记阶段后补内容。

| 字段 | 含义 |
|---|---|
| `stage` | 已通过的最高阶段 |
| `workspaceVersion` / `sourceHash` / `irHash` | 工作内容身份与栅栏 |
| `inputHash` / `targetSnapshot` | 目标与参考输入身份 |
| `versions` | IR、Kit、编译器、沙箱、渲染实现、视图集、评价规则与调用版本 |
| `measurement` | 原型包围盒、节点/部件/三角面统计 |
| `imageIdentity` | 五视图文件身份、预设、渲染构建与平台 |
| `reviewEvidence` | 评价结论、规则版本、证据引用 |
| `budgetLedger` | 已用修正轮数、模型调用次数、已结算切片累计耗时（`elapsedMs` 不含当前切片） |
| `sessionSummary` | 会话摘要与工具产物引用，不保存完整对话 |

工作 Source 的权威身份是 `normalizeSource` 后的 canonical 文本：`clay.source.submit` 在写入前统一规范化（BOM、CRLF/CR、行尾空白、首尾空行与末尾换行），工作区保存 canonical 文本并以其 SHA-256 作为 `sourceHash`；编译器使用同一函数与同一哈希口径。因此 CRLF、尾随空格、多余空行或缺结尾换行等非规范排版不会造成身份冲突；`source_conflict` 只表示 Source 已被并发替换，或编译结果属于另一个版本。检查点持久化 canonical Source，恢复旧检查点时若身份口径不一致，按身份不匹配回退到 `authoring`，不复用过期阶段。

恢复时逐项核验活动 Run、工作内容版本、Source/IR 身份、版本向量与图片/评价身份；匹配的步骤复用，不重新调用模型。任一身份不匹配使该步骤及其下游失效，从最早失效阶段继续；无法确定的检查点按不可恢复失败收尾，不猜测内容。

## 4. 作者四工具契约 + 内部 render

`authoring` 到 `reviewing` 期间，作者只开放以下四个工具，全部串行执行；系统 rendering 阶段使用内部 render，不声明给模型。

| 工具 | 输入 | 输出（canonical value） | 写入边界 | 超时 | 关键约束 |
|---|---|---|---|---|---|
| `clay.docs.read` | 文档 id 与分区 | 版本化语言/组件/风格/工具文档文本 | 只读 | 5s | 版本随 Run 固定，不返回 canonical 源码 |
| `clay.source.read` | 无参数 | 当前完整 Source 与 `sourceHash` | 只读 | 5s | 只读当前工作内容，不返回历史候选 |
| `clay.compile` | 完整 Source 或当前 `sourceHash` | 校验结论、IR 摘要、测量、版本向量、结构化问题 | 只产生派生结果 | 60s | 合并校验、编译与测量；不写业务数据 |
| `clay.render`（内部） | 当前 `sourceHash` 或 `irHash`、五视图集合 | 五视图图片引用、尺寸、哈希与身份信息；不向作者返回像素 | 只产生派生图片 | 120s | 系统渲染阶段使用，不声明给作者 |
| `clay.source.submit` | 完整 Source 与期望 `sourceHash` | 新 `sourceHash` 与工作内容版本 | 只写工作 Source | 10s | 提交时统一 canonical 规范化；hash 不匹配即失败并要求重新读取；完整替换，不做补丁 |

工具结果统一分三层：canonical value 供服务端与 UI 消费；content 给模型，可裁剪但不得伪造；meta 给回放与展示。大结果转存为工具产物，按 locator 分页读取，裁剪只影响模型上下文，不改变 canonical value。

工具失败分输入 schema 非法、权限不允许、超时、执行失败、输出 schema 非法等类别，均带工具名、稳定错误码与可重试标记；模型可见 content 只描述事实与可执行建议，不含堆栈、内部路径或密钥。失败结果不得伪装成空结果。AI 不可获得 IR 写入、缓存读写、数据库、文件、发布或绑定工具。

工具超时由运行流程统一 AbortController 协作取消；编译沙箱在父进程以独立进程组启动，超时/取消时杀死整个进程组并清理沙箱工作目录，不把子进程残留或半成品结果带入证据。渲染端口必须校验五视图回执（视图齐全、sha256/尺寸/渲染版本完整），身份不匹配即失败。

## 5. 预算

| 预算 | 上限 | 计量口径 | 超限行为 |
|---|---|---|---|
| 自动修正轮数 | 4 轮 | `reviewing` 不通过并触发下一轮创作修正计 1 轮；初次创作不计 | 终止 Run |
| 模型调用次数 | 1000 次 | 每次创作或评价模型调用计 1 次；重试实际发出的调用也计 | 终止 Run |
| 执行墙钟 | 1800 秒（30 分钟） | 从首次领取到终态的实际执行时间；不含排队与等待用户 | 终止 Run |

- 执行墙钟按“切片”结算：账本 `elapsedMs` 只保存已结算切片的时长；跨阶段保存检查点时，先把当前切片并入账本一次，并把切片起点前移到结算时刻。当前切片只在读取预算时相加，因此 `validating`/`compiling`/`rendering`/`reviewing`/`drafting` 的检查点数量不会重复累计同一段墙钟。恢复（`continue`/`check` 或 Worker 重启）时以检查点账本为历史累计、以恢复执行的时刻为新切片起点；等待用户的时间不计入。预算检查允许“已用恰好等于上限”，只有严格超过才终止。
- 工具调用不单独设次数配额，但每次调用都记入同一 Run 账本并受单次超时与执行墙钟约束；预算随检查点持久化，恢复、重试检查与同一 Run 的继续复用同一账本，不结转、不续期、不跨 Run 转移。
- 作者单次模型调用另有输出 token 预算（默认 384000，与 DeepSeek Harness 默认输出上限对齐；部署可覆盖，上限 384000）：思考与正文共享该预算，不能按源码大小单独估算；单次调用超时 600 秒，必须覆盖该预算在 max 思考下的合法完成时间，且仍小于 Run 的 1800 秒执行墙钟。作者 Prompt 版本为 `clay-author/18`，以顶层 brief 描述目标、观看条件、风格与工作顺序；组件参数、工具规则与形状选择线索由 `clay.docs.read` 提供。作者全流程固定 `max` 思考，不按阶段降档；`phase=plan|tool` 只用于审计与错误证据，阶段专用配置键 `AI_AUTHOR_PLAN_REASONING_EFFORT`/`AI_AUTHOR_TOOL_REASONING_EFFORT` 默认都是 `max`。`finishReason=length` 是预算耗尽，不是可重试的基础设施错误；证据保留阶段、强度、output/max、attempts 与 `callVersion`。
- 等待用户不消耗执行墙钟；用户补充后继续执行，剩余预算继续生效。
- 预算耗尽即终止并清理工作数据，用户重新发起生成属于新 Run，从空 Source 开始；评价检查重试产生的模型调用同样计入账本，已无可用预算时不得重试检查，按终止处理。

## 6. 取消、重启、恢复与清理

### 6.1 取消

- `queued` 状态取消直接进入 `canceled`，不写步骤明细；`running` 状态取消写 `cancel_requested_at`，Worker 在阶段边界、工具调用前后与模型调用返回后检测，检测到后进入 `canceled`，不继续推进阶段。
- 取消请求携带工作内容版本与 Source 身份；不匹配说明页面已过期，返回冲突并给出当前版本，不取消较新的工作内容；取消后按终止清理执行，已绑定 revision、当前发布指针与质量证据不受影响。

### 6.2 新请求覆盖

同一物品最多一个活动 Run。新生成请求在物品行锁内先终止旧 Run、撤销工作内容与媒体引用、清理检查点，再创建新 Run；旧 Worker 的迟到写入因活动 Run、工作内容版本或 Source 身份不匹配被拒绝，不能写回新 Run 或旧工作区。没有 `itemId` 的待建内容 Run 相互独立，按创建者与幂等键隔离。

### 6.3 Worker 重启与恢复

- Worker 启动把遗留 `running` 的 job 重置为 `queued`；恢复时读取 `checkpoint`，核验活动 Run、job 领取身份、`workspaceVersion`、Source/IR 身份、版本向量与图片/评价身份；生产 Run 不因重启被判为质量失败。
- 已通过且身份匹配的阶段直接复用，未完成的阶段从最早失效处继续；不从头重跑已成功的模型调用，不从日志猜测内容。
- 检查点缺失、内容已被替换、版本不兼容或工具产物不可读时，按不可恢复失败终止并清理，不以占位内容补齐。
- 等待用户的 Run 不占用 Worker；恢复由 `continue` 或 `check` 新建 job 触发，Run 从 `waiting_human` 回到 `running`。

### 6.4 终止与清理

Run 因预算耗尽、不可恢复失败、用户取消或被新请求覆盖终止时，在同一清理流程内：

- 删除工作 Source、IR、派生几何、五视图与中间图、参考媒体引用、工具产物、模型会话、阶段检查点与中间步骤；
- 撤销工作内容与媒体引用，擦除 Run/Job 的原始输入、检查点与非终态输出，只保留终止状态、结束时间与脱敏错误摘要（错误码、可读消息、失败阶段、预算上限/已用、已用模型调用与尝试次数 `details`）；不保留 Source、Prompt 或用户内容全文；
- 每个 Job 最多保留一条镜像摘要的终态事件，物理字节由媒体垃圾回收按引用清理；不删除已绑定 revision、当前发布指针与质量证据；清理失败按幂等重试，终态不因清理重试而恢复为活动状态。

## 7. revision 写入与确认绑定

### 7.1 drafting 写入

`drafting` 只在六阶段全部通过后执行，由模型域写入候选 revision：

- revision 以 `(model_id, content_digest)` 登记，内容列只 INSERT；相同内容摘要返回既有 revision；
- 单写者：同一模型同一时间只允许一个未终态任务写候选 revision；写入校验排除正在执行该 Run 的当前任务自身（任务归属在 `runs.input.modelId`，job payload 不含 modelId），其它 `queued`/`running` 任务仍返回 `CLAY_ACTIVE_JOB`；
- 内容含 Source、IR、版本向量、测量统计与质量证据引用；资产齐备后 revision 才转为可用；
- 写入不等于被使用、绑定或发布；工作区转为 `ready_for_confirmation`，Run 进入 `waiting_human` 并释放 Worker。

### 7.2 确认绑定

确认是模型库与物品域的事务，不是 Harness 动作：

1. 校验 Run 为 `ready_for_confirmation`、`expectedWorkspaceVersion` 匹配、候选 revision 仍可用；
2. 校验 AI 评价证据为通过，且图片、目标、规则与调用身份与当前候选一致；
3. 家庭模型：在同一事务内把 revision 置为 approved、设为 `Model.current_revision`，写入物品绑定与实例参数（主色、展示尺寸、朝向），标记 Run 完成并清理工作内容；系统模型由管理员审核并发布；
4. 展示尺寸缺省时取原型测量尺寸写入；真实尺寸仍保存在物品业务数据，两者互不覆盖；
5. 任一写入失败整体回滚，物品继续使用原 revision，Run 保持等待。

发布是设置当前指针，不创建目录条目或发布记录，也不改变既有物品绑定。确认按幂等键重放返回同一结果；已过期版本返回冲突。尚未创建物品的确认先固化内容身份，再由 `POST /items` 的创建事务绑定；放弃只在用户明确操作时发生，关闭页面、刷新或断线不构成放弃。

Harness 不写物品绑定、revision 或当前发布指针；确认与发布不推进生成阶段。

## 8. 任务类型与队列语义

| 任务类型 | 触发 | 输入 | 与 Run 的关系 | 语义 |
|---|---|---|---|---|
| `clay.generate` | 新建生成 | 目标快照、可选参考、幂等键 | 创建或恢复生产 Run | 新 Run 从空 Source 开始；同物品旧 Run 终止清理 |
| `clay.continue` | 待修改继续、用户拒绝预览后的修订 | Run、工作内容版本、反馈或参考 | 同一 Run 继续 | 共享预算；只接受允许的工作区状态 |
| `clay.review` | 检查未完成重试 | Run、工作内容版本、评价身份 | 同一 Run，只跑评价 | 复用已通过阶段，不重新创作 |
| `clay.render` | 派生图片重建或观察视图 | 内容身份、实例参数、视图集 | 不属于 Run 阶段 | 不改内容身份，不降低画质 |
| `clay.batch`（扩展） | 批量目标清单 | 目标与批次预算 | 逐目标创建 Run | 复用同一生成与质量闭环 |

队列语义：

- PostgreSQL `jobs` + 单 Worker 单并发领取，领取在事务内完成并关联生产 Run，一个 job 至多一条生产 Run；入队与业务写同事务，相同幂等键在未终态时返回已有 job/Run，同一物品的 Run 创建按物品行锁串行化。
- 可重试的基础设施错误按退避重试；预算耗尽、内容不可修正、版本冲突等业务失败不反复重试，进入 `dead` 并保留错误摘要。
- `jobs.stage` 词典：`clay.generate`/`clay.continue` 使用六阶段；`clay.review` 使用 `loading/reviewing/settling`；`clay.render` 使用 `loading/rendering/storing`。
- 取消在 `queued` 立即置 `canceled`，`running` 写取消请求并由 Worker 在检查点消费，终态取消返回冲突；执行事件经 `GET /jobs/:id/events` 的 `progress/done/error` 推送，断线按 `Last-Event-ID` 重放或轮询 `GET /jobs/:id`，事件只含本任务状态与引用。
- 等待用户时 job 以 `done` 结束并带 `waitingHuman` 结果，Run 留在 `waiting_human`；确认后 Run 完成，继续或检查重试创建新 job，不恢复已结束的 job；任务完成、图片生成成功、编译通过都不等于质量通过，质量状态只在工作区与评价证据中表达。
- `clay.continue`/`clay.review` 载荷带 `payloadVersion` 与 `runId`；Worker 只接受当前版本，缺失/不匹配的载荷显式拒绝（死信，不猜测执行）。新命令任务把 Run 关联到新 job；旧 Worker 没有对应 handler 时同样进入死信，不得由旧生成路径接管。

## 9. 与 API、UI 和模型域的边界

| 层 | 负责 | 不负责 |
|---|---|---|
| API | 鉴权、家庭作用域、请求校验、幂等、命令落库、`GET /models/runs/:runId` 投影、SSE | 不执行工具或模型调用，不编译 Source，不写工作内容 |
| Harness | Run/阶段/工具/预算/检查点/恢复/取消结算，写 `runs`、`run_steps`、`tool_artifacts`、`model_sessions` | 不写物品绑定、revision、评价结论或当前发布指针 |
| 模型域 | 工作内容、revision、评价证据、预览确认、发布当前指针、终止清理与媒体引用 | 不实现通用 Run 内核，不直连 Provider |
| 编译器/渲染器/评价器端口 | 校验、编译、测量、五视图、视觉自检 | 不推进 Run，不写业务表，不在运行中换版本 |
| AI Gateway | Provider 路由、结构化输出、用量与失败归因 | 不执行工具，不决定质量或绑定 |
| UI | 展示阶段、五视图、测量、问题与错误摘要；提交 continue/check/confirm/cancel；消费 SSE 与轮询 | 不接收 Source，不执行 Source，不编辑 IR，不自推 Run 状态 |

模型相关 API 只返回工作状态、预览、测量、证据与用于预览的 IR，不返回可编辑 Source。确认、发布与取消的权限与事务边界见[数据与接口](./data-and-api.md)；通用 Run/Profile/Tool 机制见[AI Harness](../backend/ai-harness.md)。

## 10. 失败语义

| 情形 | 执行层行为 | Run / 工作区 | 工作数据 | 绑定 |
|---|---|---|---|---|
| 语法、白名单、沙箱、资源或尺寸失败 | 返回结构化问题，AI 在预算内修正 | 继续运行；未通过阶段不前进 | 保留当前工作内容 | 不变 |
| 渲染失败或视图缺失 | 有界重试，期间留在当前阶段；不可恢复即失败，不伪造图像 | 重试中 `running`；耗尽后 `failed` | 终止时清理 | 不变 |
| 评价不通过但问题可自动修正 | 消耗一轮修正，重新创作并复检 | `running`，工作区回到 `checking` | 保留 | 不变 |
| 评价不通过或用户拒绝预览，需用户补充 | 释放 Worker，保留候选 | `waiting_human` / `needs_revision` | 保留，等待 `continue` | 不变 |
| 评价不可用 | 不判失败，不绕过 | `waiting_human` / `check_incomplete` | 保留，等待 `check` | 不变 |
| 预算耗尽 | 终止并清理，不续跑 | `failed`；job `dead` | 清理，仅留脱敏摘要 | 不变 |
| 创作、编译或渲染不可恢复失败 | 终止，不换 Provider 伪装成功 | `failed`；job `dead` | 清理 | 不变 |
| 作者输出预算耗尽（`finishReason=length`） | 不自动重试；以 `AUTHOR_OUTPUT_TRUNCATED` 终止并保留 output/max/attempts 证据 | `failed`；job `dead` | 清理，仅留脱敏摘要 | 不变 |
| 用户取消 | 检查点生效后取消 | `canceled`；job `canceled` | 清理 | 不变 |
| 新请求覆盖 | 行锁内终止旧 Run | 旧 Run `canceled`，新 Run 创建 | 旧工作数据清理 | 旧绑定不变 |
| Worker 重启 | 重置 job 为排队并按检查点恢复 | 可恢复则继续；不可恢复则 `failed` | 恢复或清理 | 不变 |
| Provider 超时、5xx、响应丢失 | 有界重试并记录实际用量；不确定调用标记为不确定 | 创作调用耗尽后 `failed`；评价调用耗尽后 `check_incomplete` | 创作清理；评价保留 | 不变 |
| 确认版本冲突或 revision 不可用 | 命令冲突/校验失败，不写绑定 | Run 保持 `waiting_human` | 保留 | 不变，事务回滚 |
| 清理失败 | 幂等重试，终态不回退 | 终态保持 | 继续清理 | 不变 |

任何失败都不允许静默删除部件、回退模板或占位模型、切换旧类别模型、自动换 Provider、把评价不可用记为通过，或把任务结束标记为质量通过。失败必须在 API 与界面中以稳定错误码和可读摘要表达。

## 11. 相关文档

- 领域与流程语义：[模型库](../backend/model-library.md) · [模型生成](../backend/model-generation.md) · [模型评价](../backend/model-evaluation.md) · [模型管理](../backend/model-management.md)
- 内容与实现契约：[Clay 模型生成器实现级设计](./clay-model-generator-design.md) · [模型格式](../backend/model-format.md)
- 派生图由谁生成：[客户端优先渲染](./client-rendering.md) · [模型渲染](../backend/model-rendering.md)
- 通用执行内核：[AI Harness](../backend/ai-harness.md) · [AI 结果契约](./ai-results-contract.md)
- 数据、接口与确认事务：[数据与接口](./data-and-api.md) · [后端实现级设计](./backend.md)
- 任务与调度：[任务与事件](../backend/jobs-and-events.md) · 模块入口：[模型与 AI](./model-and-ai.md)
