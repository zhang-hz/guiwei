# API（HTTP 契约）

> 本文是归位 GUIWEI 服务端 HTTP 接口的**概念与全局约定摘要**。全量端点路径、请求/响应 Zod schema、错误码注册表、上传/SSE/幂等/分页的逐字段契约以[数据与接口契约](../implementation/data-and-api.md) §6–§8 为唯一详细来源；本文不复制 schema，只说明结构、语义与边界。

## 1. 目的与范围

| 本文负责 | 本文不负责（见） |
|----------|------------------|
| API 风格、资源组织、全局约定与端到端语义 | 全量端点与 DTO（[数据与接口契约](../implementation/data-and-api.md) §7） |
| 幂等、并发/版本、分页、缓存读、上传、SSE 的语义摘要 | 表结构与约束（[生成字典](./schema.generated.md)、迁移文件与[持久化](./persistence.md)） |
| 错误模型、降级与兼容策略 | 认证流程细节（[认证与安全](./auth-and-security.md)） |
| 端点总览与模块归属 | 任务内部重试/积压（[任务与事件](./jobs-and-events.md)） |

**风格**：REST/JSON + SSE；同源 `/api/v1`；请求严格校验、响应宽松；OpenAPI 3.1 由 `packages/shared` schema 生成（ADR-150）。

## 2. 术语与全局约定

| 项 | 约定 |
|----|------|
| Base URL | `https://<domain>/api/v1`；业务 API、PWA 与 SSE 同源；公开 CDN 能力 URL 允许跨源无凭据读取 |
| 认证 | `__Host-guiwei_sid` Cookie（HttpOnly、Secure、SameSite=Lax、Path=/）；服务端会话；前端不持有 token |
| 家庭作用域 | 会话内 `activeFamilyId`；请求不传 `familyId`；跨家庭资源统一 404 |
| 格式 | `application/json; charset=utf-8`；上传 `application/octet-stream`；SSE `text/event-stream`；错误 `application/problem+json` |
| 命名 | JSON `camelCase`；时间 ISO-8601 UTC；尺寸 cm；容量件位；金额分 |
| 请求头 | `X-Request-Id`、`Idempotency-Key`、`If-Match`、`If-None-Match` |
| 响应头 | `X-Request-Id`、`ETag`、`Idempotent-Replayed`、`RateLimit-*`、`Retry-After` |
| 体积 | 请求体不设应用层上限；图片单文件 ≤100MB；当前不接收 GLB/扫描参考（415） |
| 端无关 | API 不返回导航/布局/设备字段；三端共享同一 DTO |

## 3. 端点总览

> 路径省略 `/api/v1`；权限标签：公开 / 成员 / 编辑（owner/admin/editor）/ 管理（owner/admin）/ owner / 仅自己。完整请求/响应 schema 见[数据与接口契约](../implementation/data-and-api.md) §7。

