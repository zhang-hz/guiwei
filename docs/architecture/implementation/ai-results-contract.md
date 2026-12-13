# AI 结果契约：真实成功、明确失败与质量门

本文回答 AI 能力的结果如何判定：什么算真实成功、什么算明确失败、失败后允许用户做什么，以及模型质量门、revision 状态与清理如何与这些结果对应。它位于实现级契约层，适用于全部 AI 能力（添加物品、模型建议与自动绑定、补全信息、收纳建议、快速找物、模型生成与评价）；模型语义见[模型库](../backend/model-library.md)与[模型系统](../backend/model-system.md)，生成流程见[模型生成](../backend/model-generation.md)，质量门见[模型评价](../backend/model-evaluation.md)，执行内核见 [AI Harness](../backend/ai-harness.md)。

## 1. 边界与不变式

1. **AI 只产建议与证据**：AI 返回草稿、建议、答案或质量结论；确认、绑定物品、发布由用户、模型库流程或物品域在 AI 新建成功后执行的 best-effort 绑定发起。AI 不直接写业务数据，绑定写入始终由物品域完成。
2. **只有两种合法结果**：达成设计目标的真实结果，或带错误码、原因与 `requestId` 的明确失败。不存在第三种“看起来成功”的结果。模型生成在终态前可以有“待确认/待修改/检查未完成”等工作状态；它们是过程状态，不是成功结果，最终仍归入确认或明确失败。
3. **禁止静默降级**：不得把失败包装成 200 成功并设置 `degraded`、`fallback=manual`、`fallback=keyword` 等成功形状；不得自动切换 Provider、能力或旧缓存来掩盖失败；不得在失败时自动进入手动填写、关键词搜索、空结果或占位内容。
4. **任务完成不等于质量通过**：图片生成、编译成功、任务结束或 SSE `done` 都不能单独构成模型可确认。模型成功必须包含通过质量门的候选 revision 与预览确认。
5. **模型失败 fail-closed**：编译、渲染或视觉自检未通过都报告结构化问题并在预算内修正；评价不可用时标记检查未完成、保留工作内容并允许同一 Run 重试检查；只有预算耗尽、不可恢复失败、取消或被新请求覆盖才终止 Run、删除工作数据并只保留错误摘要。
6. **评价不自动放行**：视觉自检结论只作质量门证据，不做发布、绑定或确认；技术门禁通过不能替代视觉自检；评价分数不能替代预览确认。
7. **预览确认与当前发布指针**：家庭模型由成员预览确认，确认在同一事务内批准 revision、发布当前指针并绑定物品；系统模型由管理员审核并发布。发布是设置 `Model.current_revision`，不创建目录条目或发布记录；AI 不能代为执行。
8. **回退默认关闭**：Provider 自动回退默认关闭；失败不切换 Provider。若部署显式启用回退，响应与日志必须标注实际 Provider 与回退事实，且不得改变“失败就是失败”的语义。
9. **模型建议是独立 AI 结果**：AI 识别草稿不携带 `modelSuggestion` 字段；模型建议由独立端点按合并后的草稿名称/分类/标签返回 `suggestion | null` 与稳定 `reason`。无匹配的 `null` 是合法空结果，请求失败必须返回 Problem+JSON，不能以 200 + `null` 伪装成功。
10. **自动绑定不是发布或确认**：模型建议失败不阻塞物品创建，也不回滚已保存物品；AI 新建的自动绑定是物品创建成功后的 best-effort 写，失败保持物品已保存且未绑定。模型生成的家庭预览确认才是“批准 revision + 当前指针 + 物品绑定”的同事务路径。

## 2. 结果形态

### 2.1 运行时 AI

