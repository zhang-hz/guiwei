# 客户端优先渲染（P0 已实现，默认关闭、灰度）

> 能力状态：P0 已实现。默认关闭（`CLAY_CLIENT_RENDER_ENABLED` 未打开时全部派生图像由服务端 renderer 生成）；打开后按家庭 allowlist 灰度，并可用 kill switch 强制回到服务端。P0 覆盖作者自检五视图与最终五视图；预览/图库客户端化、SSE 领取、管理端指标与浏览器 e2e 尚未实现，见 §1.4。

本文回答归位的派生图像为什么优先在客户端生成、客户端与服务端各自承担什么、任务如何被派发与结算、失败如何回退，以及评价与保存如何采用客户端图。它位于实现级详细设计层，是客户端渲染拓扑与协议的权威；渲染语义见[模型渲染](../backend/model-rendering.md)，生成阶段见[模型生成](../backend/model-generation.md)，评价规则见[模型评价](../backend/model-evaluation.md)，Run 与预算见[模型 Harness](./model-harness.md)，表结构与端点命名以[数据与接口](./data-and-api.md)为准。

## 1. 目的与假设

### 1.1 目标

- **派生五视图优先由客户端生成**：作者自检五视图与最终五视图不再默认排队等待服务端 renderer；预览/图库客户端化是后续范围。
- **不限定页面与设备**：渲染 Worker 属于应用壳层，不绑定模型工作室页面；桌面、平板与手机只要具备渲染能力都可以参与；不按用户角色或页面限制。灰度由部署级开关与家庭 allowlist 控制，属于发布配置，不是产品角色限制。
- **缩短生成与预览等待**：客户端完成渲染即可进入评价或展示，不需要等服务端渲染队列空位。
- **保留服务端兜底**：没有可用客户端、客户端断开、超时或失败时，服务端 renderer 仍能完成同一任务；客户端在线不是生成成功的前置条件。

### 1.2 产品假设

**这是单用户软件，信任客户端结果。** 客户端是用户自己的浏览器，不是需要防范的对抗方：

- 服务端不要求客户端证明像素与某次服务端重算一致，也不做逐像素比对；
- 服务端不因为图片来自客户端就拒绝评价或保存，评价模型直接读取客户端上传的五视图；
- 仍保留基本的会话鉴权、任务租约、结构校验与幂等，用于防止误投递、重复资产和状态竞争，不把它们当作防作弊边界；
- 不引入多租户配额、客户端信誉、像素水印或防伪造图像协议。

### 1.3 非目标

- 不要求跨设备、跨浏览器或跨 GPU 的像素一致；只要求同一 IR、同一共享渲染实现与同一版本向量下几何、材质、相机与预设语义一致。
- 不把客户端渲染用于执行 Source、编译 TSX 或修改 IR；客户端只消费 IR 并输出图像。
- 不做离线渲染队列；客户端离线时任务回到服务端兜底，不在浏览器里跨会话积压。
- 不改变六阶段、质量门、revision 与预览确认/当前发布指针语义；只改变五视图由谁生成。

### 1.4 当前实现与缺口

