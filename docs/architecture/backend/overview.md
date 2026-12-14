# 后端总览（Backend Overview）

> 归位 GUIWEI 服务端的整体设计：职责边界、运行时与进程模型、八个领域模块、依赖规则、请求生命周期、异步任务、配置与启动停机、横切关注点、备选取舍与演进条件。
>
> 上游依据：[需求分析](../requirements-analysis.md)（编号 FR / DR / NFR / C / A / OQ）、[系统架构](../system-architecture.md)、[架构决策](../decisions.md)。B/S 职责边界见 [B/S 架构](../browser-server-architecture.md)，系统级备选见 [备选方案与取舍](../alternatives-and-tradeoffs.md)，AI 运行模型见 [AI Harness](./ai-harness.md)。
>
> 本文只写当前有效的设计，不记录进度、轮次或版本差异。
>
> 实现契约：工程结构、service/UoW、Worker/配置/迁移以[后端实现](../implementation/backend.md) 为准；表/端点/错误码以[数据与接口契约](../implementation/data-and-api.md) 为准。

## 1. 目的与范围

| 本文负责 | 本文不负责（见） |
|----------|------------------|
| 服务端职责边界、运行单元与进程模型 | 浏览器职责与 PWA 能力边界（[B/S 架构](../browser-server-architecture.md)） |
| 八个领域模块的划分、依赖规则、共享契约位置 | 实体、状态机与不变量（[domain-model.md](./domain-model.md)） |
| HTTP 请求生命周期、异步任务边界与横切关注点 | 表结构、索引、事务与迁移（[persistence.md](./persistence.md)） |
| 配置、启动、迁移、健康检查、优雅停机 | 端点清单与 DTO 契约（[api.md](./api.md)） |
| 备选方案取舍与演进触发条件 | 认证、任务、检索、媒体、库存等专题细节（同目录专题文档） |

**需求追溯**：承接 FR-101/103（会话与设备）、FR-104（角色权限）、FR-1002（后台任务）、FR-1104（健康检查/任务看板）、NFR-101/102（API 时延口径）、NFR-201/203（可用性与恢复）、C-02/C-03/C-05/C-14/C-15。

**规模约束**：单家庭、2 人使用、单 VPS、单 PostgreSQL、API + 单 Worker。架构优先可维护、可排查、可恢复，不按通用平台设计。

**三端一致性前提**（AGENTS.md §4.1）：iPhone / iPad / PC 共用同一套客户端 Core；业务规则（库存扣减、容量校验、状态迁移、位置与路径计算）的权威在服务端。客户端 Core 是共享纯函数实现的确定性副本。

## 2. 术语

| 术语 | 含义 |
|------|------|
| 家庭上下文（family context） | 请求内解析出的 `family_id` + 当前成员角色；所有业务读写必须携带 |
| 模块（module） | 一个领域边界：拥有自己的表与 service，对外只暴露 service 接口 |
| 任务（job） | 由 API 提交、Worker 执行的有状态异步工作单元；状态存于 PostgreSQL |
| 运行（run） | AI Harness 的生产执行单元；有状态、检查点、可暂停等人工 |
| 运行步骤（run_step） | Run 内一次模型/工具/人工步骤的轻量记录，用于排查与简单回放 |
| 幂等键（idempotency key） | 客户端生成的一次性请求标识；重放返回首次结果而不是重复执行 |
| 乐观锁（optimistic lock） | 实体 `version` + `If-Match`；过期写入返回冲突，不覆盖他人修改 |
| 件位（capacity unit） | 容量展示单位：只用于展示占用估算，不构成写入限制 |
| 待归位（inbox） | 没有「已放置祖先」的物品/容器；由位置派生，不是独立状态 |
| 确定性副本 | 浏览器用共享纯函数预先计算的格位/布局/容量结果；服务端结果才是权威 |
| 模型库（model library） | 模型身份、revision、生产工作台、当前发布指针、目录读投影与系统模型发行链的领域边界；系统与家庭由 `scope` 属性区分 |
| RuntimeProfile | 运行时内容格式、编译与渲染契约的版本标识；环境只有一个当前值 |
| BFF | 后端聚合层；本项目不设独立 BFF，聚合端点由 API 进程直接提供 |

## 3. 需求与约束 → 后端设计选择