| 能力 | 成功形态 | 失败形态 |
|---|---|---|
| 添加物品 | 200 `mode='draft'`、`draft` 非空、`usedAI=true`、`fallback=null`；字段建议经 schema 校验 | `AI_UNAVAILABLE`、`FORBIDDEN`、`RATE_LIMITED`、`QUOTA_EXCEEDED` 等 Problem+JSON |
| 模型建议（AI 新建） | 200 `suggestion:{modelId, modelName, scope, revisionDigest, confidence, reason}`；无匹配时 200 `suggestion=null` + 稳定 `reason` | 同上；不得用 200 `suggestion=null` 表示失败 |
| 补全信息 | 建议数组非空且每项含字段、值、来源与置信度 | 同上；不得返回空建议冒充成功 |
| 快速找物 | `query.usedAI=true`、`fallback=null`；零命中是合法结果（`mode='empty'`），答案只能引用结果中的事实 | 同上；不得把关键词结果伪装成 AI 结果 |
| 收纳建议 | 202 任务，完成后返回文字建议；建议不执行动作 | 明确错误；非 AI 基础统计如启用必须标注为非 AI，且不标 `usedAI` |
| 模型生成/评价 | 见 §2.2 与 §3 | 见 §2.2 与 §4 |

运行时 AI 的响应必须记录 Provider、模型、调用版本、token/图片用量、时延、状态与 `requestId`；成功时 `usedAI=true`，失败时不得携带伪造结果。`fallback` 字段如存在于共享 schema，只用于解析旧响应，当前成功响应必须为 `null`。模型建议的响应 DTO 只承载 `suggestion` 与 `reason`，其 Provider/用量/时延/`requestId` 记录沿用本节；不要求 `suggestion` DTO 携带 `usedAI` 或 `fallback`。

### 2.2 模型生成结果

模型生成的用户可见结果由工作内容状态与 Run 状态共同表达：

| 结果 | 权威状态 | 含义与后续 |
|---|---|---|
| 待确认 | `model_workspaces.status='ready_for_confirmation'` | 六阶段通过，候选 revision 已写入；用户可预览五视图与实例参数并确认（家庭模型确认即发布当前指针并绑定物品） |
| 待修改 | `status='needs_revision'` | 视觉自检未通过且需要用户补充目标信息，或用户拒绝预览；可在同一 Run 通过 `/continue` 补充文字/图片后继续 |
| 检查未完成 | `status='check_incomplete'` | 评价服务、图片或规则不可用；保留工作内容，可经 `/check` 只重试缺失检查；不得确认 |
| 失败 | Run 终态 `failed`（或 Job `dead`） | 预算耗尽、不可恢复失败、用户取消或被新请求覆盖；工作数据已清理，只留终止状态与脱敏错误摘要 |

- 待确认、待修改与检查未完成都保留工作内容；只有失败终态清理工作内容。取消、覆盖与预算耗尽属于失败终态；用户取消的前端表现可以是“已取消”，但内容清理语义与失败一致。
- 任务结束、编译成功或图片渲染成功都不改变上述状态；界面不得把 `job.status='done'` 直接显示为“生成成功”。
- 工作内容不是候选历史：不提供用户可见的 revision 选择器或回滚入口；重新生成产生新 Run，从空 Source 开始。

### 2.3 模型建议与自动绑定

模型建议属于添加物品能力的一次子调用（`POST /ai/model-suggestion`），不新增 AI 能力枚举或配额周期。其用户可见结果只有“建议命中、合法无匹配、明确失败”三类；自动绑定是物品创建成功后的独立 best-effort 写。

| 结果 | 权威状态/响应 | 含义与后续 |
|---|---|---|
| 建议命中 | 200 + `suggestion` 非空，`confidence ≥ 0.6`，模型可见且 `revisionDigest` 是当前发布 revision | 作为 AI 新建表单的模型预选；用户可更换或清除 |
| 无匹配 | 200 + `suggestion=null` + 稳定 `reason` | 合法空结果；表单不预选，保存继续 |
| 建议失败 | `AI_UNAVAILABLE`、`FORBIDDEN`、`RATE_LIMITED`、`QUOTA_EXCEEDED` 等 Problem+JSON | 不阻塞物品创建，不回滚，不把失败写成 200；表单不预选，保存继续 |
| 自动绑定成功 | 物品创建成功且 `PATCH /items/:id/model` 成功 | 物品带模型；照片、批次、库存与位置不变 |
| 自动绑定失败 | 物品已创建，绑定请求失败 | 不回滚物品，不删除照片/批次/库存；显示原因与重试/手动选择入口 |
| 手动新建 | 不请求模型建议端点 | 表单不预选，不自动绑定 |