| 能力 | 状态 | 实现要点 |
|---|---|---|
| 客户端注册、心跳、下线 | 已实现 | `POST /render-clients/register`、`POST /render-clients/:id/heartbeat`、`DELETE /render-clients/:id`；会话绑定、版本精确校验、心跳 TTL 30 秒 |
| 全局渲染 Worker | 已实现 | 应用壳层在会话 ready 后启动 daemon；模块 Worker + OffscreenCanvas 优先，Worker 不可用或崩溃时降级主线程共享 renderer |
| 单客户端串行 | 已实现 | 注册固定 `maxConcurrent=1`；领取时锁定客户端行并检查在途任务，同一客户端不并发第二个任务 |
| 任务领取/释放/完成/取消确认 | 已实现 | `claim`、`release`、`complete`、`cancel-ack` 四个端点；完成上传使用二进制帧并做结构校验 |
| 作者自检 `clay.render` 客户端优先 | 已实现 | 任务 `kind=author-check`、可无 revision、任务行自带 IR；截止 30 秒，超时先取消客户端任务再服务端渲染；成功时把完成回执的 `rendererVersion`/`viewSetVersion` 回传图像身份，结果缺 `rendererVersion` 时回退服务端重渲 |
| 最终五视图客户端优先 | 已实现 | 任务 `kind=final-five`、按 revision 的 IR 创建；截止 120 秒，完成后更新 revision 的 thumb 与四张技术视图 |
| 超时取消 → 下一客户端 → 服务端回退 | 已实现 | 租约到期重排回 `queued`，任意在线客户端可再次领取；超过尝试上限或任务截止转为 `server_fallback` 并由服务端入队 `clay.render` |
| 来源与回退记录 | 已实现 | 任务行 `rendered_by=client\|server` 与 `fallback_reason`；文件 `source=render_client`；审计 `clay.render.client.completed` / `clay.render.client.authoring_completed` |
| kill switch 与灰度 | 已实现 | `CLAY_CLIENT_RENDER_ENABLED` 总开关、`CLAY_CLIENT_RENDER_KILL_SWITCH` 硬关闭、`CLAY_CLIENT_RENDER_FAMILIES` 家庭 allowlist；关闭时客户端心跳被 revoke |
| 版本不一致自动刷新 | 已实现 | 注册/领取/上传四道校验；`needReload=true` 时客户端中止在途任务并通过 sessionStorage 防循环地刷新一次 |
| 领取实时推送（SSE） | 未实现 | 客户端按 1.5 秒间隔轮询 `POST /render-jobs/claim`；无事件流端点 |
| 预览、模型库缩略图与图库客户端化 | 未实现 | 当前只覆盖作者自检与最终五视图；预览/图库仍走既有服务端派生与页面路径 |
| 管理端取消/重渲 UI、在线率与回退指标 | 未实现 | 只有 API 与数据库/审计证据；管理台没有渲染客户端页面 |
| 浏览器 e2e 与真机验证 | 未覆盖 | 协议与状态机由单元/集成测试覆盖；OffscreenCanvas、Worker 降级与刷新链路未做真实浏览器回归 |
| 生产灰度 | 未开启 | 默认关闭；打开与回滚只改部署配置，不改变本文协议 |

数据面：迁移 `0018_clay_render_client_leases.sql` 建 `clay_render_clients`/`clay_render_tasks`；`0023_client_render_dispatch.sql` 增加客户端会话/可见性/版本清单、任务 IR/种类/期望版本/来源与回退原因，并把任务 `revision` 放宽为可空以支持候选 revision 落库前的作者自检。

## 2. 参与者与职责

| 参与者 | 职责 | 不承担 |
|---|---|---|
| 渲染客户端 | 全局 Worker 持有离屏渲染上下文（Worker 不可用时降级主线程共享 renderer）；注册、心跳、领取任务、按 IR 渲染、上传图像、释放任务 | 不接收 Source，不编译，不写数据库，不决定质量，不确认、不发布 |
| 渲染协调器（服务端） | 客户端在线状态、任务队列、租约、活跃客户端选择、超时重试、服务端回退、单次结算与审计 | 不执行 Source，不修改 IR，不替评价模型打分 |
| 服务端 renderer | 客户端不可用、灰度关闭或客户端超时/失败时的同实现渲染；生成同一身份的五视图 | 不成为客户端在线的替代前置条件，不降低画质 |
| 模型域 | 工作内容、revision、媒体登记、评价证据与确认绑定 | 不实现渲染协议，不直接调 Provider |
| 评价会话 | 读取目标、实际图像、测量与规则，形成质量结论 | 不区分图片来源，不因客户端图降低标准 |

依赖方向固定：客户端与 renderer 都只依赖 `@guiwei/clay-render`、IR 与实例参数；协调器依赖模型域端口与任务存储；模型域不依赖浏览器。客户端与服务端不得各自维护第二套几何、材质、相机或预设实现。

## 3. 渲染范围

P0 已启用的任务种类是作者自检与最终五视图；预览与观察视图属于目标范围：

| 用途 | 任务种类 | 触发 | 视图 | 消费者 | 状态 |
|---|---|---|---|---|---|
| 作者自检 | `author-check` | `authoring` 阶段调用 `clay.render` | `hero + front + right + back + left` | Harness 记录图片身份；作者只收到身份，不接收像素 | 已实现 |
| 最终五视图 | `final-five` | revision 落库后的正式资产 | `hero + front + right + back + left`（另产出 thumb） | 评价会话与用户预览 | 已实现 |
| 预览与卡片 | `preview` | 模型详情、物品详情、模型库列表 | hero 及其派生缩略图 | 页面展示 | 未实现；仍走既有页面与服务端路径 |
| 观察视图 | 随所属任务 | 结构存疑时按需追加 | `top`、`bottom` 或局部视图 | 评价与诊断；不改变正式五视图集合 | 未实现 |