| 模块 | 端点（分组） | 说明 |
|------|--------------|------|
| 认证 | `/auth/register/begin|finish`、`/auth/invite/:token`、`/auth/invite/:token/accept`、`/auth/passkey/begin|finish`、`/auth/login/password`、`/auth/recovery/change`、`/auth/recovery/passkey/begin`、`/auth/recovery-codes/rotate`、`/auth/password/change`、`/auth/passkeys`、`/auth/session`、`/auth/sessions`、`/auth/sessions/revoke-all`、`/auth/logout`、`/auth/pair/*` | 首家庭 bootstrap（无邀请）与受邀注册；Passkey 优先、可选密码兜底、恢复码；PC 扫码登录（手机已登录会话 UV step-up 批准） |
| 家庭/偏好 | `/family`、`/family/members`、`/family/invitations`、`/family/transfer-owner`、`/family/deletion-request`、`/family/export`、`/me/preferences` | 家庭设置（含外观/AI/容量/通知/模型开关）、成员与角色、邀请、注销冷静期、导出、个人偏好 |
| 房间/柜体 | `/rooms`、`/cabinets`、`/cabinets/:id/scene`、`/cabinets/:id/structure/validate|PUT`、`/cabinets/:id/revisions`、`/cabinets/:id/items`、`/locations/tree` | 结构校验/应用、场景聚合（ETag）、位置树 |
| 格位/容器 | `/cells/:cellKey`、`/cells/:cellKey/containers`、`/cells/:cellKey/containers/order`、`/containers`、`/containers/:id`、`/containers/:id/move|placement` | 叠放/并排、整组重排、容器移动与删除策略 |
| 物品 | `/items`、`/items/:id`、`/items/:id/move|split|favorite|borrow|return|history|restore|purge`、`/items/:id/photos`、`/items/:id/model`、`/borrows`、`/categories`、`/tags` | 唯一位置、待归位/回收站、集合、借还（借出/归还/逾期读取）、分类/标签实体目录、照片主图+附图、模型绑定 |
| 库存/批次 | `/items/:id/inventory`、`/inventory/take|restock|adjust`、`/items/:id/lots`、`/items/:id/lots/fefo-suggestion` | 行锁库存、流水、批次（所有物品可填）、FEFO 只建议 |
| 商品目录 | `/catalog/resolve`、`/catalog/products`、`/catalog/family-products`、`/catalog/barcode/prepare`、`/catalog/third-party-products/:id` | 条码解析（一次逻辑查询、最多 2 次 HTTP 尝试）、家庭商品 CRUD、商品图准备（只读缓存、不调用 ShowAPI）、第三方目录只读与硬删除；合并/导入导出为 P1 |
| 检索/AI | `/search`、`/search/suggest`、`/ai/recognize`、`/ai/items/complete`、`/ai/model-suggestion`、`/ai/storage-advice`、`/ai/search`、`/ai/usage`、`/ai/voice`(P2) | 规则优先检索；AI 只产草稿/建议/答案；模型建议独立端点返回 code 级建议且不阻塞保存；运行时 AI 失败以明确错误返回，用户可主动选择手动或关键词路径 |
| 媒体 | `/media/uploads`、`/media/uploads/:id/content|complete|abort`、`/media/:fileId/content`、`/cdn/media/:fileId/content` | 流式上传会话、内容寻址、派生图、私有鉴权下载与公开能力 URL 分发 |
| 模型库 | `/models`、`/models/workbench`、`/models/:id`、`/models/:id/revisions/:contentDigest`、`/models/:id/targets`、`/models/runs/:runId`、`/models/:id/publish`、`/models/:id/preview-confirm`、`/models/:id/promote`、`/model-batches`、`/model-assets/:sha256`、`/cdn/model-assets/:sha256`、`/admin/model-library/*` | 模型身份、目录、生产工作台与审核发布；家庭模型由成员预览确认后设置当前指针并绑定物品，系统模型由管理员审核发布；硬删除、发行链与 RuntimeProfile 切换的管理员端点；模型资产公开能力 URL |
| 客户端渲染 | `/render-clients/*`、`/render-jobs`、`/render-jobs/claim`、`/render-jobs/:id/*` | 全局渲染 Worker 注册/心跳/领取/上传；默认关闭、按家庭灰度；无客户端或超时回退服务端 renderer |
| 通知/任务/首页 | `/notify/notifications`、`/notify/reminders`、`/jobs/:id`、`/jobs/:id/events`、`/jobs/:id/cancel`、`/home/summary` | 站内提醒、任务进度 SSE、首页聚合 |
| 管理台/运维 | `/admin/stats`、`/admin/items`、`/admin/items/bulk|export`、`/admin/jobs`、`/admin/audit`、`/admin/items/import/*`、`/admin/ops/status|actions|storage`、`/healthz`、`/readyz` | 管理台复用公开读端点；运维中心只提供状态与固定低风险操作；发布/回滚/恢复/演练仍由 `ops` CLI 执行。问题中心见[设计契约](./problem-center.md)，不作为当前 Web API |

## 4. 关键端到端语义

### 4.1 认证与会话

- 初始化路径：部署无家庭时 `POST /auth/register/begin`（无邀请）→ `POST /auth/register/finish` 建用户/Passkey/会话（`family=null`）→ `POST /family` 创建家庭并成为 owner；`POST /family` 必带 `Idempotency-Key`，按会话 `userId` 作用域，客户端重试复用同一键，409 `FAMILY_EXISTS` 视为首次请求已提交；已有家庭后无邀请注册 403 `BOOTSTRAP_CLOSED`。
- 受邀路径：`POST /auth/register/begin {inviteToken}` → `POST /auth/invite/:token/accept` 原子完成注册/凭证/成员/会话与邀请计数；已登录无家庭的用户只带会话与空 body 接受，不要求密码。
- WebAuthn 挑战一次一用、TTL 5 分钟；`begin` 把挑战解码为字节交给库并断言输出与派生值一致，`finish` 用同一 base64url 期望值比较。注册/登录要求 `residentKey=required`、`userVerification=required` 与服务端 `requireUserVerification=true`。失败统一 401 `AUTH_CHALLENGE_INVALID`，`challengeState` 区分可重试（不存在/过期/已消费/用途不符）与确定性失败（校验失败/凭证重复），内部原因只进服务端日志。
- PC 扫码登录：`POST /auth/pair/start` 生成 5 分钟票据与 8 位 Base32 用户码；`GET /auth/pair/status/:pairId` 用一次性轮询凭证查询，批准后同事务消费票据并签发会话；手机 `inspect`/`approve`/`deny` 需成员会话，`approve` 绑定二维码 secret、用户码与 `device_approve` 挑战并要求 UV；二维码 secret 只在 URL fragment，响应 `no-store`。
- 登录成功创建新会话令牌（防固定）；恢复码一次性（26 位 Base32 + Argon2id 哈希，历史 SHA-256 码兼容并按迁移过期），使用后吊销该用户全部旧会话并签发新会话；改密吊销其他会话并轮换当前令牌。会话可列举、按设备吊销；PWA 存储隔离下 401 → 一键重登。
- CSRF：SameSite=Lax + 非 GET 校验 Origin/`Sec-Fetch-Site` + 写端点只接受 JSON；SSE 同源携带 Cookie。