- 模型建议请求使用静默合并后的名称、分类与标签；只在 AI 新建路径（视觉识别成功产生草稿）发起，结果只用于表单预选。条码分支没有商品图或视觉识别失败时不构成 AI 新建：只做目录预填，不请求建议、不预选、不绑定。
- 服务端只把当前请求索引中的短码映射为模型，并校验可见、已发布、当前 revision 与置信度；没有至少一次 `item.model.find` 调用或校验失败时不产生建议。AI 不能用 `modelId`、模型名称或 revision digest 指定模型。
- 建议失败与绑定失败都不属于物品创建失败：创建成功仍按成功结果返回；模型关联失败只影响模型，不回滚物品，也不在创建响应中伪造绑定。
- 自动绑定只写物品绑定，不改模型当前指针、不创建 revision、不写审核状态；模型生成的家庭预览确认是另一条事务路径（见 §3）。手动新建不触发自动选模型。

## 3. 模型质量门与结果状态

模型质量由三层门依次判定：

1. **技术门禁**：语法白名单、沙箱、有限数与资源预算、IR 合法性、三轴包围盒尺寸、五视图渲染完整性。失败返回结构化问题，AI 在预算内修正 Source；尺寸失败只报告，不自动缩放。
2. **AI 多模态视觉自检**：九维（signature/coreParams/structure/pose/proportion/viewConsistency/style/readability/requirements）。模型只输出每维 `context`/`correct`/`wrong`（`severity` 为 critical/major/moderate/minor）与顶层 `suggestions`，服务端按权重与严重度计算唯一 `score` 并推导 `decision`。结论为“通过/不通过/不可用”：
   - 不通过：质量门阻断，进入修正循环；可自动修正的问题在预算内继续创作，需要用户补充目标信息或预算内仍无改善时转待修改；超限才终止并清理。
   - 不可用：标记检查未完成，保留工作内容；允许同一 Run 只重试缺失检查；不得以技术门禁通过代替视觉自检，也不得确认。
3. **预览确认**：家庭模型的成员查看实际五视图与实例参数后确认，系统模型由管理员审核并发布；不确认不绑定、不发布，物品继续使用原 revision。客户端优先渲染（P0 已实现、默认关闭）下，五视图可以由客户端或服务端 renderer 生成；预览、评价与确认必须引用同一图像身份，并记录渲染来源与版本。

规则：

- 视觉自检通过只代表内容可以进入确认环节，不自动确认、不自动发布。
- 关键缺陷（违反用户显式文字要求、破坏必要几何有效性、无法辨认目标类型）硬阻断；参考图中的每个细节不自动升级为必需结构。
- 评价规则、维度、阈值与关键缺陷定义是版本化常量，Run 记录规则版本；管理端不能在线改写。
- 通过质量门后，`drafting` 写入候选 revision；revision 内容只增不改，重复内容按规范化哈希去重。写入不等于使用或发布。
- 家庭模型的成员确认在单个事务内完成：校验候选 revision 可用、质量证据与预览内容身份一致，把 revision 置为 approved、设为 `Model.current_revision`，切换物品绑定与展示参数，完成 Run 并清理工作内容；任一写入失败整体回滚。系统模型的审核与发布由管理员执行，发布不改变物品绑定。该事务与 AI 自动绑定无关：AI 自动绑定不批准 revision、不移动当前指针，也不能代替预览确认。
- 50 件常见家庭物品人工盲评（≥40 件、80% 能认出目标类型）是模型系统的质量验收口径，不是自动放行机制；未达门槛不通过降低标准或引入几何引擎解决。

## 4. 错误码与响应