- 交互式 3D 画布本来就在客户端渲染，不属于本文的“派生图像任务”；它继续使用共享渲染实现与页面画布生命周期。
- 缩略图（`thumb`）由 hero 在同一次客户端任务中产出，或由服务端从同一 hero 生成；thumb 不是独立的正式视图，也不参与视觉自检的完整性判定。
- 任何页面、任何设备、任何已认证用户都可以承载任务；任务只按客户端能力与版本匹配派发，不按“是否打开模型页”判断。
- `clay.render` 的工具契约不变：只向作者返回 `fileId`、`sha256`、尺寸、渲染版本与 `renderedBy=client|server` 等身份，不返回图像。作者不得声称看过渲染图；视觉判断仍由评价会话读取实际图片完成。

## 4. 客户端

### 4.1 客户端身份

渲染客户端由 `(familyId, userId, clientKey)` 唯一标识：

- `clientKey` 由浏览器生成并持久化，代表同一浏览器安装，不随页面刷新变化；注册时重新绑定当前登录会话（`sessionId`），会话失效后不能继续领取；
- `rendererVersion` 是共享渲染核心的版本串，必须包含 `@guiwei/clay-render` 与 `three` 的精确版本；客户端与服务端的渲染版本必须来自同一版本清单；
- `platform` 记录浏览器内核与操作系统，例如 `web-chromium/win32`、`web-webkit/ios`；
- `capabilities` 记录 `webgl`、`webgl2` 与可渲染视图集合；注册与领取都要求 `webgl2=true`，不具备 WebGL2 的客户端不注册、不领取，服务端直接回退；
- `visible` 记录页面是否在前台，`busy` 记录是否已有在途任务；两者由注册/心跳维护，作为“单客户端串行”的协调状态；
- 不按手机/桌面、模型页/其他页、角色或用户白名单做产品限制；只按能力、会话与版本做技术筛选。

### 4.2 全局 Worker

- 应用壳层启动一个**全局渲染 Worker**，不属于任何页面或组件；所有派生图任务共用它。交互式 3D 画布仍使用页面内共享 renderer，不与 Worker 抢同一个上下文。
- 同一客户端同时只执行一个渲染任务（`maxConcurrent=1`）。任务在 Worker 内串行，页面只提交任务描述并接收结果，不各自创建 WebGL 上下文。
- Worker 持有唯一的离屏渲染上下文与场景构建缓存；页面关闭、路由切换或组件卸载不得销毁 Worker，除非应用整体退出或版本刷新。
- Worker 只从协调器领取任务；不主动扫描模型、不读取 Source、不执行编译。领取到的载荷只含任务自带的 IR（或同源 IR 内容地址）、身份、视图集、期望版本与实例参数。
- 领取采用客户端轮询：空闲客户端每 1.5 秒调用 `POST /render-jobs/claim`；没有 SSE 事件流端点。轮询只在页面可见且没有在途任务时发生。
- 页面不可见时不领取新任务；已在途任务继续并保持加强心跳，完成上传后释放。页面重新可见后恢复领取。
- 浏览器不支持 Worker 内 WebGL/OffscreenCanvas 时，客户端退化为页面内共享 renderer，但仍保持单客户端串行；不得为此降低画质或跳过视图。

### 4.3 心跳与生命周期

| 事件 | 行为 |
|---|---|
| 启动/回到前台 | 读取 `/render-clients/config` 与 `/render-clients/versions`，注册或复用 `clientKey`；版本不匹配时不注册并刷新页面 |
| 空闲 | 心跳间隔 10 秒；携带 `visible`、`state=idle\|busy` 与 `currentTaskId` |
| 渲染中 | 心跳加强为 3 秒一次；携带 `state=busy` 与 `currentTaskId`，并续租在途任务 |
| 页面隐藏 | 停止领取新任务；在途任务继续，心跳保持加强；上传完成后释放 |
| 页面卸载 | 尽力 `release` 在途任务；不依赖卸载事件，服务端以心跳 TTL 与租约超时兜底 |
| 版本变化 | 收到 `needReload` 后中止在途任务、丢弃缓存并刷新页面一次，不带着旧版本继续领取 |