### 4.2 幂等与并发

- `Idempotency-Key` 用于创建类、库存类、结构应用、邀请接受、上传完成、导出、模型库工作台与环境级写操作等；作用域 `(familyId, userId, endpoint, key)`，保留 24h；同键同体重放首次响应，同键异体 409。必填端点表见[数据与接口契约](../implementation/data-and-api.md) §7.17。
- 可变资源返回 `version` 与 `ETag: W/"<version>"`；`PUT/PATCH/DELETE` 需 `If-Match`，缺失 428、不匹配 409（含 `current`/`currentVersion`）；不做自动合并。
- 库存等强一致操作在事务内行锁 + 版本；冲突返回当前值；结构 apply 幂等键优先于版本校验。

### 4.3 分页、缓存与读一致性

- 游标分页 `(排序键, id)`；`limit` 默认 20、最大 100（搜索 ≤50）；统一 `{items,nextCursor,hasMore}`，管理台/通知可带 `total`（仅展示）。
- `GET /cabinets/:id/scene`、`/locations/tree`、`/items`、`/items/:id`、`/notify/notifications` 支持 `If-None-Match` → 304；业务读 `Cache-Control: private, no-cache`。
- 离线只读由 Service Worker 缓存最近成功读响应；登出/换家庭清理缓存。

### 4.4 上传

- 服务端流式上传（本地磁盘 + `MediaStore`，ADR-105）：`POST /media/uploads` 创建会话 → `PUT .../content` 流式写过程文件 → `POST .../complete`（幂等）校验哈希并登记引用；重复内容秒传。
- 图片完成即入队 `media.thumbnail` 生成展示图（1600w）与缩略图（400w）；GLB/OBJ/USDZ/PLY 与扫描参考当前拒绝（415）。
- 分片/断点续传与 S3 预签名为 P1 边界；DTO 以 `mode` 预留。

### 4.5 SSE

- 仅 `GET /jobs/:id/events`：事件 `progress/done/error`，心跳 `: ping` 15s，事件 id 为 `job_events.seq`，支持 `Last-Event-ID` 续传（保留 24h）；终态关闭连接；不支持 SSE 时轮询 `GET /jobs/:id`。
- SSE 只承载任务/导出/模型进度（ADR-147）；业务数据失效用 ETag/版本 + 窗口聚焦重取，不做失效推送。客户端渲染任务领取没有 SSE 端点，由空闲客户端 1.5 秒轮询 `POST /render-jobs/claim`。

### 4.6 条码商品、商品图与模型建议