| 情形 | 响应 |
|---|---|
| AI 关闭或未配置（含视觉模型缺失） | 503 `AI_UNAVAILABLE`，`detail` 说明缺失能力与配置键（不泄露密钥） |
| 成员未获 AI 授权、角色不足或跨家庭 | 403 `FORBIDDEN` 或 404 `NOT_FOUND` |
| Provider 失败、超时、内容拒绝或输出不符合 schema | 503 `AI_UNAVAILABLE`，`detail` 区分阶段；不返回降级成功形状 |
| 请求参数或上传引用非法 | 422 `VALIDATION_FAILED`；参考格式不支持 415 `MODEL_REFERENCE_UNSUPPORTED` 或 `UNSUPPORTED_FORMAT` |
| 模型建议无匹配或低于阈值 | 200 + `suggestion=null` + 稳定 `reason`；不是失败 |
| 模型建议不可用、被限流或无权限 | 503 `AI_UNAVAILABLE`、429 `RATE_LIMITED` / `QUOTA_EXCEEDED`、403 `FORBIDDEN`；不得以 200 + `null` 降级 |
| 自动绑定失败（模型建议之后、物品已创建） | 物品创建响应保持成功；绑定请求返回明确错误码，界面显示原因与重试/手动选择，不回滚物品 |
| 配额耗尽或限流 | 429 `QUOTA_EXCEEDED` / `RATE_LIMITED`，带 `retryAfter` 与 `Retry-After` |
| Clay Source/IR 技术门禁失败 | 422 `MODEL_VALIDATION_FAILED`；AI 依据结构化问题修正 |
| 模型生成任务失败 | 422 `MODEL_GENERATION_FAILED`（SSE `error` 或任务错误体） |
| 模型 Run 预算耗尽 | 429 `MODEL_BUDGET_EXCEEDED`；工作数据已终止并清理 |
| 审核状态与当前工作区状态不匹配 | 409（状态冲突） |
| 发布并发冲突 | 409（当前指针已被其他写操作移动） |
| 人工闸门动作时 Run 不在 `waiting_human` | 409 `RUN_NOT_WAITING_HUMAN` |
| 任务已终态仍尝试取消 | 409 `JOB_NOT_CANCELABLE` |
| 成功 | 200（或异步任务 202）；结果字段非空且结构正确，运行时 AI 成功 `usedAI=true`、`fallback=null`；模型建议返回 `suggestion`/`reason` |

- 不得存在不携带真实结果的 200 AI 响应；`disabled`、`degraded`、`fallback=manual/keyword` 不是当前运行时结果。
- 失败以 Problem+JSON 返回时，`requestId` 必须存在；界面显示错误码、原因与可执行动作，不显示伪造结果。
- 异步模型任务的失败同时写入 Run/Job 终态与错误摘要；SSE 的 `error` 事件只用于失败，取消终态用 `done` + `status='canceled'`。

## 5. 允许的用户显式选择

失败后界面可以提示用户，但只有用户主动点击才进入替代路径，并持续显示“已退出 AI”或“非 AI”状态：

- **「重试」**：重新发起同一能力请求；模型生成中则按状态使用 `/check`（只重试检查）或 `/continue`（补充要求后继续同一 Run），不是新建 Run。
- **「改用手动填写」**：用户点击后进入手动表单，不是自动进入；替代内容不得标记 `usedAI=true`，不得回填 AI 结果字段。
- **「改用关键词搜索」**：用户点击后进入普通搜索，结果明确标注非 AI；不得复用 AI 结果缓存。
- **模型建议失败**：不弹出替代能力路径；表单保持未选模型，用户可继续保存，或主动在表单/详情页手动选择模型。空建议只表示“无匹配/低于阈值”，失败不得被改写成空建议。
- **模型「取消」**：活动 Run 可取消；终态 Run 返回 409 `JOB_NOT_CANCELABLE` 或 `RUN_NOT_WAITING_HUMAN`，由界面刷新状态。

替代路径不是 AI 结果：不得把其标记为 `usedAI=true`，不得在替代后静默继续原本的 AI 流程，也不得用替代结果回填 AI 结果字段。

## 6. 可观测性

- 每次 AI 调用记录：能力、Provider、模型、调用版本、状态（明确 `ok`/`error`）、输入/输出 token、图片数量、时延、`requestId` 与失败分类；失败必须有可回溯原因。
- `runs.error` 与 `jobs.last_error` 使用共享 `AI_FAILURE_CODES` 分类；需要 HTTP 错误时映射到已注册错误码（见[数据与接口契约](./data-and-api.md) §8）。模型生成失败使用稳定公开码 `MODEL_GENERATION_FAILED`；作者输出预算耗尽（`finishReason=length`）另以更具体的 `AUTHOR_OUTPUT_TRUNCATED` 诊断码写入 Run/Job 错误摘要并保留 output/max/attempts 证据，不改变公开 HTTP 映射。
- 禁止用 `unknown`、0 或空值伪造计量；缓存命中、回退与实际 Provider 必须显式记录。
- 日志与追踪只记录标识、状态与计量，不记录 Source 全文、图片字节、用户输入原文、密钥或完整堆栈。
- Run 摘要、成本归因与失败原因按保留期清理；模型 revision 的质量证据与绑定引用属于业务证据，不随 Run 清理；模型库不保留确认、审核或发布记录。