| # | 需求 / 约束 | 对后端的要求 | 设计选择 |
|---|-------------|--------------|----------|
| D1 | 单家庭自托管、单 VPS、低运维（C-02、A-01） | 组件数量与故障面最小，部署可重复 | 模块化单体 + 单 PostgreSQL + Docker Compose；`api` / `worker` 两个进程同一代码库 |
| D2 | 家庭共享、角色最小权限（FR-104、FR-105） | 每个请求可判定身份、家庭、角色；可吊销 | 服务端会话 + 家庭上下文 + 路由/服务/数据三层授权 |
| D3 | 多人并发写需冲突提示（C-05） | 服务端版本权威，冲突可读 | `version` + `If-Match` 乐观锁；库存等强一致计数用行锁兜底 |
| D4 | 离线只读（C-06） | 不实现离线写与合并 | 服务端唯一真源；写接口要求在线；读接口 ETag/304 供缓存 |
| D5 | 长耗时/易失败任务（FR-802、FR-1002） | 不能占用 HTTP 生命周期；可重试、可查、可回放 | PostgreSQL `jobs` 表 + 单 Worker + SSE 进度；AI 生产用 `runs` + `run_steps` |
| D6 | 数据完整性优先（NFR-204、FR-203） | 事务、约束、可恢复 | PG 事务 + CHECK/唯一约束 + 生命周期动作 + 审计；模型库按引用守卫硬删除；不引入 outbox/lease |
| D7 | 自托管、备份可恢复（NFR-203、A-10） | 数据与文件可整体备份到异地；恢复链路单一、可演练 | OSS 全量备份（DB + 媒体），每日 + 部署前各一次、保留 30 天、季度隔离演练；RPO ≤24h / RTO ≤4h；任务/会话/审计同库 |
| D8 | 照片/参考源/Clay 内容可迁移（FR-901、FR-903） | 存储可替换；展示类图片与模型资产按能力 URL 分发，私有读取仍需鉴权 | 本地磁盘 + `MediaStore` 抽象，内容寻址；公开 CDN 能力 URL 与私有路由并存 |
| D9 | AI 服务端、默认开启、可切供应商（C-09） | 密钥不落前端；失败不阻塞主流程 | `packages/harness` + `ai` 网关 + DeepSeek 主路由/MiMo 回退 + 配额/熔断/降级 |
| D10 | 中文找物、AI 关闭仍可搜（FR-701、FR-702） | 检索不依赖外部组件；可重建 | PG 全文 + `pg_trgm`（向量可选）；索引异步物化 |
| D11 | 商品条码目录 ShowAPI 66-22 + 管理台只读/硬删除（FR-601～604、C-08） | 外部依赖可失败、可缓存、可关闭；正缓存永久、未收录负缓存 7 天 | `catalog` 适配器 + 本地目录表 + 家庭自建优先；扫码弹窗一次逻辑查询，AddItem 不再外呼；第三方目录只读，删除要求 admin + `If-Match` + 审计 |
| D12 | 开放家庭物品模型平台与 21 个 canonical 模型回归基线（C-10、FR-902） | 模型可生产、可参数化、可审查 | 受限 Clay TSX Source → IR v2 + 15 类基础形状 + `@guiwei/clay-render` 五视图 + AI 6 阶段生成与评价证据；模型库拥有模型身份、revision、生产工作台、审核、当前发布指针、目录与系统模型发行链；生成、评价、渲染与编译是外部端口 |
| D13 | 单人 + AI 协作、类型一致（C-15、NFR-401） | 契约单一来源，减少联调漂移 | TypeScript 全栈 + Zod 共享 schema + OpenAPI 生成；pnpm monorepo |
| D14 | 禁止无需求支撑的组件（C-14） | 每个基础设施组件必须可追溯到需求 | 当前不默认引入 Redis、对象存储、独立搜索引擎、消息中间件、outbox/lease |

## 4. 运行时与进程模型

### 4.1 部署单元

公网环境为容器化单机，应用栈基线为 api、worker 与 postgres；renderer 由可选 override 启用：