心跳 TTL 为 **30 秒**：超过 30 秒没有心跳的客户端视为离线，协调器不再向它派发任务。在途任务的租约仍保留到租约 TTL（≤120 秒）到期后由 sweeper 重排，不依赖客户端主动释放，也不把心跳丢失当成即时回队。

### 4.4 渲染截止时间

任务截止时间按种类区分：

| 种类 | 截止时间 | 语义 |
|---|---|---|
| `author-check` | **30 秒** | 作者自检不能阻塞生成；到期立即取消客户端任务并走服务端 renderer |
| `final-five` | **120 秒** | 最终五视图需要覆盖渲染、编码与上传；到期回队或转服务端回退 |
| `preview` | 未实现 | 当前创建接口只接受 `model_render`/`authoring_preview`；预览/图库仍走既有路径 |

- 截止时间从任务创建时开始计算，覆盖排队、渲染、编码与上传；作者自检 30 秒，最终五视图 120 秒。
- 超过截止时间后主动放弃并 `release`；服务端不再接受该租约的迟到上传，任务按失败或回退处理。
- 租约 TTL 为 120 秒，覆盖最终五视图；作者自检的 30 秒截止时间独立于租约 TTL，先到者生效。心跳在渲染中每 3 秒续租，避免 120 秒任务被同长度租约提前判过期。
- 租约到期、截止时间与心跳丢失由 worker 的 sweeper 周期扫描（默认 5 秒）；单次扫描有行数上限，避免长事务。
- 单次任务不因作者输出预算、Run 墙钟或评价超时被单独放宽；渲染截止时间是独立的任务级约束。

## 5. 服务端协调

### 5.1 任务身份与幂等键

每次渲染任务有稳定的 `renderKey`，用于派生图身份与缓存：

```text
renderKey = sha256(canonicalJson({
  irHash,
  irVersion,
  kitVersion,
  presetVersion,
  paletteHash
}))
```

- 任务幂等分别按键：`author-check` 按 `(runId, irHash, kind)` 复用同一 Run 的未终态任务；`final-five`/`preview` 按 `(familyId, modelId, revision, purpose)` 复用，相同内容不重复渲染。
- `purpose`（`authoring_preview` / `model_render`）与 `kind`（`author-check` / `final-five` / `preview`）进入任务与审计；同一内容与视图集的作者自检图可以在最终渲染时复用，但任务种类仍记录实际用途。
- 任务目标二选一：已落库 `revision`（读取 revision 的 IR），或 Run 内 `author-check`（`revision` 为空，任务行自带 `ir` 与 `runId`）。作者自检不需要候选 revision 已落库；这是任务可用的必要条件。
- 任务行保存 `ir`、`irHash`、`expected`（视图、尺寸、格式与版本清单）、截止时间与租约令牌；实例参数由 revision 或调用方提供。**不含 Source、`sourceHash`、编译入口或数据库凭据**。

### 5.2 任务状态机

```text
queued ──领取──▶ claimed ──上传校验通过──▶ validated（客户端成功终态）
                    │
                    ├─客户端 release────────▶ queued（不增加 attempts）
                    ├─心跳丢失/租约到期/渲染失败──▶ queued（下一次领取时 attempts+1）
                    ├─attempts 超限/排队截止──▶ server_fallback（服务端 renderer 接管）
                    └─显式取消/清理────────────▶ canceled（保留状态；当前无客户端路径写此状态）
```

- `validated` 是客户端成功终态；`server_fallback` 表示任务已交给服务端 renderer。服务端 `clay.render` 直接写 revision 派生资产并保留任务行 `rendered_by=server`、`fallback_reason` 作为来源证据，任务行不再迁移为 `validated`；`failed` 与 `expired` 是保留状态。
- 同一任务只允许一次客户端结算：完成上传、租约到期、主动释放、回退服务端竞争同一个条件更新，只有第一个成功；`completed_at` 只在客户端完成时写一次。
- 回退服务端时先取消客户端任务（`cancelForFallback`；作者自检链路与 sweeper 兜底调用），并通过心跳响应下发 `canceledTaskIds`；客户端中止渲染、丢弃结果。最终五视图由客户端在截止时 release，迟到上传返回冲突，不写入资产。

### 5.3 活跃客户端选择

任务采用客户端拉取，协调器用在线状态与领取条件实现“活跃优先”：