## 7. 测试与验收

- 真实 Provider 的端到端测试必须断言：`usedAI=true`、结果字段非空且结构正确、用量状态为 `ok`、Provider/模型正确、`requestId` 存在、`fallback=null`。模型建议按 §2.3 断言 `suggestion`/`reason` 与稳定原因，不使用 `usedAI`/`fallback` 字段。
- 失败场景必须断言：HTTP 错误码与界面错误状态正确；没有自动进入手动/关键词流程；没有成功提示；没有伪造结果；`requestId` 可追溯。
- 模型建议与自动绑定必须断言：
  - AI 新建请求只有在至少一次 `item.model.find` 调用后才允许产生建议；零工具调用、短码非法、模型不可见、revision 不是当前发布或置信度低于 0.6 时均不预选。
  - 模型建议无匹配返回 200 + `suggestion=null` + 稳定 `reason`；请求失败返回 Problem，不得以 200 + `null` 表示失败。
  - 建议失败不阻塞物品创建；自动绑定失败不回滚物品、照片、批次、库存与位置，界面提供重试/手动选择。
  - 手动新建不请求模型建议、不预选模型、不触发自动绑定。
  - 自动绑定不创建 revision、不移动模型当前指针；模型生成的家庭预览确认仍在独立事务中完成批准、指针与绑定。
- 模型生成必须断言：
  - 视觉自检不通过进入修正循环；需要用户补充或预算内无改善时转 `needs_revision`，可在同一 Run 继续；预算耗尽才终止并清理。
  - 评价不可用进入 `check_incomplete`，工作内容保留，`/check` 可重试且不重新创作；此时不能确认。
  - 只有 `ready_for_confirmation` 才能确认；确认与物品绑定同事务，失败保持原绑定。
  - 家庭模型的确认与发布当前指针在同一事务内完成，系统模型的发布不改变物品绑定；不存在自动发布或自动确认。
  - 失败不产生可确认 revision，不回退模板/占位模型/旧 revision，工作数据被清理且只保留错误摘要。
  - revision 只增不改；不提供 revision 历史选择或回滚端点。
- 禁止以 `degraded`/`fallback`/空结果作为测试通过条件；零命中只在“真实查询无结果”时合法，且必须 `usedAI=true`、`fallback=null`。
- 评价服务不可用的测试必须同时断言“不得确认”与“不得把技术门禁通过记为质量通过”。

## 8. 扩展与一致性

- 新增 AI 能力必须先定义能力契约、Profile/工具白名单、成功字段、失败分类与 UI 状态，再实现；不得以“先返回降级结果”作为上线路径。
- 模型建议是 `add_item` 的子能力：调整 `item.model.find`、全量索引字段、工具轮次/预算或自动绑定策略时，必须同步本文、[模型与 AI](./model-and-ai.md)与[模型库](./model-library.md) §5.6，并保持“失败不阻塞创建、不 200 降级、不冒充绑定成功”。
- 评价规则、质量阈值、工具集与预算的调整属于版本化演进：提升对应版本、更新回归基线与本文档，不在运行中改写。
- 共享 schema 中的历史兼容值（`disabled`、`degraded`、`fallback`）只用于解析旧响应；若新能力需要新的结果状态，必须新增明确语义并同步本契约，不得复用旧降级值。
- 任何 Provider 回退、模型模板回退或自动放行策略的引入都必须先改本契约、[模型评价](../backend/model-evaluation.md)与[数据与接口契约](./data-and-api.md)，并补齐失败注入测试。

## 9. 相关文档

- 模型系统与质量门：[模型系统](../backend/model-system.md)、[模型评价](../backend/model-evaluation.md)
- 生成流程、预算与失败清理：[模型生成](../backend/model-generation.md)
- revision、预览确认、发布与绑定：[模型库](../backend/model-library.md) · [模型管理](../backend/model-management.md)
- 执行内核与工具契约：[AI Harness](../backend/ai-harness.md)
- 模块边界与不变量：[模型与 AI](./model-and-ai.md)
- 接口错误码与响应契约：[数据与接口契约](./data-and-api.md)