| 单元 | 形态 | 职责 | 有状态 |
|------|------|------|--------|
| `api` | 容器 | HTTP/SSE、鉴权、校验、业务规则、事务、任务入队；发布宿主回环 `127.0.0.1:3000` | 否（状态在 PG） |
| `worker` | 容器 | 单进程轮询 `jobs`，执行模型/AI/索引/导出/提醒/清理，内置定时器 | 否（状态在 PG） |
| `renderer`（可选 override） | 独立容器（Playwright WebKit） | 五视图渲染与模型派生资产；内存上限 1G，不与 api/worker 合并 | 否 |
| `postgres` | 容器 + 命名卷 | 业务数据、会话、任务、Run、审计、检索索引 | **是** |
| 主机目录 | `/srv/example-prod/{ops,site,data,secrets}` | `site`：不可变站点版本目录与 `current`/`previous`；`data`：内容寻址文件（照片、参考源、缩略图、导出产物）；`secrets`：root-only 凭据 | **是** |

- **单实例单机**是当前默认；`api` 与 `worker` 分离但共享代码库与数据库。部署时迁移由 `ops deploy` 串行执行（咨询锁、expand/contract），成功后才替换容器。
- **renderer 独立**：浏览器渲染不可信输入、内存波动大，独立容器隔离故障与资源；渲染失败只影响模型任务，不影响 API。
- **不设独立 scheduler 进程**：定时任务由 Worker 内置定时器触发；单 Worker 无需调度锁。
- **不设 outbox/lease/heartbeat**：业务事务内直接写 `jobs`；Worker 单并发执行；启动把遗留 `running` 重置 `queued`。`jobs` 物理实现为自研 PostgreSQL 表轮询 + `SELECT ... FOR UPDATE SKIP LOCKED`。
- 不设独立 BFF、消息中间件；服务器 ops 的宿主 Caddy 只做入口传输层职责，不在本栈内。基础栈为 api/worker/postgres，需要渲染时叠加 renderer override。

### 4.2 为什么需要 Worker（FR-1002、FR-802、NFR-201）

| 任务类别 | 典型耗时 | 若同步处理的风险 | 结论 |
|----------|----------|------------------|------|
| 模型生成/参考生成/自检 | 质量优先，首次预览尽早提供，完整检查可持续数分钟 | 请求超时、连接占用、失败不可重试 | 异步任务 + Run + SSE；统一时间与调用上限 |
| AI 添加/补全/找物 | 1–15s，依赖外部 | 阻塞其他请求、外部故障放大 | 同步短超时；失败降级 |
| 收纳建议 | 秒级到数十秒 | 占用 HTTP、无法重试 | 异步任务 + SSE |
| 照片重编码与缩略图 | 每张数百 ms，可批量 | CPU 占满事件循环，API 时延超标 | 异步任务 |
| 搜索索引与向量生成 | 每次写后数十 ms，可重建 | 写路径变长、失败无法补做 | 事务内写 job + Worker |
| 全量导出 / 清理 | 分钟级、占 IO | 请求超时、单点故障 | Worker 任务 |
| 提醒派生（低库存/临期/待归位） | 秒级，周期性 | 请求内计算重复且不可控 | Worker 定时器 + 查询派生 |

**边界**：HTTP 请求内只做「单模块事务 + 一次任务入队」；超过约 2s 的 CPU 或外部调用一律任务化。API 进程禁止执行同步模型编译/渲染、文件解析或大图批量重编码；渲染在 `renderer` 容器、其余重任务在 Worker。

### 4.3 并发与连接预算

| 资源 | 预算 | 约束理由 |
|------|------|----------|
| PG 连接 | `api` 10、`worker` 5；`max_connections=100` | 远低于上限，为备份/迁移留余量 |
| Worker 并发 | 1 个 job | 2 人规模足够；避免任务互相争抢 |
| SSE 长连接 | 每 `api` 进程 ≤64，心跳 15s | 单家庭 ≤10 设备；入口（服务器 ops 的宿主 Caddy）对该路径关闭响应超时 |
| 上传 | 照片/CSV 以流式写盘；模型发行物整包在 API 内解包校验并暂存，峰值内存受容器上限约束；媒体单文件上限由 `UPLOAD_MAX_BYTES` 决定（默认 100MiB） | PWA 前台/管理台完成上传 |
| JSON 体积 | 请求体不设应用层上限 | 结构 JSON 由领域 schema 校验尺寸/行列规则 |
| 图片/模型处理 | `worker` 内并发 ≤2，`sharp` 线程池受限 | 避免 CPU/内存挤占 API |

### 4.4 进程边界与禁止事项