- `GET /catalog/resolve?barcode=`：扫码弹窗打开时调用一次，返回 `{barcode, format, status(hit|miss|unavailable), product?, fallback, message}`；一次逻辑查询最多 2 次 HTTP 尝试（首次 + 仅网络/超时/5xx 自动重试 1 次；429/4xx 不重试）。命中家庭商品、系统商品或有效正缓存时 0 次外呼；正缓存图片 URL 缺失或超过约 24 小时时，在同一次逻辑查询内调用 ShowAPI，成功整条覆盖商品字段与图片 URL，失败保留旧字段、无图。失败不提供再次查询，只保留手动生成与重扫。
- `POST /catalog/barcode/prepare`：入参 `{barcode}`，返回 `{barcode, imageFileId, width, height, warning}`；只读永久缓存并下载商品图，不调用 ShowAPI。图片 URL 缺失、过期或下载失败时 `imageFileId`/`width`/`height` 为 `null`、`warning` 为可读原因，不阻塞 AddItem；源图 URL 不暴露给客户端。商品图作为物品照片最后一张，计入 10 张上限，可删除。
- `DELETE /catalog/third-party-products/:id`：admin + `If-Match` + 审计，仅允许 `scope='third_party_cache'`，返回 204；删除正缓存行与条码映射并清理对应负缓存，下一次查询重新请求 ShowAPI，已创建物品与家庭商品不受影响；不提供第三方目录编辑。
- `POST /ai/model-suggestion`：入参为最终草稿的名称/分类/标签，返回 `suggestion: {modelId, modelName, revisionDigest, confidence, reason}` 或 `null` 及稳定 reason；失败按 AI 契约返回 Problem（不 200 降级），不阻塞物品保存。模型建议由独立端点/DTO 承载，`RecognizedDraft` 不再承载恒为 `null` 的模型建议字段。
- 模型建议只用于 AI 新建路径（拍照/条码 AI 草稿）：返回的 `code` 由服务端映射并校验可见、已发布、当前 revision 与置信度 ≥0.6；默认预选后由保存成功阶段 best-effort 绑定，失败不回滚物品；手动新建不自动选模型。

### 4.7 媒体与模型资产分发

- DTO 中的图片/模型资产地址由服务端生成：配置 `CDN_BASE_URL` 时指向 CDN 能力 URL（`/api/v1/cdn/media/:fileId/content`、`/api/v1/cdn/model-assets/:sha256`），空值时回落同源私有路由（`/api/v1/media/:fileId/content`、`/api/v1/model-assets/:sha256`）。客户端不拼接基址。
- 公开能力 URL 无会话鉴权，也不按家庭过滤；UUID / `sha256` 即读取权限，不提供签名或过期时间，不目录列举。响应 `Cache-Control: public, max-age=31536000, immutable`、内容摘要弱 ETag、CORS `*`（无凭据）、`Cross-Origin-Resource-Policy: cross-origin` 与 `nosniff`。
- 公开媒体路由只服务展示类图片，`reference_source`、`import_csv`、`export_archive` 等私有用途返回 404；公开模型资产路由按 `sha256` 读取已提交内容寻址资产，拒绝 `export_archive` 与 `import_csv`，不按家庭或模型可见性过滤。私有路由保留会话与家庭/可见性校验：未认证 401，跨家庭或不可见 404；导出归档只使用私有 URL。
- 删除后源站立即 404；CDN 边缘可能保留至 TTL，`ops cdn refresh` 提供按 URL 失效能力。URL 泄露即内容可读，这是公开分发的明确边界。

## 5. 错误模型与降级

- RFC 9457 `application/problem+json`：稳定 `code` + 中文 `detail` + `requestId` + 可选扩展（`errors[]`、`current`、`remaining`、`fallback`、`retryAfter`）。前端只按 `code` 映射文案。
- 完整错误码注册表（含子码、HTTP、detail 模板、前端 key）见[数据与接口契约](../implementation/data-and-api.md) §8；未注册码不得上线。
- 降级契约：
  - AI：部署/家庭关闭、成员未授予、配额耗尽、Provider 失败、超时或输出非法均返回明确错误（分别按 `AI_UNAVAILABLE`、`FORBIDDEN`、`QUOTA_EXCEEDED`、`RATE_LIMITED` 等已注册码表达）；不得用 200 空结果、旧缓存或 `fallback` 字段伪装成功。用户可以在错误后主动选择手动填写或关键词检索，并明确标记已退出 AI。
  - 商品目录：第三方不可用返回 `status=unavailable` + `fallback=manual` 的结构化降级，录入页明确显示数据源不可用；同一次逻辑查询失败后不再查询，不把人工输入伪装成目录命中；商品图下载失败只返回 warning。
  - 模型库：目录与 manifest 只返回当前 revision 与内容寻址资产；内容不可用时返回稳定不可用状态（`resolvedStatus=unavailable`），不静默替换其他 revision、占位或近似模型。模型库的写命令（发布、提升、删除、导入、RuntimeProfile cutover）fail-closed，失败保持原状态。
- 错误响应不泄露跨家庭存在性、内部堆栈、供应商原文。

## 6. 版本、限流与兼容