1. 心跳在 30 秒内，`state=online`，且没有在途任务；
2. 客户端上报 `visible=true`（页面在前台）；后台/隐藏页不领取；
3. `rendererVersion`、`irVersion`、`kitVersion`、`presetVersion`、`viewSetVersion` 与服务端版本清单完全一致；
4. 具备 WebGL2；领取后该客户端 `busy=true`，同一客户端不再领取第二个任务。

- 前台可见且空闲的客户端先领取；单用户场景不要求跨客户端公平调度。
- 客户端在领取时用 `FOR UPDATE SKIP LOCKED` 取一条 `queued` 任务，保证同一任务只租给一个客户端。
- 没有满足条件的客户端时，任务创建直接返回空并立即走服务端回退，不等待固定宽限期。
- 客户端切后台不抢占已领取任务；在途任务继续，心跳保持加强，直到完成或截止。

### 5.4 重试与回退

| 情形 | 行为 |
|---|---|
| 客户端主动释放（切后台、卸载、主动放弃） | 任务回到 `queued`；不增加 attempts；由下一次领取继续 |
| 心跳丢失超过 30 秒 | 客户端置离线并停止派发；在途任务等待租约到期后回到 `queued`；下一次领取时 `attempts+1` |
| `author-check` 超过 30 秒 / `final-five` 超过 120 秒 | 任务截止到期；取消客户端租约；回队或转 `server_fallback` |
| 客户端渲染或编码失败 | 客户端 `release` 并带稳定原因；任务回到 `queued` |
| 上传结构不合法（不是合法图像、视图缺失、尺寸不符） | 该次尝试失败；不登记资产；任务回队或转 `server_fallback` |
| `attempts` 达到上限（默认 2 次） | 不再派发客户端，转 `server_fallback` |
| 无可用客户端 | 创建任务时直接返回空，立即转 `server_fallback` |
| 服务端 renderer 失败 | 任务保留 `server_fallback` 与服务端 job 错误；生成阶段按渲染失败处理，不伪造成功 |

- 每次重试由任意满足条件的客户端领取，不保证回到同一个客户端。
- 回退时先取消客户端任务；客户端不得在回退后继续上传或覆盖结果。
- 服务端回退使用与客户端相同的 IR、视图集、预设与实例参数，不降低画质、不减少视图、不改用旧图。

### 5.5 版本一致性

- 服务端通过 `/render-clients/versions` 暴露期望版本清单：`rendererVersion`、`threeVersion`、`irVersion`、`kitVersion`、`compilerVersion`、`presetVersion`、`viewSetVersion` 与协议版本。
- 客户端注册时上报 `rendererVersion` 与 `versions`（版本报告）；领取时服务端逐项比对。不一致时返回 `CLAY_RENDER_VERSION_MISMATCH`、`needReload=true` 与不匹配项。
- 版本不一致的客户端不领取任务；协调器不会把任务派给它，避免新旧几何/材质语义混用。
- 客户端收到 `needReload` 后：中止在途任务、丢弃 Worker 与 IR/图像缓存、刷新页面一次；刷新后仍不匹配则停止领取并报告，不循环刷新。
- 服务端拒绝来自不匹配版本的完成上传；已渲染的旧版本结果不能登记为当前内容资产。
- 部署顺序要求静态资源与 API/Worker 一并切换；旧页面在刷新前可以继续读，但不能参与渲染。服务端 renderer 保持回退，因此版本切换不会阻塞生成。

### 5.6 单次结算与审计

- 任务完成、租约到期、主动释放与服务端回退都通过带前置状态与租约令牌的条件更新结算；重复请求返回当前终态，不产生第二份资产。
- 完成上传是幂等的：同一 `taskId + leaseToken` 的重放返回首次结果；已结算任务返回冲突，不覆盖。
- 审计至少记录 `clay.render.client.completed` 与 `clay.render.client.authoring_completed`；任务生命周期事件（创建、领取、重排、回退、失败、取消）可用同一命名空间扩展，字段包含 `taskId`、`renderKey`、`kind`、`purpose`、`clientId`、`rendererVersion`、`platform`、`attempt`、`durationMs`、`renderedBy`、`reason`、`requestId`。
- 审计不写 Source、图像字节、Prompt、会话内容或密钥；只记录身份、版本、来源、耗时与稳定原因。