- **只有 `api` 接受外部请求**；`worker` 不监听端口、不接收用户流量。
- `worker` 执行任务时必须调用模块 service，**禁止绕过模块直接写业务表**；任务只能写自己的任务状态与 Run 记录。
- `ops deploy` 串行执行迁移（咨询锁）；迁移应用到目标版本并通过健康检查后，新的 `app` 容器才对外服务。
- 所有进程使用同一份 `packages/shared` 契约；不允许进程内存在第二套 schema。
- AI 流程由 `packages/harness` 承载；领域模块只提供 tools 与业务数据，不实现 Harness。

## 5. 模块划分与依赖规则

### 5.1 八个领域模块

| 模块 | 职责 | 拥有的数据 | 禁止事项 |
|------|------|------------|----------|
| 家庭与权限 | 认证、Passkey/密码/恢复码、手机扫码登录、会话与设备、家庭/成员/角色、邀请、偏好、AI 可用性 | `users` `passkeys` `password_credentials` `recovery_codes` `sessions` `families` `family_members` `invitations` `user_preferences` | 写空间/物品数据 |
| 空间与摆放 | 房间、柜子、结构 JSON、格位物化、结构编辑编排、位置树 | `rooms` `cabinets` `cabinet_structure_revisions` `cells` | 直接改物品/库存表 |
| 物品/容器/库存 | 物品、集合、容器、移动、待归位/回收站、照片关联、借还、库存/批次/流水、低库存/临期派生 | `items` `item_moves` `item_photos` `categories` `tags` `containers` `item_inventory` `inventory_lots` `stock_logs` `reminders` `notifications` | 直接改模型正文/文件 |
| 商品目录 | 家庭商品、条码解析、ShowAPI 66-22 适配、永久正缓存与 7 天负缓存、商品图准备、第三方目录只读与硬删除 | `catalog_products` `product_barcodes` `catalog_lookup_cache` | 创建物品（只返回预填建议）；编辑第三方目录 |
| 模型与媒体 | 模型库（模型身份、revision、生产工作台、当前发布指针、目录读投影、系统模型发行链、RuntimeProfile）、模型管线编排、文件上传、MediaStore 与 GC | 模型、revision、工作台与库状态数据；文件、引用与上传会话 | 绕过模型库命令直接发布或删除模型；实现生成、评价、渲染与编译内核 |
| 检索 | 索引物化、关键词/混合检索、建议词、找物评测 | `item_search_index` | 写 `items` 或跨模块 JOIN |
| AI/Harness | Harness 内核、AI 网关、Provider 路由、配额/成本、Prompt/Schema 注册表、工具协议 | `ai_usage` `ai_quotas`（Run/Session 表由 Harness 管理） | 直接改业务数据（只产建议/草稿） |
| 管理运维 | 管理台聚合读模型、批量操作编排、任务看板、导出、审计查询、数据库优化 | `audit_logs` `export_jobs` | 绕过模块 service 直接 SQL；成为第二真相 |

> `jobs`、`runs`、`run_steps`、`model_sessions`、`tool_artifacts`、`profiles`、`system_memory` 属于 Harness/任务基础设施，不单独算业务模块。

### 5.2 依赖规则

```
家庭与权限 ← 空间与摆放 ← {物品/容器/库存，商品目录}
                        ↘ 模型与媒体 ← 物品（绑定校验与只读引用）
模型与媒体 → 生成/评价/渲染/编译端口（外部内容链）
物品/容器/库存 ⇒ jobs ⇒ {检索, 媒体派生, 提醒}
AI/Harness → {空间, 物品, 库存, 模型与媒体, 检索}（只读/提交任务）
管理运维 → 各模块 service（只读组合 + 授权后写入）
```

| 规则 | 内容 |
|------|------|
| R1 | 模块拥有自己的表与 repository；禁止跨模块直接读写对方表，也禁止跨模块 SQL JOIN |
| R2 | 跨模块只通过对方导出的 service 接口或任务调用 |
| R3 | 同步调用深度 ≤3（API → 模块 A → 模块 B）；更长链路改为异步 |
| R4 | 默认一个数据库事务只落在单个模块内；跨模块原子写必须用显式 UoW 编排（同一事务内调用对方 service，不碰对方表） |
| R5 | 依赖方向按“写编排”计；只读查询可反向调用对方只读 service，但不得跨模块写 |
| R6 | 异步副作用（索引、嵌入、缩略图、通知、导出、AI 生产）统一写 `jobs`，由 Worker 幂等消费；不引入 outbox |
| R7 | 循环依赖用任务或 UoW 编排打破 |
| R8 | 所有模块共享 `packages/shared` 的 Zod schema、错误码与纯函数，不允许私有 DTO 漂移 |