| 项 | 约定 |
|----|------|
| 版本 | URL `/api/v1`；新增字段/端点向后兼容；破坏性变更升版本并保留旧版 ≥6 个月；废弃端点返回 `Deprecation`/`Sunset` |
| 契约同步 | `packages/shared` schema 生成 OpenAPI 3.1 与客户端类型；请求严格、响应宽松；契约测试防漂移 |
| 前端兼容 | PWA 与 API 同仓发布；发布窗口内当前与前一个客户端版本可用；Service Worker 更新提示 |
| 限流 | 认证入口路由 10 次/分钟（来源 IP；注册、Passkey、密码、邀请接受）、恢复码 5 次/小时、账号安全写 5–10 次/分钟；数据库失败计数窗口 900s，账号锁定按 2 的幂退避。搜索 30 次/分钟；AI 找物 10 次/分钟；条码查询 30 次/分钟/家庭（每次扫码弹窗 1 次逻辑查询、最多 2 次 HTTP 尝试）；结构校验/应用 30/10 次/分钟；上传会话创建 30 次/分钟/主体且并发 3/家庭；导出 3 次/小时 |
| AI/存储配额 | 识别/找物/语音默认 300 次/月/家庭；模型建议并入 `add_item` 配额、不新增能力；模型生成独立配额；单家庭媒体默认 20GB；超限 429 `QUOTA_EXCEEDED` 带 `Retry-After`，不自动切换到另一种成功语义 |

## 7. 端到端不变量

1. 同一请求重复提交不产生重复副作用；版本化写必须携带 `If-Match`。
2. 错误响应含 `requestId` 且不泄露跨家庭存在性。
3. 集合响应统一 `items/nextCursor/hasMore`；DTO 与错误码对三端一致。
4. 容量只展示：任何写路径都不返回容量错误（ADR-131）。
5. 异步任务不占 HTTP 生命周期；进度可查询、可取消；长任务不在请求内执行。
6. 扫码弹窗一次逻辑查询最多 2 次 HTTP 尝试，AddItem 与商品图准备不调用 ShowAPI；第三方目录删除只作用于 `third_party_cache` 并写审计。
7. 展示类图片与模型资产的公开能力 URL 只返回允许公开的内容；私有路由、导出归档与未授权访问的 401/404 语义不变。

## 8. 备选与取舍

| 主题 | 当前选择 | 理由 | 重访条件 |
|------|----------|------|----------|
| 接口风格 | REST/JSON + SSE（ADR-116） | 资源清晰、HTTP 缓存/ETag 直接可用、Zod 可生成契约 | 查询组合显著复杂时评估聚合层 |
| 写入口 | 子资源动作端点（move/take/borrow…）+ 通用 PATCH | 语义明确、易审计；避免把业务命令塞进大 DTO | 出现大量相近动作时评估命令端点 |
| 冲突 | 409 + `current`（ADR-108） | 客户端单一冲突路径；不改 RFC 语义 | 引入标准缓存代理链时评估 412 |
| 上传 | 服务端流式 + MediaStore（ADR-105） | 单机简单、无对象存储依赖 | 切换 S3/多机时启用预签名 |
| 分页 | 游标 `(排序键,id)` | 深分页稳定、适合无限滚动 | 需要任意跳页时补带 `total` 的跳页端点 |
| 实时 | SSE 仅任务进度（ADR-147） | 单向进度够用、实现简单 | 出现实时协同需求 |

## 9. 边界与扩展点

> 以下为能力边界与扩展触发条件，不进入当前实现依据；重访条件见[架构决策](../decisions.md)。

| # | 问题 | 影响 |
|---|------|------|
| Q1 | 管理台表格跳页 vs 游标（大数据量时是否补 offset 端点） | 查询与索引 |
| Q2 | SSE 在宿主 Caddy 的 `flush_interval`/超时实测参数与连接上限 | 进度可靠性 |
| Q3 | 未来 API 令牌（第三方集成）与 Cookie 会话并存的授权模型 | 安全与端点权限 |
| Q4 | 契约版本协商（是否需要 `/meta/contract` 暴露客户端最小版本） | 三端共用 Core 的兼容发布 |

## 10. 交叉引用

- 全量端点/DTO/错误码/上传/SSE 契约：[数据与接口契约](../implementation/data-and-api.md)
- 模型库端点、事务、发行链与 Profile 切换：[模型库实现级详细设计](../implementation/model-library.md)
- 表、事务与锁：[持久化](./persistence.md)、[后端实现](../implementation/backend.md) §6
- 认证、会话与权限：[认证与安全](./auth-and-security.md)
- 任务、Run 与 SSE：[任务与事件](./jobs-and-events.md)
- 检索与 AI 契约：[检索与 AI](./search-and-ai.md)、[模型与 AI](../implementation/model-and-ai.md)
- 媒体与模型：[媒体与模型](./media-and-models.md)
- 失败模式：[失败用例](./edge-cases-and-failures.md)