## 6. 协议

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/render-clients/config` | 返回启用状态、心跳 TTL、租约 TTL、视图集与上传上限 |
| GET | `/render-clients/versions` | 返回期望版本清单与协议版本 |
| POST | `/render-clients/register` | 注册或复用客户端；返回 `clientId`、租约参数与服务端时间 |
| POST | `/render-clients/:id/heartbeat` | 刷新在线租约；返回 `revoke`、`canceledTaskIds`、`needReload` 与要求版本 |
| DELETE | `/render-clients/:id` | 主动下线；尽力释放其任务 |
| POST | `/render-jobs` | 创建渲染任务（管理员权限）；按种类幂等返回已有任务；无在线客户端时直接返回服务端兜底模式 |
| POST | `/render-jobs/claim` | 轮询领取任务；任务载荷只含 IR 与渲染身份，不含 Source |
| POST | `/render-jobs/:id/release` | 释放租约；带稳定原因，任务回到队列 |
| POST | `/render-jobs/:id/cancel-ack` | 确认已取消客户端的在途任务 |
| POST | `/render-jobs/:id/complete` | 上传图像与回执；幂等，只结算一次 |

- 完成上传使用二进制帧：`u32 LE` 回执长度、回执 JSON、按视图排列的图像字节；服务端校验图像可解码、格式、数量、尺寸、视图集合、`irHash` 与 `renderKey` 是否与任务一致。**这是结构校验，不是像素级复算；单用户模式下不把客户端当作对抗方。**
- 领取响应同时返回 `serverTimeMs`、`deadlineAtMs`、`expectedVersions` 与 `leaseToken`，客户端据此校正本地时钟；不依赖客户端时钟判断租约。
- 协调器错误以稳定细码返回，API 映射为通用 Problem 码并在 `errors[].message` 保留细码；细码覆盖 `CLAY_RENDER_CLIENT_DISABLED`、`CLAY_RENDER_CLIENT_NOT_FOUND`、`CLAY_RENDER_CLIENT_OFFLINE`、`CLAY_RENDER_CLIENT_BUSY`、`CLAY_RENDER_TASK_NOT_FOUND`、`CLAY_RENDER_TASK_CONFLICT`、`CLAY_RENDER_TASK_CANCELED`、`CLAY_RENDER_TASK_DEADLINE_EXCEEDED`、`CLAY_RENDER_LEASE_EXPIRED`、`CLAY_RENDER_LEASE_MISMATCH`、`CLAY_RENDER_VERSION_MISMATCH`、`CLAY_RENDER_UPLOAD_INVALID`。错误响应只含任务身份、状态与可执行建议，不含 Source 或图像字节。
- 领取与心跳由 Cookie 会话认证，客户端 id 经 `x-clay-render-client-id` 请求头传递；`complete`/`cancel-ack`/`release` 校验请求头中的客户端属于当前会话，避免不同登录会话复用同一客户端行。
- 任务载荷当前只内联 IR（`clay_render_tasks.ir` 快照），不携带 Source；客户端按 `irHash` 校验 IR，不执行任何脚本。同源 IR 内容地址是尚未实现的扩展形式。

## 7. 图像身份与评价

### 7.1 图像身份

图像身份至少包含：

- 内容身份：`irHash`、revision 或 `runId + irHash`；
- 实例参数：主色、展示尺寸、朝向；
- 渲染身份：视图、预设、视图集、共享渲染核心与 three 版本；
- 来源与平台：`rendered_by=client|server`、`platform`、`clientId`（仅审计与来源）、渲染耗时、编码格式、内容哈希；文件来源记为 `render_client`。

`clientId` 与 `platform` 进入证据与审计，不进入内容身份；同一内容由不同客户端渲染不产生新的 revision，也不改变物品绑定。

- 客户端完成回执的 `rendererVersion`/`viewSetVersion` 必须进入图像身份与任务结果（任务读取 DTO 回传 manifest 版本）；Run 检查点缺少任一值时不投影五视图预览。
- 作者自检队列在客户端结果缺 `rendererVersion` 时回退服务端重渲，而不是写入无版本的成功检查点；最终五视图由客户端完成时，job 结果使用回执版本与耗时，不写死历史版本。

### 7.2 评价

- `reviewing` 阶段默认读取客户端上传的五视图，直接进入多模态评价；不等待服务端重算，也不因为来源是客户端而降低评价标准。
- 评价证据记录 `rendered_by`、`rendererVersion`、`platform`、`renderKey` 与图片身份；同一个 revision 的服务端图不能冒充客户端图，反之亦然。
- 评价不可用仍标记 `check_incomplete`，保留工作内容并允许同一 Run 只重试检查；客户端图缺失且服务端回退失败按渲染失败处理，不记作评价不可用。

### 7.3 保存与复算

- `drafting` 把客户端完成的五视图登记为候选 revision 的预览资产；thumbnail 由同一 hero 派生。
- 当前没有独立的服务端复算开关。关闭灰度或客户端不可用时，同一任务本来就走服务端 renderer；打开灰度且客户端完成时，客户端图就是正式派生资产。
- 服务端仍可通过重新入队 `clay.render` 覆盖 revision 的派生资产（运维/重处理路径），并记录 `rendered_by=server`；这属于任务级重渲，不是按图复算，也不改变 revision 的内容身份。
- 重渲不改变 revision 的 Source、IR、版本向量与统计，只替换派生图；不保留两套 revision 预览资产。

## 8. 失败语义

| 情形 | 用户可见 | 系统行为 |
|---|---|---|
| 没有在线客户端 | 生成继续，不提示内部回退 | 立即服务端 renderer 生成同一五视图 |
| 客户端断开/心跳丢失 | 生成继续；任务状态不暴露内部分支 | 30 秒判离线并停止派发；在途任务在租约 TTL 到期后回队，由下一客户端领取 |
| 作者自检超过 30 秒 | 生成继续 | 任务取消，直接服务端回退，不阻塞生成 |
| 最终五视图超过 120 秒 | 生成继续 | 租约到期，任务回队或转服务端回退；迟到上传拒绝 |
| 客户端上传结构不合法 | 生成继续 | 该次尝试失败；重试或回退；不登记资产 |
| 客户端版本不匹配 | 页面自动刷新一次 | 拒绝领取与上传；刷新后重新注册；期间服务端回退 |
| 服务端回退失败 | 明确渲染失败，可重新生成 | 保留任务 `server_fallback` 与服务端 job 错误；不伪造图像、不复用旧图 |
| 重复完成/迟到完成 | 无额外提示 | 幂等返回首次结果或冲突；不产生第二份资产 |
| 评价服务不可用 | 「检查未完成」 | 保留工作内容，允许同一 Run 重试检查 |

- 任何失败都不允许静默降低画质、减少视图、复用旧图、切换占位模型或把渲染失败标记为成功。
- 客户端与服务端分支对用户呈现同一任务状态；不暴露“用了哪个客户端”“回退了几次”等内部细节，审计与诊断日志保留完整来源。

## 9. 边界与扩展

- **单用户信任模型**：本文的“信任客户端”以单用户/单家庭部署为前提；引入多租户、公开目录投稿或对抗性客户端时，需要重新评估服务端复算、像素校验与配额，不直接沿用本文假设。
- **不做像素一致承诺**：不同 GPU、驱动、浏览器与色彩管理会产生可测差异；质量由评价模型与实际预览判定，不由像素哈希判定。相同客户端、相同版本、相同 IR 的重渲染应保持稳定，用于缓存与回归。
- **不把 Source 下发客户端**：客户端只接收 IR；Source 的编译、沙箱与安全检查仍在服务端。客户端渲染不改变“Source 是创作权威、IR 是运行权威”的边界。
- **服务端 renderer 长期保留**：它既是无客户端时的兜底，也是重渲、回归与渲染实现校准的参考实现；不因为客户端优先而删除。
- **扩展方式**：新增视图、预设或渲染能力时，同时更新共享渲染包、视图集/预设版本、客户端协议与评价证据结构；版本不匹配必须拒绝而不是降级解释。
- **与生成预算的关系**：客户端渲染不改变六阶段、4 轮修正、≤1000 次模型调用与 1800 秒 Run 墙钟；渲染任务超时按任务级处理，不把等待时间转嫁为模型调用预算。

## 10. 相关文档

- 渲染语义、实例参数与五视图：[模型渲染](../backend/model-rendering.md)
- 六阶段与 `clay.render` 工具边界：[模型生成](../backend/model-generation.md) · [模型 Harness](./model-harness.md)
- 评价输入、证据与质量门：[模型评价](../backend/model-evaluation.md)
- Source、IR 与图像身份：[模型格式](../backend/model-format.md) · [Clay 模型生成器实现级设计](./clay-model-generator-design.md)
- 图片资产、引用与回收：[媒体与模型](../backend/media-and-models.md)
- 表结构、端点与错误码：[数据与接口](./data-and-api.md)