### 5.3 共享契约与共享包

| 位置 | 内容 | 使用方 |
|------|------|--------|
| `packages/shared/domain` | 领域 schema 与 TS 类型 | API、前端、Mock、测试 |
| `packages/shared/cabinet` | 格位生成、key/标签、结构校验 | 空间模块、前端 3D/2D、测试 |
| `packages/shared/placement` | 叠放布局、件位计算、合法性 | 空间/物品、前端预览、3D |
| `packages/shared/inventory` | 单位换算、库存不变量、低库存/临期派生 | 库存、前端、测试 |
| `packages/shared/catalog` | 条码校验、归一化、商品映射 | 商品目录、扫码 UI |
| `packages/shared/api` | 请求/响应 schema、错误码、分页/幂等/SSE 事件 schema | API、前端 DataSource、契约测试 |
| `packages/harness` | Run/Profile/Skill/Context/Tool/Memory 内核 | API/Worker、领域 tools |
| `packages/shared/ai` | AI 能力 schema、工具契约、Prompt/Schema 版本 | Harness、AI 网关、评测 |

**三端与服务端的共享边界**：`packages/shared` 是三端 Core 与服务端唯一的规则来源；三端的领域模型、store、库存处理器、检索匹配、商品目录与设计 token 均消费它，平台差异只存在于客户端 `platform/` 与壳层。

## 6. 请求生命周期

| 步骤 | 动作 | 产出 / 失败处理 |
|------|------|------------------|
| 1 | 服务器 ops 的宿主 Caddy 终止 TLS、应用安全头、传输层粗限流、透传/生成 `X-Request-Id`，转发到 `127.0.0.1:3000` | 超限 429；请求体超限 413 |
| 2 | Fastify 插件：生成 `requestId` 与 traceparent、解析 Cookie、结构化日志上下文 | 日志带 requestId |
| 3 | 会话解析：按 token 哈希查会话，校验过期/吊销/轮换标记 | 401 `AUTH_REQUIRED` |
| 4 | 家庭上下文：取会话的 `active_family_id`，加载成员与角色，校验角色允许该操作 | 403 `FORBIDDEN`；跨家庭资源统一 404 |
| 5 | 输入校验：Zod 校验 path/query/body；体积、Content-Type、枚举白名单 | 422 `VALIDATION_FAILED`（含字段路径） |
| 6 | 业务服务：模块 service 执行领域不变量；单模块事务；跨模块用显式 UoW | 领域错误映射为稳定错误码 |
| 7 | 并发控制：可变实体比对 `version`；库存等写用行锁/原子更新 | 409 `CONFLICT` / `STOCK_CONFLICT` |
| 8 | 副作用：同事务写审计与 `jobs`；事务回滚则副作用全部回滚 | 事务回滚 |
| 9 | 序列化：响应 schema 校验、写入 `ETag`/`version`、`Idempotent-Replayed`、限流头 | 契约漂移在测试期暴露 |
| 10 | 错误映射：异常 → `application/problem+json`（RFC 9457）+ 稳定 `code` + `requestId` | 5xx 记录堆栈，响应不含内部细节 |

**关联与追踪**：`X-Request-Id` 同时写入日志、错误体、审计 `summary` 与任务元数据；异步任务记录提交它的 requestId/familyId/userId。日志字段：`requestId`、`familyId`、`userId`、`action`、`latencyMs`、`status`；不记录 Cookie、token、密码、AI Key、邀请链接与用户内容全文。

**AI 请求**：运行时 AI 经 Harness Profile 在 API 内存执行并写一条 `runs(kind=runtime)` 摘要（不写 `run_steps`）；生产 AI 在事务内写 `jobs` 与 `runs(kind=production, queued)`，Worker 领取后执行并写 `run_steps`；不占用 HTTP 生命周期。

## 7. 配置、启动与停机

### 7.1 配置分层

| 类别 | 示例键 | 来源 | 生效方式 |
|------|--------|------|----------|
| 密钥 | `SESSION_SECRET`、`AI_API_KEY`、`CATALOG_API_KEY` | 环境变量 / 挂载 secret（0600） | 重启生效；不写入镜像与仓库 |
| 运行环境 | `NODE_ENV`、`PUBLIC_ORIGIN`、`DATABASE_URL`、`MEDIA_ROOT`、`CDN_BASE_URL` | 环境变量 | 重启生效 |
| 调参 | `PG_POOL_SIZE`、`SSE_MAX_CONN`、`UPLOAD_MAX_BYTES`、`LOG_LEVEL` | 环境变量 | 重启生效 |
| 功能开关 | `AI_ENABLED`、`CATALOG_ENABLED`、`MODEL_GENERATION_ENABLED`、`EMBEDDING_ENABLED` | 环境变量（部署级） | 重启生效；家庭级设置另行存 `families.settings`；完整注册表见[后端实现](../implementation/backend.md) §9 |
| 家庭级设置 | AI 可用性/成员访问、容量默认值、时区展示 | 数据库（families.settings） | 请求内读取 |
| Profile 工具开关 | 管理端选择启用工具 | 数据库（profile_tool_switches） | 新 Run 生效 |

**优先级**：部署级开关（环境变量）> 家庭级设置 > 成员可用性。AI 的有效可用 = 部署级启用 AND 管理员授予成员可用性；成员无需逐人同意。

### 7.2 启动序列

1. 进程启动 → 读取并校验配置（Zod，缺失/非法立即失败）。
2. 建立 PG 连接池 → 执行 `/readyz` 所需的前置检查（迁移版本、磁盘可写）。
3. `migrate` 一次性任务先执行（咨询锁串行）；迁移完成前 `api`/`worker` 保持未就绪。
4. `api` 开始监听；`worker` 开始领取任务并启动内置定时器。
5. 若配置项声明需要后台补齐（如索引重建），由任务队列执行，不在启动时阻塞。

### 7.3 健康检查与优雅停机

| 端点/行为 | 语义 |
|-----------|------|
| `/healthz` | 存活：进程事件循环正常即可，不检查依赖 |
| `/readyz` | 就绪：PG 可连接、迁移版本匹配、`MEDIA_ROOT` 可写、`jobs` 可访问 |
| SIGTERM（`api`） | 停止接收新连接 → 等待在途请求 ≤30s → 关闭 SSE（发送结束事件）→ 关闭连接池 |
| SIGTERM（`worker`） | 停止领取新任务 → 在途任务最多 ≤60s，超时释放回 `queued` → 关闭连接池 |
| Worker 启动 | 把遗留 `running` job 重置 `queued`；用 runId/step 幂等 |

## 8. 横切关注点

| 关注点 | 规则 |
|--------|------|
| 错误模型 | RFC 9457 `application/problem+json`；稳定 `code` + 中文 `detail`；错误码表见[数据与接口契约](../implementation/data-and-api.md) §8 |
| 幂等 | 结构应用、集合拆分、库存操作、邀请接受、上传完成、导出等写操作支持 `Idempotency-Key`；重放返回首次结果 |
| 版本与并发 | 可变实体返回 `version`；更新要求 `If-Match`；冲突 409 并返回当前版本，前端提示刷新/重试 |
| 审计 | 登录、成员变更、删除/恢复、结构迁移、库存调整、AI 开关、导出写 `audit_logs`；业务请求不可删除审计；模型库管理动作不写领域审计，只留普通运行日志（见[模型库](./model-library.md)） |
| 任务 | 长任务写 `jobs`；AI 生产写 `runs` + `run_steps`；Worker 单并发；启动恢复 |
| 限流 | 入口（服务器 ops 的宿主 Caddy）粗限流 + 应用层按用户/家庭/IP 维度配额 |
| 功能开关 | 部署级环境变量 + 家庭级设置；开关关闭必须返回明确可降级错误，不静默改行为 |
| 可观测 | 结构化日志 + 基本 RED 指标 + 任务/Run 指标；详见 [observability-and-ops.md](./observability-and-ops.md) |
| 脱敏 | 日志不含凭据与用户内容全文；错误信息不泄露其他家庭存在性；公开能力 URL 不写入应用日志与审计；AI 外发前做最小化 |
| 联网搜索 | 只在 AI 添加/补全与生产模型生成/自检开放；结果作为一次性参考，不写系统记忆 |

## 9. 后端不变量与失败策略

| 编号 | 不变量 | 验证方式 |
|------|--------|----------|
| B1 | 每个外部请求有唯一 `requestId`，日志/错误/审计/任务可关联 | 契约测试 + 日志采样检查 |
| B2 | 所有租户数据读写都带家庭作用域；无作用域 repository 查询被类型/测试禁止 | 授权矩阵测试 + 代码审查规则 |
| B3 | 写操作可安全重放：同 `Idempotency-Key` 不产生重复副作用 | 幂等集成测试 |
| B4 | 跨模块变更要么单模块事务、要么显式 UoW、要么任务最终一致；不存在跨模块长事务锁 | 事务边界测试 + 代码评审 |
| B5 | API 进程不执行 >2s 的阻塞任务；长任务全部在 Worker | 任务清单核对 + 超时告警 |
| B6 | 迁移先在旧代码下安全执行（expand-contract），破坏性变更分两次发布 | 迁移测试矩阵 |
| B7 | 错误响应不泄露其他家庭资源是否存在；越权一律 404/403 | 授权矩阵 + 安全测试 |
| B8 | 异步副作用失败不回滚已提交业务数据，但必须可重试/可观测 | 故障注入测试 |
| B9 | AI 只提议工具/草稿，Harness 执行；AI 不可发布/删除/写业务数据；AI 新建物品保存成功后的模型绑定由物品服务执行，服务端校验后 best-effort 生效，失败不回滚物品 | 工具白名单测试 + 代码审查 |
| B10 | 生产 AI 只用 `jobs + runs + run_steps`；不存在第三套生产状态机 | 状态机测试 |

失败策略：外部依赖（AI/商品目录/推送）失败一律降级且不阻塞主流程；数据库/磁盘故障进入显式不可用状态并告警（[edge-cases-and-failures.md](./edge-cases-and-failures.md)）。

## 10. 备选与取舍

| 决策主题 | 当前选择 | 理由 | 替代方案与代价 | 重访条件 |
|----------|----------|------|----------------|----------|
| 架构风格 | 模块化单体（ADR-102） | 单家庭、单机、低运维；模块边界保留拆分可能 | 微服务：部署/一致性/监控成本高 | 多团队/多家庭 SaaS/独立扩缩容 |
| 进程模型 | `api` + 单 Worker；定时器内嵌 | 2 人规模，组件少、部署简单 | 独立 scheduler/多 Worker：隔离更好但多进程与锁 | 并发或隔离需求上升 |
| 任务队列 | PG `jobs` + 单 Worker；无 outbox/lease（ADR-104） | 事务内入队、零额外组件、SQL 可排查 | Redis+BullMQ/outbox+lease：吞吐更高但多组件/机制 | 任务吞吐/多实例消费成为瓶颈 |
| 会话 | DB 会话 + 不透明 Cookie（ADR-106） | 可吊销、可审计、无 Redis | JWT/Redis 会话：吊销/组件成本 | 多实例无共享库 |
| 文件存储 | 本地磁盘 + `MediaStore`（ADR-105） | 单机、无外部依赖、备份随主机 | S3/R2：可靠性与 CDN 更好，但多依赖/成本 | 多机/异地容灾/容量不达标 |
| 检索 | PG FTS + `pg_trgm`（+ 可选向量） | 家庭级数据量小，零额外服务 | 独立搜索引擎：召回强但多组件/同步链路 | 数据量跨家庭 SaaS/复杂排序 |
| 实时 | SSE | 只需服务端→客户端进度 | WebSocket：当前无双向实时需求 | 多人实时协同 |
| API 风格 | REST/JSON + OpenAPI（ADR-116） | 资源模型清晰、缓存/ETag 直接可用 | GraphQL：复杂度与缓存成本高 | 客户端形态增多、查询爆炸 |
| 多租户 | `family_id` + 应用层授权；RLS 预留（ADR-118） | 单家庭优先；RLS 成本高于收益 | 当前引入 RLS/无 family_id：安全或迁移成本 | 第二家庭/对外 SaaS/安全评审 |
| AI 流程 | `packages/harness` + `ai` 网关 + 领域 tools | 流程统一、领域边界清晰、DSH 兼容 | `ai` 内含 Harness/第三方框架：耦合或受限 | 工具目录/Provider 需求变化 |
| AI 生产状态 | `jobs + runs + run_steps` | 一套执行、一套 AI 生产、轻量步骤 | 保留 `model_jobs` 三套状态：分叉/同步成本 | 出现独立模型任务视图需求 |

## 11. 扩展点与演进路径

| 触发条件 | 演进动作 | 保持不变的契约 |
|----------|----------|----------------|
| 任务积压/调度精度不足 | 引入 Redis 或专用队列；`jobs` 可保留为审计 | 任务输入 schema、SSE 事件、Job DTO |
| 文件量/多机/恢复时间不达标 | 实现 `MediaStore` 的 S3 适配器并迁移文件 | 文件 ID、公开/私有分发边界、内容寻址键 |
| 检索召回/规模不足 | 增加外部索引适配器；PG 继续做事实源 | 搜索 DTO、深链、降级路径 |
| API 与 Worker 争抢资源 | 先给 Worker 独立资源/主机，再考虑拆服务 | 模块 service 接口与任务 schema |
| 多家庭/SaaS | 启用 RLS、租户切换、按家庭限流与配额 | `family_id` 数据模型、授权矩阵 |
| AI 供应商变化 | 只改 Provider 配置与适配器，不改业务模块 | AI 能力契约、工具契约 |
| 模型生产资源增长 | 提高 `renderer` 内存上限或迁移到独立渲染主机；Worker 只编排 | 任务状态机、Clay TSX Source/IR v2、SSE 进度 |
| 文档规模增长 | VitePress 站点独立部署路径 | 知识型文档目录与链接规范 |

## 12. 边界与扩展点

> 以下为能力边界与扩展触发条件，不进入当前实现依据；重访条件见[架构决策](../decisions.md)。

| # | 边界/开放问题 | 关联 |
|---|---------------|------|
| Q1 | Worker 单并发是否需要按任务类型分池（模型类/网络类） | §4.3 并发预算 |
| Q2 | 图片重编码、模型编译等 CPU 任务是否进一步独立容器 | OQ-03、§4.1 |
| Q3 | SSE 连接预算与宿主 Caddy 超时/缓冲配置的实测值 | NFR-101、[api.md](./api.md) §4.4 |
| Q4 | 多家庭切换入口 / RLS 启用时机 | ADR-118 |
| Q5 | 三端 Core 与服务端共享契约的版本同步方式 | NFR-401 |
| Q6 | 联网搜索 Provider/成本/引用保留策略 | AI Harness、[search-and-ai.md](./search-and-ai.md) |
| Q7 | 基础形状库扩展节奏（一次只新增一个形状）与 IR 版本演进 | [model-format.md](./model-format.md) |
| Q8 | 渲染器内存上限与五视图并发度 | §4.1、§4.3 |
| Q9 | 文档站与 PWA 站点版本随 release 一同切换的边界 | [observability-and-ops.md](./observability-and-ops.md) §5 |

## 13. 交叉引用

- 领域实体、状态机、不变量： [domain-model.md](./domain-model.md)
- 表结构、索引、事务、迁移、RLS 结论、备份： [persistence.md](./persistence.md)
- 端点、DTO、幂等/分页/上传/SSE 契约： [api.md](./api.md)
- 认证与会话、角色矩阵、威胁模型： [auth-and-security.md](./auth-and-security.md)
- 任务队列、重试、调度、SSE： [jobs-and-events.md](./jobs-and-events.md)
- 检索管线、AI 网关、评测与降级： [search-and-ai.md](./search-and-ai.md)
- AI 运行模型、Profile/Tool/Context： [ai-harness.md](./ai-harness.md)
- 文件上传、参考源、模型任务： [media-and-models.md](./media-and-models.md)
- 模型库、系统总览、格式、生成、评价与管理：[模型库](./model-library.md)、[模型系统](./model-system.md)、[model-format.md](./model-format.md)、[model-generation.md](./model-generation.md)、[model-evaluation.md](./model-evaluation.md)、[model-management.md](./model-management.md)
- 库存、批次、流水、商品目录： [inventory-and-catalog.md](./inventory-and-catalog.md)
- 结构生成、叠放布局、容量、结构迁移： [placement-and-capacity.md](./placement-and-capacity.md)
- 日志指标、SLO、构建发布、备份恢复、runbook： [observability-and-ops.md](./observability-and-ops.md)
- 测试金字塔与门禁： [testing-and-quality.md](./testing-and-quality.md)
- 失败模式目录与降级策略： [edge-cases-and-failures.md](./edge-cases-and-failures.md)
