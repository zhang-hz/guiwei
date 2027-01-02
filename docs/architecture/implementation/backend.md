# 后端实现级设计

本文回答归位 GUIWEI 的服务端如何被组织成可编码实现：有哪些运行单元与领域模块、请求与异步任务如何穿过它们、跨模块写入如何保持原子、模型生成如何由 Worker 与 Harness 执行，以及发布、备份与恢复为什么必须在应用进程之外完成。它位于实现级设计层，向上承接[后端总览](../backend/overview.md)、[任务与事件](../backend/jobs-and-events.md)与[模型生成](../backend/model-generation.md)，向下把[数据与接口契约](./data-and-api.md)中的表、端点与状态落成模块、事务与任务编排；模型与 AI 的模块职责入口见[模型与 AI](./model-and-ai.md)，运维入口见[运维与交付](../operations/README.md)。

> 权威层级：需求与后端验收（[需求分析](../requirements-analysis.md)、[后端开发需求](../backend/requirements.md)）> 架构知识（[后端总览](../backend/overview.md) 等）> 实现契约（[数据与接口契约](./data-and-api.md)、本文件）。本文不复制 DDL、端点 schema 与错误码；这些以数据与接口契约为唯一详细来源。宿主发布、备份与恢复命令以[运维与交付](../operations/README.md)为唯一入口。

---

## 1. 目的与范围

| 本文件负责 | 本文件不负责（见） |
|------------|-------------------|
| 运行单元与进程模型、monorepo 工程结构、模块目录与依赖规则 | 表列/约束/索引（[生成字典](../backend/schema.generated.md)与迁移文件） |
| 8 个领域模块的 service 接口（方法/入参/出参/前置/错误/事务与幂等） | 端点路径与 Zod schema（[数据与接口契约](./data-and-api.md) §7） |
| UoW 跨模块编排契约、事务边界表、锁顺序与语句超时 | 概念级领域语义（[领域模型](../backend/domain-model.md)） |
| Worker 领取/执行/重试/超时/取消/死信/恢复、任务 handler 表 | 前端数据层（[前端实现](./frontend.md)） |
| jobs/runs/run_steps 运行模型、运行时 Run 摘要、人工闸门 | 模型生产内容与评价规则（[模型生成](../backend/model-generation.md)、[模型评价](../backend/model-evaluation.md)） |
| 配置注册表、迁移清单与种子、离线数据管理 CLI | 宿主发布/回滚/备份/恢复实现（[宿主 ops 实现](./host-ops.md)、[部署设计](../operations/deployment-design.md)） |
| 日志/指标/健康检查/优雅停机、测试分层与 BR→验收映射 | 产品需求编号定义（[需求分析](../requirements-analysis.md)） |

**规模约束**：单家庭、2 人使用、单 VPS、单 PostgreSQL、API + 单 Worker、renderer 独立容器。架构优先可维护、可排查、可恢复，不按平台级多租户、多 Worker 或通用任务编排设计。横切边界：业务事实以服务端为唯一权威；容量只展示不裁决；AI 只产草稿与证据，确认与发布由人或独立治理流程完成。

---

## 2. 术语

| 术语 | 含义 |
|------|------|
| 模块（module） | 领域边界：拥有表、repository、service；对外只暴露 service 接口 |
| service | 模块唯一写入口与业务不变量执行处；API 路由与 Worker handler 只调 service |
| repository | 模块内数据访问层，强制接收 `FamilyScope`（`familyId` + `actor` + `role`）；禁止跨模块使用 |
| UoW（Unit of Work） | 跨模块原子写编排器：持有一个 PostgreSQL 事务，向参与模块传递同一 `Tx` 句柄 |
| FamilyScope | 请求上下文：`familyId`、`userId`、`memberId`、`role`、`requestId`、`traceId` |
| job handler | Worker 内按 `jobs.type` 分派的执行函数；必须幂等、可重试、可取消、写产出经 service |
| Run | Harness 执行单元；`kind=runtime` 为摘要行，`kind=production` 有检查点与 `run_steps` |
| 工作内容 | Run 内尚未确认的 Source、Clay Scene IR v2、测量、渲染与评价证据；`drafting` 写成候选 revision，确认后清理 |
| revision | 不可变内容身份 `(model_id, revision)`：Source、IR v2、版本向量与质量证据；绑定与渲染按精确 revision 寻址 |
| 人工闸门 | 内容生产链内部 `runs.waiting_human` 状态；对外闸门动作是模型库的审核、家庭预览确认与发布信任 |
| 离线数据管理 CLI | 应用级数据治理命令（`apps/cli`）：迁移、种子、死信重放、资产重建等；以部署 operator 身份写审计，不提供 Web 入口，也不承载模型库审核、发布、发行或 Profile 切换 |
| 幂等键 | 客户端提供的 `Idempotency-Key`；服务端在事务内记录首次响应 |
| 版本 | 可变聚合 `version`；HTTP `If-Match`；service 条件更新 |

---

## 3. 工程结构与依赖

### 3.1 运行单元与 monorepo 布局

公网与开发环境使用同一套容器化应用栈：`api`、`worker` 与 `postgres`；需要隔离浏览器渲染的部署叠加 `renderer` override。`api` 与 `worker` 是独立容器与独立镜像，共用同一代码库、一个数据库与一套配置；`renderer` 只接收内部渲染请求；宿主 Caddy、入口 TLS 与静态/文档路由由服务器 ops 承载，不在本栈内。

| 单元 | 形态 | 职责 | 有状态 |
|------|------|------|--------|
| `api` | 容器 | HTTP/SSE、鉴权、校验、业务事务、任务入队、运行时 AI；发布宿主回环 `127.0.0.1:3000` | 否（状态在 PostgreSQL） |
| `worker` | 容器 | 单进程领取任务，执行模型/AI/索引/媒体/导出/提醒/清理，内置定时器 | 否（状态在 PostgreSQL） |
| `renderer`（可选 override） | 独立容器（隔离浏览器） | 五视图渲染与模型派生资产；只消费 IR v2 与实例参数 | 否 |
| `postgres` | 容器 + 命名卷 | 业务数据、会话、任务、Run、审计、检索索引 | **是** |
| 宿主目录 | `/srv/example-prod/{ops,site,data,secrets}` | `site` 不可变站点版本与 `current`/`previous`；`data` 内容寻址文件；`secrets` root-only 凭据；`ops` 状态、历史与队列 | **是** |
| 宿主入口 | 服务器 ops 的宿主 Caddy | TLS、HTTP→HTTPS、静态/文档路由、`/api` 与 SSE 反代、安全响应头；不在发布单元内 | 证书与配置不在本仓库 |

- **三个应用镜像**：发布产物包含 api、worker 与 renderer 镜像；renderer 镜像只在启用 compose override 的部署中运行；不存在 CLI 镜像或其它应用镜像。`apps/api`、`apps/worker`、`apps/renderer`、`apps/cli` 是同一仓库中的应用入口，其中 `cli` 由部署 operator 在受控终端执行，不是 Web 入口，也不作为独立运行单元。
- **renderer 隔离**：浏览器渲染不可信输入且内存波动大，独立容器隔离故障与资源；renderer 无数据库、OSS、AI、部署凭据与媒体/宿主目录，内存上限 1 GiB，不发布宿主端口，只在 `internal` 的 `render` 网络接受 worker 请求；渲染失败只影响模型任务，不影响 API。基础栈不启动 renderer，需要渲染时叠加 compose override。
- **不设独立 scheduler**：定时任务由 Worker 内置定时器触发；单 Worker 无需调度锁。
- **业务任务不设 outbox/lease/heartbeat**：业务事务内直接写 `jobs`；Worker 单并发执行；启动时把遗留 `running` 重置 `queued`。客户端渲染的在线租约与任务租约在渲染客户端实现内单独维护，不复用 `jobs` 队列。
- **不设独立 BFF、消息中间件或外部缓存**；宿主 Caddy 只承担入口传输层职责，聚合端点由 API 进程直接提供。

```text
apps/
  api/                     # Fastify 传输层：路由、鉴权、校验、错误映射、SSE、上传接收
    src/server.ts          # 启动、插件装配、优雅停机
    src/plugins/           # requestId、日志、会话、权限、限流、Problem+JSON
    src/routes/<module>.ts # 每模块一个路由注册文件（只调 service，不写 SQL）；auth-pair.ts/clay-render.ts 为独立注册入口
  worker/                  # Worker 进程入口
    src/main.ts            # 轮询循环、内置定时器、优雅停机
    src/handlers/<type>.ts # job handler（按 §7.5 任务表）
  renderer/                # 独立 renderer 服务：IR v2 → 五视图与派生资产
  cli/                     # 应用级数据管理 CLI（migrate/seed/replay/rebuild）
packages/
  shared/                  # 契约与纯函数（data-and-api 的 schema 唯一源）
  backend/                 # 服务端实现包（api 与 worker 共用）
    src/db/                # pg Pool、事务/UoW、迁移加载、健康检查
    src/modules/           # authFamily/ spaces/ items/ catalog/ models/ clay/ media/ search/ ai/ admin/
    src/jobs/              # 任务入队、领取、状态机、job_events
    src/runs/              # Run 创建/状态机/检查点/人工闸门
    src/config.ts          # EnvSchema 解析与配置注册表（§9）
    src/observability/     # logger、metrics、requestId/trace
    src/ops/               # 运维中心只读状态与固定队列投影
    migrations/            # SQL 迁移文件（§10）
    seed/                  # 系统级种子
  harness/                 # AI Harness 内核（Profile/Skill/Tool/RunEngine）
  clay-kit/                # Source 组件、IR 类型、JSX runtime
  clay-compiler/           # Source 白名单、沙箱、IR v2、测量与技术门禁
  clay-render/             # IR → Three.js 场景、实例变换、五视图
  clay-library/            # canonical 配方、黄金五视图与清单
infra/                     # Docker Compose、宿主 ops 脚本与镜像/部署配置
```

- 只有 `apps/api` 面向宿主回环 `127.0.0.1:3000` 提供服务；`apps/worker` 不接用户流量；`apps/renderer` 只监听容器网络内部。
- 迁移文件由 `packages/backend/migrations` 提供，由 `apps/cli migrate` 串行执行；API/Worker 启动前必须确认迁移版本（`/readyz`）。
- 共享类型与枚举只来自 `packages/shared`；服务端不得定义第二套 DTO 或错误码。
- 宿主 `ops` 是仓库外运行的控制面入口（`/usr/local/bin/ops` → `infra/prod/scripts/ops.sh`），应用代码不得导入或调用其内部脚本。

### 3.2 模块目录与所有权

每个领域模块目录固定结构，避免自由发挥：

```text
modules/<module>/
  service.ts        # 对外接口（§4）
  service.impl.ts   # 实现（可拆分 use-case 文件）
  repository.ts     # 只接收 Tx/FamilyScope 的 SQL 访问
  domain.ts         # 纯领域函数（不依赖 pg/fastify）
  events.ts         # 模块内审计动作名、任务 payload 类型
```

| 模块 | 目录 | 拥有的表 | 主要对外 service |
|------|------|----------|------------------|
| 家庭与权限 | `authFamily` | `users` `auth_challenges` `auth_pair_requests` `passkeys` `password_credentials` `recovery_codes` `sessions` `auth_login_attempts` `families` `family_members` `invitations` `user_preferences` | `AuthService` `FamilyService` `PreferencesService` |
| 空间与摆放 | `spaces` | `rooms` `cabinets` `cabinet_structure_revisions` `cells` `containers` | `RoomService` `CabinetService` `StructureService` `ContainerService` `SceneService` |
| 物品/容器/库存 | `items`（含 `inventory`、`notify` 支撑子模块） | `items` `item_photos` `item_moves` `item_events` `categories` `tags` `item_tags` `borrow_records` `item_inventory` `item_lots` `stock_logs` `item_favorites` `reminders` `notifications` | `ItemService` `PhotoService` `InventoryService` `LotService` `FavoriteService` |
| 商品目录 | `catalog` | `catalog_products` `product_barcodes` `catalog_lookup_cache` | `CatalogQueryService` `FamilyProductService` |
| 模型库 | `models` | `models` `model_revisions` `model_targets` `model_batches` `model_runs` `library_state` | `ModelLibraryCommandService` `ModelCatalogQueryService` `ModelWorkbenchQueryService` `ModelReleaseService` `RuntimeProfileService` |
| 模型内容生产 | `clay` | `clay_render_clients` `clay_render_tasks` `model_sessions` `tool_artifacts` 及内容链内部工作内容/检查点表 | 内容链实现：生成、渲染、评价与 Harness 编排；不写模型身份、目录或当前指针 |
| 媒体 | `media` | `files` `file_refs` `upload_sessions` `upload_parts` `admin_import_uploads` | `MediaService` |
| 标签与码 | `labels` | `code_namespaces` `codes` `code_bindings` `label_templates` `label_prints` | `CodeService` `TemplateService` `PrintService` `RenderService`；渲染实现位于 `labels/render/` 并经 `LabelRendererPort` 注入 |
| 检索 | `search` | `item_search_index` | `SearchService` `IndexService` |
| AI/Harness | `ai` | `ai_usage` `ai_quotas` `ai_cache` `model_sessions` `tool_artifacts` `system_memory` `profiles` `profile_tool_switches` | `AiCapabilityService` `UsageService` `HarnessAdapter` |
| 管理运维 | `admin`（含 `home` 只读聚合子模块） | `audit_logs` `export_jobs` | `AdminQueryService` `BulkService` `ExportService` `AuditService` `OpsService` |

> `jobs` / `runs` / `run_steps` / `job_events` 属于任务与 AI 运行基础设施（`packages/backend/src/jobs`、`src/runs`），不归属业务模块；业务模块只使用其 service。`inventory`、`notify`、`home` 是实现层支撑子模块，分别只服务物品库存、提醒通知与只读聚合，不构成新的领域边界。

### 3.3 依赖注入与依赖规则

- 组合根：`apps/api/src/server.ts` 与 `apps/worker/src/main.ts` 各自构建一次容器（`createContainer(config)`），把配置、Pool、logger、Harness、service 单例注入；模块不自行 new Pool 或读 `process.env`。`apps/renderer` 只装配渲染服务与媒体写入，不装配业务模块。
- 模块导出接口类型（§4）；实现类不跨模块导入。允许的跨模块依赖方向：

```text
authFamily ← spaces ← {items, catalog}
                 ↘ items ← catalog（条码快照只读）
authFamily ← models（身份与家庭谓词只读）；models ← items（绑定端口）、media（资产端口）、jobs（任务端口）
items/渲染消费方 → models（可见性、当前 revision、manifest 只读）
clay（内容链）→ models（候选登记/失败回调）；models → clay（生成、继续、检查、取消端口）
authFamily/spaces/items/catalog/models/search ← ai（工具只读/草稿）
items/spaces/models/clay/search/media ← jobs（异步任务）
全部模块 ← admin（只读聚合/编排/审计）
```

- 禁止：跨模块 SQL/JOIN、跨模块直接用对方 repository、模块内读取其他模块表；由 ESLint 自定义规则 + 代码评审阻断。
- 同步 service 调用深度 ≤3；需要更长链路改用任务；跨模块原子写只允许用 UoW，且参与方必须是对方 service 的 `*.tx` 变体。
- `ai` 模块拥有 Harness 适配与网关；领域模块只注册工具（见[模型与 AI](./model-and-ai.md)）；AI 结果不得直接写业务表。
- `clay` 通过 `clay-compiler`/`clay-render` 端口编译与渲染，通过 `harness` 端口执行生成；不直接调用 Provider，不写模型身份、目录或当前指针。
- `models` 通过内容生产链端口提交生产、继续、检查与取消，通过绑定端口参与家庭预览确认与 Profile cutover，通过媒体资产端口登记 revision 资产引用。

### 3.4 请求生命周期（实现层）

| 步骤 | 实现 |
|------|------|
| 1 | 服务器 ops 的宿主 Caddy 终止 TLS、设置安全响应头并转发到 `127.0.0.1:3000`，生成或透传 `X-Request-Id` |
| 2 | Fastify `onRequest`：生成 `requestId`（ULID）、traceparent、异步上下文（`AsyncLocalStorage`） |
| 3 | 解析 Cookie → `SessionStore.findActive(tokenHash)`；失败 401 `AUTH_REQUIRED` |
| 4 | 家庭上下文：取会话 `active_family_id`（无值时回退首个成员关系），每请求从 `family_members` 解析角色；跨家庭统一 404 |
| 5 | 路由 schema 校验（Zod → Fastify preHandler）与体积/类型/枚举白名单 |
| 6 | service 调用：模块内事务；跨模块显式 UoW；领域错误映射为稳定错误码 |
| 7 | 并发：版本条件更新 / 行锁 / 唯一约束兜底；409 附 `current` |
| 8 | 同事务写审计与 `jobs`；幂等记录同事务写入 |
| 9 | 响应 schema 校验、ETag/`Idempotent-Replayed`/限流头 |
| 10 | 错误映射：`Problem+JSON`；5xx 记录堆栈与 `requestId`，响应不含内部细节 |

HTTP 传输层不设接收整个请求的总时长上限（`requestTimeout=0`），避免按固定时长截断仍在传输的上传；慢请求头、请求体大小仍分别由 Node 的头部超时、端点 `bodyLimit` 与服务器 ops 入口配置约束。上传完成后由业务事务预算与资源配额裁决，不把传输耗时折算为业务超时。

AI 请求分两类：运行时 AI 在 API 进程内经 Harness Profile 同步执行，只写一条 `runs(kind=runtime)` 摘要，不写 `run_steps`；生产 AI 在事务内写 `jobs` 与 `runs(kind=production, queued)`，由 Worker 领取后执行并写 `run_steps`，不占用 HTTP 生命周期。renderer 不在请求路径上，只在 Worker 的模型任务中被内部调用。

---

## 4. 模块 service 接口

> 记法：`scope: FamilyScope` 为隐式第一个参数（省略书写）；`tx` 变体接受调用方事务句柄；`Idem` 表示幂等键由 HTTP 层提取并透传；`Err` 只列领域稳定错误码（通用错误见 data-and-api §8）。所有方法返回 `Promise`。共享 schema 是机器契约的唯一来源，本节只固定 service 的职责与事务边界。

### 4.1 AuthService / FamilyService / PreferencesService（`authFamily`）

```ts
interface AuthService {
  beginRegistration(input: RegisterBeginRequest): Promise<{ challengeId: string; options: object; bootstrap: boolean; expiresAt: string }>; // 公开；受邀校验邀请；部署无家庭时进入 bootstrap
  finishRegistration(input: RegisterFinishRequest, meta: RequestMeta): Promise<{ session: CreatedSession; recoveryCodes: string[] }>; // 公开；校验 register 挑战后建用户+Passkey+恢复码+会话（family=null）；明文恢复码只在此响应
  beginPasskeyLogin(input: { loginId?: string }, meta: RequestMeta): Promise<{ challengeId: string; options: object; expiresAt: string }>; // 公开；账号/IP 限流；带 loginId 时下发 allowCredentials
  finishPasskeyLogin(input: { challengeId: string; credential: unknown }, meta: RequestMeta): Promise<{ session: CreatedSession }>; // 公开；一次一用；校验失败计数
  passwordLogin(input: { loginId: string; password: string }, meta: RequestMeta): Promise<{ session: CreatedSession }>; // 公开；恒定时间；失败计数/短期锁定
  beginRecoveryPasskey(input: { loginId: string; recoveryCode: string }, meta: RequestMeta): Promise<{ challengeId: string; options: object; expiresAt: string }>; // 公开；只校验不消费；签发 purpose=recovery 挑战
  changeByRecovery(input: RecoveryChangeRequest, meta: RequestMeta): Promise<{ session: CreatedSession }>; // 公开；消费恢复码；可登记 newPasskey；吊销全部旧会话
  rotateRecoveryCodesVerified(input: RotateRecoveryCodesRequest, session: AuthenticatedSession, meta: RequestMeta): Promise<{ codes: string[] }>; // 当前密码或恢复码验证；旧码全失效；唯一轮换入口
  startPairLogin(input: PairStartRequest, meta: RequestMeta): Promise<{ pairId: string; pollToken: string; userCode: string; qrPayload: string; expiresAt: string; intervalSeconds: number }>; // 公开；5 分钟票据；同 IP pending 上限
  pollPairLogin(pairId: string, pollToken: string, meta: RequestMeta): Promise<PairPollOutcome>;              // 公开；pending 或同事务消费并签发会话
  inspectPairLogin(input: PairInspectRequest, session: AuthenticatedSession, meta: RequestMeta): Promise<PairInspectResponse>; // 成员；返回 PC 上下文与 60 秒 device_approve 挑战
  approvePairLogin(input: PairApproveRequest, session: AuthenticatedSession, meta: RequestMeta): Promise<{ status: 'approved'; userCode: string }>; // 成员；UV=true 断言
  denyPairLogin(input: PairDenyRequest, session: AuthenticatedSession, meta: RequestMeta): Promise<void>;    // 成员；显式拒绝
  acceptInvitation(token: string, input: InviteAcceptRequest, meta: RequestMeta, actorSession?: { userId: string }): Promise<{ session: CreatedSession; recoveryCodes?: string[] }>; // 公开（可带登录态）；单事务建用户/凭证/成员/邀请计数/会话
  describeSession(session: AuthenticatedSession): Promise<SessionResponse>;
  describeSessionById(sessionId: string, userId: string): Promise<SessionResponse>;
  listSessions(sessionId: string, userId: string): Promise<SessionListResponse>;
  revokeSession(sessionId: string, userId: string): Promise<void>;                                          // 仅自己；写审计
  logout(session: AuthenticatedSession): Promise<void>;
  changePassword(input: ChangePasswordRequest, session: AuthenticatedSession, meta: RequestMeta): Promise<CreatedSession>; // 当前密码或恢复码；吊销其它会话并轮换当前令牌
  listPasskeys(session: AuthenticatedSession): Promise<{ passkeys: PasskeySummary[] }>;
  revokePasskey(passkeyId: string, query: DeletePasskeyQuery, session: AuthenticatedSession, meta: RequestMeta): Promise<void>; // 最后因子需恢复码；吊销其它会话
  revokeAllSessions(input: RevokeAllSessionsRequest, session: AuthenticatedSession, meta: RequestMeta): Promise<{ revoked: number }>;
}

interface FamilyService {
  createFamily(session: AuthenticatedSession, input: { name: string; timezone?: string }, meta: RequestMeta): Promise<FamilyResponse>; // 已登录且无家庭；已有成员关系 409 FAMILY_EXISTS；单事务建家庭+owner 成员+审计
  getFamily(session: AuthenticatedSession): Promise<FamilyResponse>;
  patchFamily(session: AuthenticatedSession, input: PatchFamilyInput, expectedVersion: number, meta: RequestMeta): Promise<FamilyResponse>; // 管理；settings 深合并；`timezone` 快捷字段归一化写入 settings.timezone（禁止双写）；审计 family.update
  listMembers(session: AuthenticatedSession): Promise<MemberListResponse>;
  patchMember(session: AuthenticatedSession, memberId: string, input: { role?: Role; aiEnabled?: boolean; nickname?: string | null }, meta: RequestMeta): Promise<MemberDTO>; // 角色实际变化吊销目标会话；审计
  removeMember(session: AuthenticatedSession, memberId: string, meta: RequestMeta): Promise<void>;          // 管理；last owner 409；吊销该家庭会话；审计
  leaveFamily(session: AuthenticatedSession, meta: RequestMeta): Promise<void>;                             // owner 409；删除成员关系并清空该用户会话 active_family_id
  createInvitation(session: AuthenticatedSession, input: { role: 'editor'|'viewer'; ttlDays: number; maxUses: number }, meta: RequestMeta): Promise<{ invitation: InvitationDTO; token: string }>;
  listInvitations(session: AuthenticatedSession): Promise<InvitationDTO[]>;
  revokeInvitation(session: AuthenticatedSession, invitationId: string, meta: RequestMeta): Promise<void>;
  previewInvitation(token: string): Promise<InvitePreviewResponse>;                                         // 公开；不返回 token/成员清单/剩余次数
  transferOwnership(session: AuthenticatedSession, memberId: string, meta: RequestMeta): Promise<void>;     // owner；单事务交换角色；写双审计与通知；不吊销会话
  requestDeletion(session: AuthenticatedSession, meta: RequestMeta): Promise<{ scheduledAt: Date }>;       // owner；status=pending_deletion；30 天冷静期；审计
  cancelDeletion(session: AuthenticatedSession, meta: RequestMeta): Promise<void>;
}

interface PreferencesService {
  getPreferences(session: AuthenticatedSession): Promise<PreferencesResponse>;
  patchPreferences(session: AuthenticatedSession, input: PatchPreferencesInput): Promise<PreferencesResponse>; // 单事务
  pushRecentSearch(session: AuthenticatedSession, query: string): Promise<void>;                           // 去重 + 上限 20；异步不阻塞检索响应
}
```

**关键规则**：邀请接受、恢复码使用、成员移除、角色变更都写审计；`family_members.ai_enabled` 由管理员授予，`patchMember` 审计 `family.member.ai_access_changed`。密码用 Argon2id；恢复码用 Argon2id 文本哈希（历史 SHA-256 码兼容并设置过期），邀请 token 与会话 token 只存 SHA-256 摘要（见 DDL）。角色权限矩阵由 `packages/shared` 的 `can(role, action)` 确定，路由与 service 双重校验。

### 4.2 RoomService / CabinetService / StructureService / ContainerService / SceneService（`spaces`）

```ts
interface RoomService {
  list(query: { trash: boolean }): Promise<RoomDTO[]>;
  create(input: RoomWriteInput): Promise<RoomDTO>;                                     // 单事务 + 审计 room.create
  patch(roomId: string, input: Partial<RoomWriteInput>, expectedVersion: number): Promise<RoomDTO>;
  remove(roomId: string, expectedVersion: number): Promise<void>;                      // 非空 409 ROOM_NOT_EMPTY（通用 CONFLICT 子码）
  reorder(ids: string[]): Promise<RoomDTO[]>;                                          // 整组事务；ids 必须覆盖全部未删房间
}

interface CabinetService {
  list(query: { roomId?: string; trash: boolean }): Promise<CabinetDTO[]>;
  create(input: CabinetWriteInput): Promise<CabinetDTO>;                               // 结构校验 + 物化 cells（同一事务）；`generatorVersion` 写入结构 JSON 并镜像到列，二者一致性校验
  get(cabinetId: string): Promise<CabinetDTO>;
  patch(cabinetId: string, input: CabinetPatchInput, expectedVersion: number): Promise<CabinetDTO>; // 结构更新时 generatorVersion 以结构 JSON 为权威
  remove(cabinetId: string, strategy: 'inbox', expectedVersion: number, idem: IdemKey): Promise<CabinetDeleteResult>; // UoW：spaces+items；先置空位置+item_moves，再软删；物品/容器进待归位
  restore(cabinetId: string): Promise<{ cabinet: CabinetDTO; itemsToReposition: number }>;  // 恢复柜体与 cells；不自动回填位置
  copy(cabinetId: string, input: { name?: string }, expectedVersion: number, idem: IdemKey): Promise<CabinetDTO>; // 只复制结构/属性；不复制容器/物品
  listItems(cabinetId: string, query: CabinetItemsQuery): Promise<Page<ItemSummaryDTO>>;    // 只读组合：调 items 只读 service
}

interface StructureService {
  validate(cabinetId: string, structure: CabinetStructure, expectedVersion?: number): Promise<StructureValidateResult>; // 只读，不落库
  apply(cabinetId: string, structure: CabinetStructure, expectedVersion: number, idem: IdemKey): Promise<StructureApplyResult>; // UoW：spaces+items；锁柜体；见 §6.3
  listRevisions(cabinetId: string): Promise<RevisionDTO[]>;
}

interface ContainerService {
  createInCell(cellKey: string, input: CreateContainerInput, idem: IdemKey): Promise<CreateContainerResult>;  // 单事务；唯一约束兜底 (cell,layer,column)
  list(query: { cabinetId?: string; inbox: boolean; trash: boolean }): Promise<ContainerDTO[]>;              // trash=1 管理；inbox/trash 互斥
  get(containerId: string): Promise<ContainerDetail>;
  patch(containerId: string, input: PatchContainerInput, expectedVersion: number): Promise<ContainerDTO>;
  remove(containerId: string, strategy: 'move_to_parent'|'inbox', expectedVersion: number, idem: IdemKey): Promise<ContainerDeleteResult>; // UoW：containers+items；软删进回收站，strategy 只决定内容物去向
  purge(containerId: string): Promise<void>;                                                                 // 管理；不可逆；先检查引用，被引用 409
  move(containerId: string, input: MoveContainerInput, expectedVersion: number, idem: IdemKey): Promise<ContainerMoveResult>; // UoW：containers+items+spaces（位置派生）
  setPlacement(containerId: string, placement: Placement, expectedVersion: number): Promise<ContainerDTO>;   // 单事务；重算同格位归一化；不校验容量
  reorderInCell(cellKey: string, ids: string[], idem?: IdemKey): Promise<ContainerDTO[]>;                   // 整组事务；集合不一致 409 STACK_CONFLICT
  restore(containerId: string): Promise<ContainerDTO>;                                                        // 管理；回收站恢复
}

interface SceneService {
  getScene(cabinetId: string, detail: 'summary'|'full'): Promise<{ etag: string; scene: SceneDTO }>;        // 只读；按 ETag 缓存
  getLocationTree(withContainers: boolean): Promise<{ etag: string; tree: LocationTreeDTO }>;
}
```

**位置写入规则**：`cellKey` 全局唯一（`cab-{cabinetShortId}-…`），service 按前缀解析柜体并校验同家庭；`containerId` → 容器必须未删且属于同柜；物品位置三元组由 spaces/items 协作派生：若目标为容器，`cell_id=NULL`、`container_id=容器`；若目标为格位，`cell_id=格位`、`container_id=NULL`；inbox 二者为 NULL 且 `cabinet_id` 仅上下文。删除位置引用前由 service 在同一事务内先置空位置并写 `item_moves`，不使用 `ON DELETE SET NULL`。

### 4.3 ItemService / PhotoService / InventoryService / LotService（`items`）

```ts
interface ItemService {
  list(query: ItemsQuery): Promise<Page<ItemSummaryDTO>>;                               // 只读；isFavorite 按当前成员
  create(input: CreateItemInput, idem: IdemKey): Promise<ItemDTO>;                      // 单事务：items + item_photos + item_inventory/lots 初值 + item_events(created) + 审计 + jobs(search.index)；不含模型建议调用与自动绑定
  get(itemId: string): Promise<ItemDTO>;                                                 // 只读；含 photos/model/inventory/lots
  patch(itemId: string, input: PatchItemInput, expectedVersion: number): Promise<ItemDTO>; // 单事务；若改 quantity 且 inventory 存在 → 422 QUANTITY_MANAGED_BY_INVENTORY；写 item_events(status_changed) + 审计 + jobs
  remove(itemId: string, expectedVersion: number): Promise<void>;                        // 软删；记录 deleted_by；回收站；审计
  move(itemId: string, input: MoveItemInput, expectedVersion: number, idem: IdemKey): Promise<ItemMoveResult>; // UoW：items+spaces；锁目标位置；写 item_moves + last_moved_at + 审计 + jobs
  split(itemId: string, splitCount: number, idem: IdemKey): Promise<SplitItemResult>;    // 单事务：数量守恒；库存型 422 ITEM_NOT_SPLITTABLE；写 item_events + split_from_item_id + item_moves/审计
  setFavorite(itemId: string, favorite: boolean): Promise<{ itemId: string; isFavorite: boolean; version: number }>; // 成员级（含 viewer）item_favorites；不改变 item.version
  borrow(itemId: string, input: BorrowInput, idem: IdemKey): Promise<BorrowResult>;      // 边界保留：单事务 borrow_records + status=lent + item_events(status_changed)；Web 不渲染入口
  returnItem(itemId: string, input: ReturnInput, idem: IdemKey): Promise<ReturnResult>;  // 边界保留：单事务 returned_at + status=stored + item_events；Web 不渲染入口
  history(itemId: string, cursor?: string, limit?: number): Promise<Page<ItemHistoryEvent>>; // 只读投影：item_events + item_moves + stock_logs + borrow_records
  restore(itemId: string): Promise<ItemDTO>;                                             // 管理；校验父级/唯一约束；审计
  purge(itemId: string): Promise<void>;                                                  // 管理；不可逆；先检查文件/模型引用，再物理删除；审计
  patchModel(itemId: string, input: PatchItemModelInput, expectedVersion: number): Promise<ItemDTO>; // 单事务；模型必须已确认可用；item_events(model_changed) + 审计
}

interface PhotoService {
  add(itemId: string, fileIds: string[], idem: IdemKey): Promise<ItemPhotoDTO[]>;        // 单事务：item_photos + file_refs；合计（含主图）≤10，超出 422 PHOTO_LIMIT_EXCEEDED，不做部分写入
  update(itemId: string, photoId: string, input: { sortOrder?: number; isPrimary?: boolean }): Promise<ItemPhotoDTO[]>; // 主图置 0 并整体重排
  remove(itemId: string, photoId: string): Promise<ItemPhotoDTO[]>;                      // 删除后若主图缺失，提升最小 sortOrder；释放 file_refs
}

interface InventoryService {
  get(itemId: string): Promise<InventoryDTO>;                                            // 只读
  logs(itemId: string, cursor?: string, limit?: number): Promise<Page<StockLogDTO>>;
  take(itemId: string, input: { amount: number; note?: string }, expectedVersion: number, idem: IdemKey): Promise<StockMutationResult>;  // 行锁 item_inventory + FEFO；写 stock_logs + item_events(inventory_changed)
  restock(itemId: string, input: RestockInput, expectedVersion: number, idem: IdemKey): Promise<StockMutationResult>;                    // 单事务：inventory+lot+log+item_events；审计
  adjust(itemId: string, input: AdjustInput, expectedVersion: number, idem: IdemKey): Promise<StockMutationResult>;                     // 盘点差异；写 log+item_events；审计
  patch(itemId: string, input: { lowThreshold: number | null }, expectedVersion: number): Promise<InventoryDTO>;                        // 只改派生阈值
  fefoSuggestion(itemId: string, amount: number): Promise<FefoResult>;                   // 只读建议，不落库
}

interface LotService {
  list(itemId: string): Promise<LotDTO[]>;
  create(itemId: string, input: CreateLotInput, idem: IdemKey): Promise<LotDTO[]>;       // 单事务；库存型：remaining=Σlots 同步；首批次迁移写 adjust
  patch(itemId: string, lotId: string, input: PatchLotInput, expectedVersion: number): Promise<LotDTO[]>; // 库存型数量变更写 item_events(lot_changed)+adjust；quantity=0 删除批次
  remove(itemId: string, lotId: string, expectedVersion: number): Promise<LotDTO[]>;     // 归零删除 + adjust + item_events(lot_changed)；写审计
}
```

**库存不变量**（service 层断言，失败整体回滚）：`0 ≤ remaining ≤ total`；库存型且有批次时 `remaining = Σ item_lots.quantity`；每次数量变化恰有流水（跨批次每个批次一条、共享 `requestId`）；`item_lots.quantity > 0`；`take` 不允许负库存、不静默截断。

**AI 新建的模型绑定**：`create` 事务只含物品、照片、库存、事件、审计与索引任务；模型建议调用与自动绑定不在创建事务内。AI 新建路径在创建响应成功后按 `modelPreselect` 对预选模型执行一次 best-effort 绑定（复用 `patchModel` 的精确 revision 校验），失败保留未绑定或原绑定，不回滚物品；手动新建不自动选择模型。

### 4.4 CatalogQueryService / FamilyProductService（`catalog`）

```ts
interface CatalogQueryService {
  resolve(barcode: string): Promise<ResolveResult>;                                      // 本地目录（家庭→系统）→ 永久 third_party_cache → ShowAPI；一次逻辑查询最多 2 次 HTTP（首次 + 网络/超时/5xx 重试 1 次，429/4xx 不重试）；失败 200 unavailable；正缓存整条覆盖
  prepareBarcodeImage(barcode: string): Promise<BarcodePrepareResult>;                   // 只读 third_party_cache 并下载商品图；不调用 ShowAPI；SSRF/大小/MIME/魔数/重定向限制；失败返回 warning，不抛错
  deleteThirdPartyProduct(productId: string, expectedVersion: number): Promise<void>;   // 管理；仅 third_party_cache；硬删商品与条码、清负缓存、审计；已建物品不受影响
  listProducts(query: { scope?: CatalogProductScope; q?: string; cursor?: string; limit?: number }): Promise<Page<CatalogProductDTO>>;
}
interface FamilyProductService {
  create(input: FamilyProductInput, idem: IdemKey): Promise<CatalogProductDTO>;           // 编辑；同条码 409 PRODUCT_BARCODE_EXISTS
  patch(productId: string, input: Partial<FamilyProductInput>, expectedVersion: number): Promise<CatalogProductDTO>;
  deprecate(productId: string): Promise<void>;                                            // 管理；status=deprecated；不删除历史物品
}
```

- 解析顺序固定为本地目录（家庭商品 → 系统商品）→ `third_party_cache` → ShowAPI。正缓存永久、不设过期时间、无版本历史，刷新时整条覆盖商品字段与源图信息；`catalog_lookup_cache` 只写未收录负缓存（7 天），Provider 失败不写负缓存。外部 HTTP 在事务外执行，命中或未收录后只开短事务写缓存；一次逻辑查询失败即停，不做后台补录或预取。
- `prepareBarcodeImage` 只读缓存行与条码映射，不调用 ShowAPI：仅当源图 URL 存在且抓取时间在约 24 小时新鲜窗口内才下载；URL 缺失、过期、下载失败或校验拒绝时返回无图与可读 warning，不阻塞 AddItem。下载经 SSRF 防护（DNS 解析后拒绝私网/回环/链路本地/云元数据，重定向逐跳校验）、超时/大小上限、MIME/魔数一致性与格式白名单（拒绝 SVG），通过后经媒体服务归档为 `item_photo`（内容寻址、去 EXIF、派生图任务），同家庭相同内容复用文件。
- `deleteThirdPartyProduct` 在单事务内锁 `catalog_products` 行 → 校验 `version` 与 `scope='third_party_cache'` → 删 `product_barcodes` → 删商品行 → 清该条码的负缓存 → 写审计 `catalog.third_party_product.delete`；`scope` 不符或不存在返回 404。删除后下一次解析重新请求 ShowAPI；已创建物品与家庭商品持有快照，不受影响。

商品目录只承担商品资料、条码映射与第三方缓存；模型目录是模型库的当前态查询投影，不属于商品目录模块。

### 4.5 MediaService / 模型库 / 内容生产链（`media` / `models` / `clay`）

模型库服务按命令与查询分离；完整命令语义、事务步骤与端点见[模型库实现级详细设计](./model-library.md)。

```ts
interface MediaService {
  createUpload(input: CreateUploadRequest): Promise<UploadSessionDTO>;                    // 单事务创建 upload_sessions
  writeContent(uploadId: string, source: AsyncIterable<Uint8Array>): Promise<UploadContentResponse>; // 流式写盘；不在数据库事务内
  complete(uploadId: string, sha256: string, requestId: string): Promise<CompleteUploadResult>; // 单事务：校验哈希 + files/file_refs + jobs(media.thumbnail)
  abort(uploadId: string, requestId: string): Promise<void>;
  getStatus(uploadId: string): Promise<UploadStatusResult>;
  openContent(fileId: string): Promise<FileContentHandle>;                                // 鉴权读取；跨家庭统一 404
  attach(tx: Tx, fileId: string, ownerType: FileOwnerType, ownerId: string, ownerRevision?: string): Promise<void>; // 调用方事务内登记引用
  release(tx: Tx, fileId: string, ownerType: FileOwnerType, ownerId: string, ownerRevision?: string): Promise<boolean>; // 调用方事务内解除引用
  registerStagedAsset(input: { sha256: string; mime: string; content: AsyncIterable<Uint8Array>; ttlSeconds: number }): Promise<StagedAssetHandle>; // 导入暂存（内容寻址、幂等、校验）
  reconcileReferences(tx: Tx, olderThanMs?: number): Promise<{ deleted: number; protectedRunAssets: number }>; // 引用对账；非终态 Run 资产受保护
}

interface ModelLibraryCommandService {
  createModel(input: CreateModelInput, idem: IdemKey): Promise<ModelDetailDTO>;            // 单事务；scope/family 由谓词决定
  updateMetadata(modelId: string, input: MetadataPatch, expectedVersion: number, idem: IdemKey): Promise<ModelDetailDTO>; // 同事务推进 catalog_version
  createTarget(modelId: string, input: CreateTargetInput, idem: IdemKey): Promise<TargetDTO>;
  createBatch(input: { name: string }, idem: IdemKey): Promise<BatchDTO>;
  startRun(modelId: string, targetId: string, idem: IdemKey): Promise<{ runId: string }>;  // 入队内容生产链执行
  continueRun(runId: string, input: ContinueInput, idem: IdemKey): Promise<void>;          // 端口透传；Run 保持 running
  retryRunCheck(runId: string, idem: IdemKey): Promise<void>;
  cancelRun(runId: string, idem: IdemKey): Promise<RunDTO>;
  cancelTarget(modelId: string, targetId: string, idem: IdemKey): Promise<TargetDTO>;
  reviewRevision(modelId: string, contentDigest: string, input: ReviewDecision, idem: IdemKey): Promise<RevisionDTO>;
  publish(modelId: string, contentDigest: string, expectedVersion: number, idem: IdemKey): Promise<ModelDetailDTO>;
  previewConfirm(modelId: string, input: PreviewConfirmInput, expectedVersion: number, idem: IdemKey): Promise<ModelDetailDTO>; // UoW：models + 绑定端口
  promote(modelId: string, expectedVersion: number, idem: IdemKey): Promise<ModelDetailDTO>;
  remove(modelId: string, expectedVersion: number, idem: IdemKey): Promise<void>;         // 全局模型库写锁 + 引用守卫
  // 内容生产链回调（Worker 内调用）
  registerCandidate(input: RegisterCandidateInput): Promise<RevisionDTO>;                  // 按 runId 幂等；单事务
  failRun(input: FailRunInput): Promise<void>;
}

interface ModelCatalogQueryService {
  listCatalog(query: CatalogQuery, actor: Actor): Promise<{ items: ModelCatalogItem[]; nextCursor: string | null; etag: string }>;
  getDetail(modelId: string, actor: Actor): Promise<ModelDetailDTO>;
  getManifest(modelId: string, contentDigest: string, actor: Actor): Promise<ManifestView>;
  openAsset(sha256: string, actor: Actor): Promise<FileContentHandle>;                    // 经媒体资产端口授权读取
}

interface ModelWorkbenchQueryService {
  listRevisions(modelId: string, query: RevisionQuery, actor: Actor): Promise<Page<RevisionSummary>>;
  listTargets(modelId: string, query: PageQuery, actor: Actor): Promise<Page<TargetDTO>>;
  listBatches(query: PageQuery, actor: Actor): Promise<Page<BatchDTO>>;
  getRun(runId: string, actor: Actor): Promise<RunDTO>;
  getReferences(modelId: string, actor: Actor): Promise<BindingReferenceView>;
  getHealth(actor: Actor): Promise<LibraryHealthView>;
}

interface ModelReleaseService {
  exportRelease(actor: Actor, idem?: IdemKey): Promise<ExportResult>;                     // 只读快照 + 确定性摘要
  previewImport(input: { manifest: ReleaseManifest }, actor: Actor): Promise<ReleasePlanView>; // 0 写
  applyImport(input: { manifest: ReleaseManifest; planDigest: string }, actor: Actor, idem: IdemKey): Promise<ApplyResult>; // 全局模型库写锁 + 单事务
}

interface RuntimeProfileService {
  preflight(targetProfile: string, actor: Actor): Promise<ProfilePlanView>;                // 只读
  cutover(input: { targetProfile: string; planDigest: string; revisionMappings: RevisionMapping[] }, actor: Actor, idem: IdemKey): Promise<CutoverResult>; // 全局模型库写锁 + 单事务 + 绑定端口
}
```

媒体与模型资产 URL 由服务端生成，客户端不拼接：`FileAccessService.fileUrl` 在 `CDN_BASE_URL` 非空时返回 `${CDN_BASE_URL}/api/v1/cdn/media/<fileId>/content`，否则返回同源 `/api/v1/media/<fileId>/content`；`privateFileUrl` 始终返回私有路由，供导出归档使用；`modelAssetUrl` 在配置非空时返回 `${CDN_BASE_URL}/api/v1/cdn/model-assets/<sha256>`，否则返回 `/api/v1/model-assets/<sha256>`。模型资产基址由 API 组合根 `buildApiServer` 在注册路由前调用 `configureModelAssetBaseUrl` 注入；Worker/CLI 不注入该基址，保持同源路径。公开路由与私有路由共享内容摘要 ETag，差别在会话/可见性校验、CORS/CORP 与共享缓存头；公开媒体路由只服务展示类图片，公开模型资产路由拒绝导出归档、导入暂存与参考源，私有用途返回 404。

**媒体写入边界**：上传内容流在事务外写入；`complete` 在单事务内校验哈希、写 `files`/`file_refs` 并入队 `media.thumbnail`；业务模块通过 `attach`/`release` 在自身事务内登记引用，不直接写 `file_refs`。物理字节回收由 `media.gc` 按引用与宽限期执行；业务事务只解除引用，不做大文件 IO。模型 revision 资产以 `file_refs.owner_type='model_revision'` 登记；导入暂存以 `model_release_staging` 登记并带 TTL。

**内容生产链与模型库的分工**：

1. 生成流程固定为六阶段 `authoring → validating → compiling → rendering → reviewing → drafting`；作者只能使用四个受限工具（`clay.docs.read`、`clay.source.read`、`clay.compile`、`clay.source.submit`），系统 rendering 阶段使用内部 render。阶段、工具输入输出与质量门以[模型生成](../backend/model-generation.md)、[AI Harness](../backend/ai-harness.md)与[Clay 模型生成器实现级设计](./clay-model-generator-design.md)为准；预算为最多 4 轮自动修正、≤1000 次模型调用、≤1800 秒，超限即终止并清理。
2. 内容链起草完成时调用模型库 `registerCandidate`：提交内容身份、IR 与预览/证据资产、版本向量、测量、RuntimeProfile 与评价证据摘要；模型库校验后登记 revision（`pending_review`）、把 Run 置 `succeeded`、target 置 `review_pending`。内容链不得直接写模型库表。
3. 内容链内部工作内容状态、检查点与继续/检查语义保持冻结：`needs_revision` 与 `check_incomplete` 保留工作内容；继续与检查经模型库端口透传，模型库 Run 在等待期间保持 `running`。
4. 家庭模型的成员预览确认由模型库在单个事务内完成 revision 审核通过、当前指针设置与被生成物品绑定；系统模型由管理员审核并发布，发布不迁移既有绑定。
5. revision 是内容身份与绑定单位：`(model_id, content_digest)` 指向不可变 IR 资产、版本向量与质量证据；同规范化内容按摘要去重；不提供用户可见的 revision 选择器或回滚端点。
6. 模型运行时只读取物品精确绑定的 revision manifest 与资产；内容缺失、RuntimeProfile 不符或资产损坏时返回明确不可用状态，不回退其他 revision、占位模型或近似内容。
7. Run 因取消、失败或超时终止时，内容链删除工作 Source、IR、渲染图、参考媒体、工具产物与阶段检查点，只保留终止状态与脱敏错误摘要；已登记 revision、当前发布指针与评价证据不受影响。物理文件由媒体 GC 回收。
8. 模型生成不提供源码、IR、JSON 或几何手工编辑接口；形态只由受限 TSX 与 15 类基础形状组合表达，不引入独立几何引擎或外部网格。系统模型与家庭模型使用同一工作台命令，系统作用域全部管理命令仅管理员可执行。

### 4.6 SearchService / IndexService（`search`）

```ts
interface SearchService {
  search(query: SearchQuery, scope: FamilyScope): Promise<SearchResponse>;               // 只读；规则优先；AI 可用时经 Harness 解析（单次）
  suggest(query: { q?: string; limit: number }, scope: FamilyScope): Promise<SuggestResponse>;
}
interface IndexService {
  upsertItem(itemId: string, familyId: string, itemVersion: number): Promise<void>;      // job handler 调用；幂等（version 比较）
  deleteItem(itemId: string): Promise<void>;                                             // 软删同步
  reindexFamily(familyId: string, indexVersion: number, cursor?: string): Promise<{ nextCursor: string | null }>; // job handler；分批
  reconcile(familyId: string): Promise<{ missing: number; stale: number; orphan: number }>; // 对账任务
}
```

**边界**：检索只读 `item_search_index` 与 items 只读 service；不直接读 items 表；不写业务数据；AI 解析结果只作过滤条件，不参与排序。

### 4.7 AiCapabilityService / UsageService / HarnessAdapter（`ai`）

```ts
interface AiCapabilityService {
  recognize(input: RecognizeInput, scope: FamilyScope): Promise<RecognizeResult>;        // runtime Run 摘要 + 网关；不写业务数据
  suggestModel(input: ModelSuggestionInput, scope: FamilyScope): Promise<ModelSuggestionResult>; // runtime Run 摘要；ai.add_item Profile；item.model.find ≤3 轮/4 次/8 秒；至少 1 次工具才返回建议；配额记 add_item
  completeItem(input: CompleteInput, scope: FamilyScope): Promise<CompleteResult>;        // 边界保留：Web 不渲染入口
  enqueueStorageAdvice(input: StorageAdviceInput, scope: FamilyScope, idem: IdemKey): Promise<{ jobId: string }>; // 边界保留：写 jobs(ai.storage_advice)+runs(production,queued)；Web 不渲染入口
  search(input: AiSearchInput, scope: FamilyScope): Promise<AiSearchResult>;            // 规则优先；单次解析+答案；runtime Run 摘要
  getUsage(scope: FamilyScope): Promise<AiUsageDTO>;                                     // 只读 ai_usage/ai_quotas
  webSearch(query: string, scope: FamilyScope): Promise<WebSearchResult>;                // 受限：仅 add_item/complete_item 与生产模型生成/审查
}
interface UsageService {
  record(entry: AiUsageEntry): Promise<void>;                                            // 网关每次调用后写 ai_usage（独立短事务）
  checkAndReserve(input: { familyId: string; capability: AiCapability; units: number }): Promise<void>; // 预占配额；超限 429 QUOTA_EXCEEDED
  settle(input: { familyId: string; capability: AiCapability; providerCostMicros: number; cacheHit: boolean }): Promise<void>;
}
interface HarnessAdapter {
  runRuntime(input: { profile: string; capability: AiCapability; context: unknown; scope: FamilyScope }): Promise<{ runId: string; output: unknown }>; // 写 runtime Run 摘要（kind=runtime，done/failed，不写 run_steps）
  enqueueProduction(input: { profile: string; capability: AiCapability; jobId: string; input: unknown; scope: FamilyScope }): Promise<{ runId: string }>; // 供 clay/ai 任务调用
}
```

**AI 边界**：AI service 不写业务表；`shared.read`/`runtime`/`production` 工具由 Harness 执行且只经领域模块只读/草稿接口；每次调用必须记 `ai_usage`；密钥只在 API/Worker 进程，不下发前端。模型继续生成复用同一内容生产 Run，不新增独立任务类型；AI 不直接写物品绑定、不确认、不发布或审核，也不能清除证据；AI 新建物品的模型建议只输出模型 code，绑定由物品域在创建成功后 best-effort 执行。

**模型建议与工具循环**：`item.model.find` 是只读 `shared.read` 工具，进入 `AI_TOOL_NAMES`、`AI_TOOL_REGISTRY` 与 `ai.add_item` Profile；Provider 支持可配置 `maxToolRounds` 与只读工具 handler，单次建议最多 3 轮工具、合计 4 次调用、整体 8 秒。全量模型索引每行只给短码与名称，不含分类、作用域、简介、尺寸、标签、封面、测量或 revision（497 个模型在预算内，上限 800），工具按 code 补全 `description`/`tags`。未调用工具、无候选、置信度 <0.6 或 code 不可见/未发布/非当前 revision 时不产生建议，返回稳定 reason；AI 失败按 AI 契约返回 Problem，不 200 降级。`model.candidates` 只保留共享注册名，不作为 `ai.add_item` 的运行时工具声明，也没有可执行 handler。

### 4.8 AdminQueryService / BulkService / ExportService / AuditService / OpsService（`admin`）

```ts
interface AdminQueryService {
  stats(): Promise<AdminStatsDTO>;                                                       // 只读聚合；口径与首页一致
  items(query: AdminItemsQuery): Promise<Page<ItemSummaryDTO>>;                          // 只读组合 items 只读 service
  jobs(query: AdminJobsQuery): Promise<Page<JobDTO>>;                                    // 只读 jobs 基础设施；支持 typePrefix（如 clay.）供模型工作室任务列表
  audit(query: AdminAuditQuery): Promise<Page<AuditDTO>>;                                 // 只读 audit_logs
}
interface BulkService {
  execute(input: BulkInput, idem: IdemKey): Promise<BulkResult>;                         // 逐项独立事务，部分成功显式返回；不做跨行原子
}
interface ExportService {
  enqueueFamilyExport(input: ExportInput, idem: IdemKey): Promise<{ taskJobId: string; exportJobId: string }>; // 管理；单事务 export_jobs+job；进度走 /jobs/:taskJobId/events
  enqueueItemsCsv(input: ExportInput, idem: IdemKey): Promise<{ taskJobId: string; exportJobId: string }>;      // 管理；单事务 export_jobs+job；CSV 同样异步
  getExport(jobId: string): Promise<ExportJobDTO>;                                       // 管理；私有鉴权下载地址（过期后不返回）
}
interface AuditService {
  append(event: AuditEvent, tx: Tx): Promise<void>;                                       // 必须与业务写同事务；只追加
}
interface OpsService {
  storageStats(): Promise<StorageStatsDTO>;                                               // 只读存储统计
  readiness(): Promise<ReadinessResult>;                                                  // 迁移版本、PG、media 根目录可写、jobs 可读
}
```

**运维与问题中心边界**：`admin` 不拥有部署、回滚、备份、恢复、演练或问题中心的写入口。`OpsService` 只读取宿主生成的状态快照与存储统计；管理台的运维中心只展示只读状态/任务/存储页，并可通过固定低风险队列发起备份、校验、清理与 CDN 证书续期。发布、回滚、恢复、演练只经宿主 `ops`。问题中心保留来源、稳定指纹、状态与保留期的设计契约（[问题中心](../backend/problem-center.md)），但运行面不新增其独立数据库、API 或页面；死信重放只经离线数据管理 CLI，Web 任务视图只读与取消。系统不发送远程告警。

### 4.9 CodeService / TemplateService / PrintService / RenderService（`labels`）

```ts
interface CodeService {                                                                    // 发码/resolve/列表/汇总/详情/转移/退役
  issue(scope, input: IssueCodeRequest, meta): Promise<CodeView>;                          // editor；201；409 CODE_ALREADY_BOUND/CODE_SPACE_EXHAUSTED
  resolve(scope, input: { raw } | { code }): Promise<CodeResolveResponse>;                 // member；hit/target_deleted/retired/unknown；只读 0 写
  list(scope, query: LabelEntityListQuery): Promise<LabelEntityListResponse>;              // member；实体口径（items∪containers，code 可空）
  summary(scope, query: LabelSummaryQuery): Promise<CodesSummaryView>;                     // member；实体分桶 + 码口径计数
  detail(scope, codeId): Promise<CodeDetailView>;                                          // member；绑定历史 + 最近 20 条导出 + 模板摘要
  transfer(scope, codeId, input: TransferCodeRequest, meta): Promise<TransferCodeResponse>; // editor；单事务；目标旧码同事务 retired(replaced_by_transfer)
  retire(scope, codeId, input: RetireCodeRequest, meta): Promise<CodeView>;                // editor；终态；重复调用 200 幂等不重复审计
}
interface TemplateService extends LabelTemplateResolver {                                   // CRUD + 默认解析链（显式 → 家庭默认 → 40×30 系统内置）
  list(scope, kind?): Promise<{ items: LabelTemplateView[] }>;                              // 系统 4 套（每 kind 两尺寸）+ 家庭模板
  create(scope, input: CreateLabelTemplateRequest, meta): Promise<LabelTemplateView>;       // 复制/自定义 spec；名称家庭内唯一
  patch(scope, id, input: PatchLabelTemplateRequest, meta): Promise<LabelTemplateView>;     // 原地编辑；系统模板 403
  remove(scope, id, meta): Promise<void>;                                                   // 默认删除后该 kind 回退系统内置
  setDefault(scope, id, meta): Promise<LabelTemplateView>;                                  // 同事务清旧默认
  preview(scope, input: LabelPreviewRequest): Promise<LabelPreviewResponse>;                // editor；调用渲染端口；0 写
}
interface PrintService {                                                                    // 记录唯一写入口 + 历史列表
  create(scope, input: CreateLabelPrintRequest, meta): Promise<{ items: LabelPrintView[]; idempotent: boolean }>;
  list(scope, query: LabelPrintListQuery): Promise<LabelPrintListResponse>;                 // 默认只列 exported/shared；total；家庭时区自然日
}
interface RenderService {                                                                   // 纯读：单件 PNG/PDF 与批量预检/生成
  renderPng(scope, codeId, query): Promise<SingleRenderResult>;
  renderPdf(scope, codeId, query): Promise<SingleRenderResult>;
  batchPdf(scope, input: BatchRenderRequest): Promise<BatchRenderResult>;                   // dryRun 三态 printable/needsAdjust/skipped
}
```

- 创建路径接入：`LabelsTxPort`（`labels/tx-port.ts`）暴露 `issueAndBind(tx, …)`/`ensureNamespace(tx, familyId)`；`items` 创建/拆分、`spaces` 容器创建、`authFamily` 建家庭在**自己的事务内**调用（发码失败整体回滚，禁止「成功但无码」）。
- 只读端口：`entities`（`LabelEntityReadPort`，items/spaces 实现，含 `FOR KEY SHARE` 行锁）与 `family`（`LabelFamilyReadPort`，authFamily 实现）；labels 不写/不 JOIN 其它域业务表。
- 渲染端口：`LabelRendererPort`（`labels/render-port.ts`）由 `labels/render/` 的 `createLabelRenderer()` 实现；`rendererVersion`（当前 `label-renderer/7`）/`fontSha256` 参与 renderKey，字体资产缺失在启动即失败；可选键 `LABEL_FONT_DIR`（默认模块 `render/assets`，镜像内 `/app/assets/fonts`）。
- 标签共享字体：CJK 静态子集覆盖 GB2312 全量 7445 字、可打印 ASCII 95 字与位置分隔符 U+00B7（`gb2312.txt` 保持纯 GB2312），mono 归档专用于短码度量与绘制；字形预检只按 CJK 子集 cmap 判定，短码 ASCII 亦由该子集覆盖，不回退 mono 或系统字体。
- 渲染几何：`url-v1` 固定 v5-Q、37×37 模块、每边 2 模块静区、载荷上限 60 字节、独立边距 12 dots、盒左上 `(12,12)`；模块点径按尺寸适配：40×30 为 3 dots（静区 6、盒 123），60×40 为 5 dots（静区 10、盒 205）。文本安全边 16 dots。60×40 standard 文本列在 QR 右侧（`x=225`、宽 239），在列内按名称→位置→meta→分隔线→footer 紧凑堆叠（名称顶部 22，间隔 4 dots，按实际 1–4 行计高）；40×30 standard 右列为 `x=143`、宽 161（名称/meta 在右列），位置/分隔线/footer 在 QR 下方通栏（`x=16`、宽 288，起点取 `max(QR 盒下沿+6, 右列底+4)`）。minimal 两尺寸均为 QR 左 + 右列名称：名称在 QR 可见符号顶..`H−37` 的列内按实际 1–4 行居中。短码 5.5pt、槽高 19 dots、`y=H−35`，文本区下界 `H−36`，不与文本重叠。预览固定 `png_2x`；导出 `png_2x` 与 1× 1-bit 203dpi 原生变体不变；60×40 的布局、QR 几何与渲染键保持既有口径。
- 系统模板四套标准版式（`item-standard-40x30`/`container-standard-40x30` 与 `item-standard-60x40`/`container-standard-60x40`）：名称 8pt/最多 4 行、位置 6.5pt/最多 2 行；收纳盒 meta 开启并显示 `containerColorLabel(entity.color)` 从共享命名色板的收纳盒视图识别出的中文色名（缺失/未知隐藏且不告警，不显示件数），物品 meta 保持家庭名语义、默认关闭。默认解析先家庭默认，再无家庭默认时按固定内置名取 40×30 系统模板；60×40 系统模板保留在列表并可按 id 使用。
- 实体投影的 `cellLabel` 由 items/spaces label-reader 按真实 `cabinet.structure` 生成；同时读取 `containerChain`（物品为直接容器 + 父盒，收纳盒为父盒，由外到内、不含自身名称，一次 JOIN 无 N+1）。`locationShort` 在物品位于盒内时取盒名、位于格位时取该文案，待归位为 `null`，不输出 raw `cellKey`；其口径不随位置打印模式变化。
- 标签字段快照只对 location 槽位把 U+00B7 两侧空格收紧为 `·`，`displayWidths` 与截断按收紧后的文本计算，仍最多 2 行自然换行；`locationShort` 与扫码路径保持 ` · ` 写法。`sameFieldContent` 按紧凑快照字面比较，不兼容旧式带空格写法。
- 位置打印（`LabelLocationPrint`）由 `snapshot.ts` 的 `resolveLabelLocationPrint`/`entityLocationText` 统一解析：`auto` 对盒内物品/收纳盒为 relative、对不在盒内的物品为 off；full 为「房间·柜体·格位·容器链」，relative 有容器祖先时从最外层盒开始（子盒仅作片段），无容器祖先时同 full；无有效放置（无格位或父链未落位）时为空。`entityFields` 在 off 时不发 `LABEL_TEXT_HIDDEN`，并只把非空槽位交给 `labelGlyphTextOf` 做缺字预检；真实样本预览沿用该入口，模板示例预览保留既有示例字段。预览合并渲染层警告时只保留本地已存在的 location 隐藏警告，避免有意不打印的位置被渲染布局层重新带回提示。
- 渲染/打印记录服务把请求中的 `locationPrint`（缺省 auto）传给字段快照；单件 PNG/PDF、批量预检/PDF 与记录写入口的 renderKey 重算同源。打印记录不保存位置模式，`contentUpdated` 通过 `entityContentMatchesAnyLocationPrint` 遍历全部可选模式重算比较。
- 打印记录：记录写入口、历史列表、内容更新/打印状态/贴好门禁全部保留；迁移 0048 清空升级前 `label_prints` 的全部记录，0050 不改写历史与记录；当前代码与 DTO 读写 40×30 与 60×40 两种当前模板/字段快照（既有 60×40 记录继续可读），不解析其它旧尺寸、旧介质或旧版快照。
- 记录写入口服务端按当前 spec/fields 重算 renderKey；`exported/shared` 逐码或批量 `codeIds+renderKey`，`stuck` 克隆最近导出记录；非 stuck 请求携带的 `locationPrint` 参与重算，缺省 auto；不一致 409 `LABEL_RENDER_KEY_STALE`。动作→变体矩阵：`exported` 逐码接受 `png_1x`/`png_2x`/`label_pdf`、批量接受 `batch_pdf`；`shared` 逐码接受 `png_2x`/`label_pdf`、批量接受 `batch_pdf`；`stuck` 不接受变体；其它组合 422 `VALIDATION_FAILED`。
- 端点与错误码以共享 OpenAPI 与 `docs/architecture/implementation/data-and-api.md` §7.19 为准（18 端点：7 GET + 11 非 GET）。

---

## 5. UoW（Unit of Work）契约

### 5.1 接口

```ts
interface UoW {
  run<T>(options: UoWOptions, work: (tx: Tx) => Promise<T>): Promise<T>;
}
interface UoWOptions {
  isolation?: 'read committed' | 'repeatable read';   // 默认 read committed；结构 apply 可选 repeatable read；模型库导入/切换依赖全局模型库写锁
  timeoutMs?: number;                                  // 默认 5000；结构 apply 10000
  retryOnDeadlock?: number;                            // 默认 1（仅 40P01/40001 且事务未产生外部副作用）
  requestId: string;
}
interface Tx {
  query: QueryFn;             // 参数化 SQL
  scope: FamilyScope;
  uow: UoW;                  // 参与方可通过 tx 调用其他模块的 `*.tx` service
  onCommit?(fn: () => Promise<void>): void;   // 仅用于进程内通知/指标，不写业务表
}
```

### 5.2 规则

1. 每个请求最多打开一个 UoW；同一请求内 service 默认使用模块内事务；跨模块原子写才进入 UoW。
2. 参与方必须是对方 service 导出的 `*.tx` 变体；UoW 不提供直接跨模块 SQL。
3. 事务内禁止外部 HTTP、文件上传流、AI 调用、`fs` 大 IO；任务入队与审计必须同事务。
4. 结构 apply、家庭预览确认（含绑定）、发行物导入与 Profile cutover 为**显式 UoW 或单模块事务 + 全局模型库写锁**；其他操作为单模块事务。
5. `onCommit` 只做进程内副作用（指标、缓存失效），失败不回滚业务；不得用于任务投递（任务同事务写 `jobs`）。
6. UoW 失败整体回滚；幂等记录也回滚，重试安全。
7. 跨模块 UoW 参与方顺序固定（§6.2），禁止在 UoW 中间再次调用会开启新事务的 service。

### 5.3 跨模块编排清单

| 操作 | 编排模块 | 参与方（`*.tx`） | 说明 |
|------|----------|------------------|------|
| 结构 apply | `spaces` | `spaces`（cabinet/cells/revision/containers）、`items`（移出物品/写 item_moves） | 锁 cabinet 行；容器与物品进待归位；见 §6.2 |
| 容器删除/整体移动 | `spaces` | `spaces`（containers）、`items`（位置清空/待归位） | 先子后父；永不删物品 |
| 物品移动 | `items` | `items`、`spaces`（目标位置解析） | 锁目标位置；容量只展示 |
| 物品创建/拆分（含照片/库存/批次） | `items` | `items`、`media`（文件引用 attach）、`labels`（`issueAndBind`） | 创建即发码；码/绑定/审计与物品同事务，失败整体回滚 |
| 收纳盒创建 | `spaces` | `spaces`、`labels`（`issueAndBind`） | 创建即发码（type=2） |
| 新家庭创建 | `authFamily` | `authFamily`（家庭/成员）、`labels`（`ensureNamespace`） | 同事务分配 4 位前缀与计数器 |
| 标签转移 | `labels` | `labels`、`items`/`spaces`（目标实体行锁，只读端口） | 关旧绑定 → 开新绑定 → 目标旧码 retired；无 409 死路 |
| 标签发码/退役 | `labels` | `labels` | 单模块事务；命名空间计数器行锁 / 码行锁 |
| 库存操作 | `items` | `items`（quantity 同步）、`audit` | 同一模块内事务 + 行锁 |
| 家庭预览确认 | `models` | `models`（审核/当前指针/工作台）、`items`（绑定/展示参数端口）、`media`（资产引用） | 精确 revision；同一事务完成审核通过、发布当前指针与物品绑定；不写审计 |
| 系统模型审核/发布、提升、硬删除 | `models` | `models`、`media`（引用） | 单模块事务 + 全局模型库写锁；发布前校验 approved/当前 profile/资产完整；删除前置引用守卫 |
| 发行物导入 / Profile cutover | `models` | `models`、`media`（暂存资产/引用）、`items`（绑定迁移端口，仅 cutover） | 全局模型库写锁；单事务全量大替换 / 原子切换；失败整体回滚 |
| 柜子删除/恢复 | `spaces` | `spaces`、`items`（位置清空/待归位） | 物品/容器进待归位；不删物品 |
| 邀请接受 | `authFamily` | `authFamily`、`audit` | 单事务建用户/凭证/成员/会话 |
| 家庭导出 | `admin` | `admin`（export_jobs）、`jobs` | 只在请求事务写 job；打包在 Worker |
| 批量操作 | `admin` | 逐项调用各模块 service | **不使用 UoW**：逐行独立事务，部分成功显式返回 |
| 家庭注销 | `authFamily` | `authFamily`、`admin`（审计）、`ops`（清理） | 每日 `ops.cleanup` 的 `family-deletion` 目标：冷静期到期后单家庭事务删除家庭/业务行/文件行与无归属用户，事务提交后删除媒体对象并写审计 |

---

## 6. 事务边界、锁顺序与并发

### 6.1 模块写操作事务边界表

| 模块 | 写操作 | 事务范围 | 隔离/锁 | 副作用（同事务） |
|------|--------|----------|---------|------------------|
| authFamily | 注册/邀请接受/恢复码/会话轮换 | 单事务 | 邀请行锁、挑战行锁、恢复码行锁；users/passkeys/recovery_codes unique 兜底 | 审计、session |
| authFamily | 成员/角色/家庭设置/所有权 | 单事务 | 行锁 family_members/families（按 id 升序） | 审计 |
| authFamily | 家庭注销 | 单事务 | 行锁 families；冷静期状态与取消 | 审计 |
| spaces | 房间 CRUD/reorder | 单事务 | 行锁 rooms（按 id 升序） | 审计 |
| spaces | 柜子创建/删除/恢复/复制 | 删除/恢复为 UoW；创建/复制单事务 + cells 批量写 | 柜体行锁；cells 按 key 排序写 | 审计、jobs（场景失效/索引） |
| spaces | 结构 apply | 显式 UoW（repeatable read） | 柜体行锁 → cells → containers → items | revision、审计、jobs、幂等 |
| spaces | 容器 create/move/order/placement/delete | create/order/placement 单事务；move/delete 为 UoW | 容器行锁 → 子容器 → 关联 items | `item_moves`、审计、jobs |
| items | 物品创建/编辑/软删/恢复/purge | 单事务 | items 行锁/版本条件更新 | 审计、jobs(search.index.item) |
| items | 物品移动 | UoW（items+spaces） | items 行锁 → 目标 cell/container | item_moves、审计、jobs |
| items | 拆分/收藏/借还/照片/模型绑定 | 单事务 | items 行锁；照片按 sort_order | 审计、jobs（按需） |
| items | 库存 take/restock/adjust | 单事务 + 行锁 | `item_inventory` FOR UPDATE → `item_lots` 按 id 升序 | stock_logs、item.quantity、审计、jobs(notify/search) |
| items | 批次 CRUD | 单事务 + 行锁 | item_inventory → item_lots | stock_logs（库存型）、审计 |
| catalog | 家庭商品 CRUD/合并 | 单事务 | 行锁 catalog_products；unique(barcode,product) | 审计 |
| catalog | 第三方商品缓存刷新/写入 | 单事务（短；HTTP 外呼在事务外） | upsert `catalog_products`（`source_ref` 部分唯一索引兜底）；`product_barcodes` 全量替换 | 无审计（只记指标） |
| catalog | 未收录负缓存写 | 单事务（短） | upsert `catalog_lookup_cache`（7 天） | 无审计（只记指标） |
| catalog | 第三方目录删除 | 单事务 | 锁 `catalog_products` 行 → `product_barcodes` → `catalog_lookup_cache` | 审计 `catalog.third_party_product.delete` |
| catalog | 商品图准备（prepare） | 无 catalog 写事务；媒体归档在媒体服务事务内 | `third_party_cache` 只读；媒体内容寻址写入 | 无 catalog 业务审计 |
| models | 模型身份与元数据、target/batch/run、revision 审核 | 单事务 | `library_state`（元数据）→ 模型/目标行锁；部分唯一索引兜底 | catalog_version、指标 |
| models | 发布、家庭预览确认、提升、硬删除 | 单事务（预览确认含绑定端口） | 全局模型库写锁 → `library_state` → 模型行锁 → 绑定端口 | catalog_version、绑定、媒体引用、指标 |
| models | 发行物导入、RuntimeProfile cutover | 单事务（cutover 含绑定端口） | 全局模型库写锁 → `library_state` → 模型按 id 升序 → 绑定端口 | catalog_version、current_release_digest、引用 |
| media | 上传完成/引用登记 | 单事务 | upload_sessions 行锁；files unique sha | jobs(media.thumbnail)、审计 |
| search | 索引 upsert/delete/reindex | 单事务（每批） | item_search_index unique item_id | 无业务审计（指标） |
| ai | 用量/配额写 | 独立短事务 | `ai_quotas` upsert 行锁；`ai_usage` 追加 | 无审计（成本指标）；配额超限审计 |
| labels | 发码/补发（POST /codes 与创建路径） | 创建路径=调用方事务；补发单事务 | 实体行 FOR KEY SHARE → 命名空间计数器 UPDATE RETURNING → 码/绑定 | 审计 codes.issue |
| labels | 转移/退役 | 单事务 | 目标实体 FOR KEY SHARE → 源码/目标旧码 FOR UPDATE（按 id 升序）→ 绑定 | 审计 codes.retire/codes.transfer |
| labels | 模板 CRUD/设默认/预览 | 写=单事务；预览/渲染=无事务（纯读） | 模板行锁；每 kind 默认唯一索引 | 审计 labels.template.* |
| labels | 打印记录写（POST /label-prints） | 一个短事务（≤100 行） | 码/绑定只读校验 + renderKey 重算；写入只追加 | 无审计（写 label_prints，避免写放大） |
| admin | 批量/导出/审计查询 | 批量逐项单事务；导出单事务 | 行锁按目标模块 | 审计、jobs |

### 6.2 全局锁顺序（所有事务必须遵守）

```text
model-library:write（advisory）→ library_state → models → model_revisions → model_targets
        → model_runs → model_batches
        → families → users → family_members → rooms → cabinets → cells → containers → items
        → codes → code_bindings → label_templates → label_prints(append)
        → item_inventory → item_lots → stock_logs(append) → catalog_products
        → product_barcodes → catalog_lookup_cache → files/file_refs → jobs → runs → job_events
```

- 标签域写路径：目标实体 `FOR KEY SHARE` → 命名空间计数器 `UPDATE ... RETURNING`（发码）/ 源码行 `FOR UPDATE` 与目标旧码行按 id 升序（转移）→ 绑定；禁止持有码锁后反向更新实体，需要实体名时在拿码锁前读取。
- 商品目录写路径按 `catalog_products` → `product_barcodes` → `catalog_lookup_cache` 取锁；第三方删除先锁商品行并校验 `version`，再删条码与负缓存；缓存刷新不在事务内做 HTTP，写事务只按 `source_ref` upsert 单行。
- 同一层级内按 `id` 升序取锁；跨模块调用必须按上表从左到右申请，禁止反向。
- 行锁只用 `SELECT ... FOR UPDATE`（必要时 `FOR UPDATE NOWAIT` 快速失败）；不使用表锁。
- 库存与结构 apply 是热点：结构 apply 锁柜体即串行化同柜编辑；库存锁 `item_inventory` 即串行化同物品库存；模型库的家庭预览确认与发布锁模型行，发行物导入与 Profile cutover 由全局模型库写锁串行化。
- 绑定写入路径（物品域）先对模型行加 `FOR KEY SHARE` 再写物品行；模型库删除与 cutover 持有模型行 `FOR UPDATE` 后再访问绑定端口，加锁方向一致。
- 死锁处理：捕获 `40P01`/序列化失败 `40001` → 仅当 UoW 选项允许且无外部副作用时重试 1 次；否则返回 409 `CONFLICT`，日志记录 `deadlock=true`。

### 6.3 语句超时与事务超时

| 操作 | `statement_timeout` | 事务超时 | 说明 |
|------|---------------------|----------|------|
| 普通 CRUD/读 | 3s | 5s | 默认 |
| 库存写 | 3s | 5s | 行锁等待包含在超时内 |
| 结构 validate | 3s | 5s | 只读 |
| 结构 apply | 10s | 15s | 大批量格位/物品；超时回滚 |
| 模型库创建/审核/发布/预览确认/提升/删除 | 5s | 10s | 单事务；失败整体回滚 |
| 发行物导入 apply | 30s | 180s | 全量替换系统集；失败整体回滚 |
| RuntimeProfile cutover | 30s | 180s | 当前值、当前指针与绑定同事务 |
| 批量操作（逐项） | 每项 3s | 每项 5s | 不做跨项事务 |
| 导出/索引/缩略图（Worker） | 30s | 单事务短 | 大批量分片/分批提交 |
| 迁移 | 单语句按需 | 显式 | 由 CLI 串行执行，见 §10 |

- 连接级默认由 `DB_STATEMENT_TIMEOUT_MS`、`DB_LOCK_TIMEOUT_MS` 与 `DB_TRANSACTION_TIMEOUT_MS` 提供（§9）；操作级预算在事务开启时设置，取两者较小值。
- 连接池：`api` 10、`worker` 5；所有事务从池中获取连接并在 `finally` 释放；`idle_in_transaction_session_timeout=30s`。
- 读路径默认不加锁；需要一致快照的读（场景聚合/管理台统计）用单条 SQL 或 `REPEATABLE READ` 只读事务。

---

## 7. Worker 实现规格

### 7.1 运行形态

- `api` 容器与 `worker` 容器共享应用代码、数据库、配置与 media 根目录；只有 `api` 面向宿主回环 `127.0.0.1:3000`，`worker` 不监听端口。
- `worker` 单进程、单并发：`WORKER_CONCURRENCY` 固定为 1，启动时校验（非 1 拒绝启动）；轮询 + 内置定时器。
- 轮询循环：`claim → execute → settle → 下一条`；空闲按 200ms→1s 指数退避；定时器到点只入队任务，不做业务处理。
- 启动恢复：`UPDATE jobs SET status='queued', stage=NULL, updated_at=now() WHERE status='running'`（单 Worker，不存在并发争用）；同时把 `runs.status='running'` 的 production Run 置 `failed`（原因 `WORKER_RESTART`）或按检查点幂等恢复，见 §8。
- 优雅停机：SIGTERM 停止领取；在途 job 最多 60s；超时把 job 释放回 `queued`（attempts 不增加）；关闭连接池前 flush `job_events`。
- 模型渲染经内部协议提交给独立 renderer；renderer 不可用或超时按模型任务失败处理，不降级为占位图。
- 条码解析与商品图准备发生在 API 请求路径，不进入 `jobs`：解析一次逻辑查询最多 2 次 HTTP 尝试（网络/超时/5xx 重试 1 次，429/4xx 不重试），失败即停；商品图下载有独立超时、大小与格式上限，失败只返回 warning。系统不排后台补录、缓存预取或图片重试任务。

### 7.2 领取 SQL（自研 PG 表轮询）

```sql
WITH picked AS (
  SELECT id FROM jobs
  WHERE status = 'queued' AND run_at <= now()
  ORDER BY priority DESC, run_at ASC, id ASC
  FOR UPDATE SKIP LOCKED
  LIMIT 1
)
UPDATE jobs j
SET status = 'running', attempts = j.attempts + 1, stage = 'starting', updated_at = now()
FROM picked
WHERE j.id = picked.id
RETURNING j.*;
```

- 领取在单事务内完成；同事务把关联 production Run 置 `running`（若 API 入队时已创建 `runs` 行）并追加 `job_events(event='progress', stage='starting')`。
- `job_events` 由 Worker 与任务状态变更**同事务**追加（`seq = COALESCE(MAX(seq),0)+1` 或使用 advisory lock 串行化；单 Worker 下 `UPDATE ... RETURNING` 即可）。事件保留 24h。
- 任务 payload 只放 ID 与最小参数；不放照片/文件内容；日志与事件不写用户内容全文。

### 7.3 重试、退避与死信

| 项 | 规则 |
|----|------|
| 可重试 | 网络错误、超时（非用户取消）、短时锁冲突、供应商 5xx/限流（按能力策略）、文件系统瞬时错误 |
| 不可重试 | 校验失败、格式不支持、权限/家庭不存在、payload 非法、用户取消 |
| 退避 | `delay = min(base * 2^(attempts-1), 10min) + jitter(0~20%)`；`base` 按任务类型（默认 30s；`media.thumbnail` 5s；`search.index.item` 2s） |
| 上限 | `max_attempts` 默认 3（任务表可覆盖：搜索索引 3、模型生成 2、导出 2、清理 1） |
| 死信 | 超过上限置 `dead`，保留 `payload`、`last_error`（`{code,message,stage,retryable}`）；计入指标与问题中心设计契约，不新增问题存储/API，不发送远程告警 |
| 死信重放 | 仅离线数据管理 CLI（同事务：`status='queued', attempts=0, finished_at=NULL`，保留原 payload，写审计 `ops.job_replay`）；Web 任务视图只读、不提供重放入口 |
| 取消 | `queued` 直接置 `canceled`；`running` 由取消 API 写 `jobs.cancel_requested_at=now()`，Worker 在检查点检测后置 `canceled` 并写 `finished_at`；**不新增状态、不写 last_error 占位**。终态任务取消返回 409 `JOB_NOT_CANCELABLE` |
| 超时 | handler 用 `AbortController` + `withTimeout(timeoutMs)`；超时视为可重试错误（模型生成若已产生不可逆外部成本则不重试，记录 `retryable=false`） |

> 迁移补充：`jobs.cancel_requested_at timestamptz NULL` 列与索引见迁移 `0010_jobs_cancel_requested.sql` 与[生成字典](../backend/schema.generated.md)；`jobs.status` 仍只有 `queued/running/done/dead/canceled`。

### 7.4 handler 契约

```ts
type JobHandler = (ctx: JobContext) => Promise<JobResult>;
interface JobContext {
  job: ClaimedJob;              // id, type, payload, attempts, familyId, requestId
  withTransaction<T>(work: (tx: SystemTx) => Promise<T>): Promise<T>;              // 系统作用域短事务
  withFamilyTransaction<T>(familyId: string, work: (tx: Tx) => Promise<T>): Promise<T>; // 家庭作用域短事务
  signal: AbortSignal;          // 超时/取消
  progress(input: JobProgressInput): Promise<void>;  // 同事务追加 job_events + 更新 jobs
  logger: Logger;               // 带 requestId/familyId/jobId
}
interface JobResult { result?: Record<string, unknown>; }         // 写入 jobs 完成状态与 job_events(done)
```

- handler 依赖通过注册工厂闭包注入（如 `createWorkerHandlers()`），`JobContext` 不承载 service 容器；handler 只能调用模块 service，不得直接取连接写表。
- Worker 组合根装配内容生产链、Harness 与渲染客户端后才注册 `clay.generate`/`clay.render`/`clay.review`/`clay.continue`（共用内容链服务，起草完成时回调模型库登记候选 revision）；AI 网关关闭或配置不完整时仍注册这些类型，处理器以 `AI_UNAVAILABLE`（不可重试）显式死信，任务不会停留在 `queued`。
- handler 必须幂等：以 `jobs.id` + 业务幂等键（如 `fileId`、`runId`、`itemVersion`）吸收重复投递；重复执行不得重复扣费/重复发布。
- handler 只写自己负责的表（§7.5），业务表经 service；同一 handler 的多次事务失败可留下部分产物，但必须可重入清理/重建（幂等键覆盖）。
- 长任务分段：每段提交事务并更新进度；不在一个事务内跑满超时。模型阶段检查点写入 `runs.checkpoint` 与 `run_steps`，Worker 重启后复用已通过检查的步骤。
- **任务宿主的家庭作用域事务**：家庭任务（`jobs.family_id != null`）可调用 `withFamilyTransaction(familyId, work)` 打开家庭作用域短事务；Worker 没有登录用户上下文，宿主按「家庭 owner 成员快照」构造 `FamilyScope`（`resolveJobFamilyScope`），审计归属可追溯到 owner。系统任务（`family_id = NULL`）**不得**使用家庭入口（`JOB_FAMILY_SCOPE_UNAVAILABLE`），需要按家庭 fan-out 时显式调用 `withSystemFamilyTransaction(familyId, work)`（只允许系统任务，作用域同样是该家庭 owner 快照，家庭集合由 handler 自行约束，如提醒扫描只处理查询到的到期家庭）；家庭任务借用系统入口返回 `JOB_FAMILY_SCOPE_INVALID`，`familyId` 与任务归属不一致返回 `JOB_FAMILY_CROSS_ACCESS`。以上错误均不可重试，由 Worker 进入死信，不允许用空作用域继续写数据。作用域解析只读 `families`/`family_members` 两表。
- `waiting_human`：handler 把 Run 置 `waiting_human` 后正常结束 job（`done` + `result.waitingHuman=true`）；人工决定后由 `clay.continue` 或新的模型任务恢复（见 §8）。`waiting_human` 有 TTL（默认 7 天，`runs-retention` 清理目标内的 `expireWaitingHumanInTransaction`）：到期自动 canceled、清检查点、删除工作区，之后不再豁免任务保留清理；Run 进入终态时检查点正文在状态迁移同一 SQL 内清空，并调用终态清理端口（Clay 工作区）——中断恢复先把遗留 running Run 收敛为 failed 再重新排队任务，任务 canceled/dead 终态也会在同一事务内把关联生产 Run 收敛到终态。

### 7.5 任务类型表

| job type | payload | 执行内容（service 调用） | 写入表（经 service） | 幂等键 | 超时 | 可重试 |
|----------|---------|--------------------------|----------------------|--------|------|--------|
| `media.thumbnail` | `{fileId, variants}` | 解码/重编码/生成缩略图/预览 | `files`（派生）、`file_refs` | `fileId+variant` | 30s | 是 |
| `media.gc` | `{slice}` | 清理过期上传/孤儿对象/过期参考源 | `files`、`upload_sessions` | 时间片 | 60s | 是 |
| `clay.generate` | `{runId}` | 创建/恢复 production Run，执行六阶段（创作→校验→编译→渲染→评价→草稿）；评价阻断时停在 `needs_revision`/`check_incomplete`；起草完成回调模型库登记候选 revision | 内容链工作内容/检查点、`runs`、`run_steps`、`files`、`model_revisions`/`model_runs`/`model_targets`（经模型库端口） | `runId` | 15min + 清理 | 预算内可重试 |
| `clay.render` | `{modelId, contentDigest, viewSetVersion, params}` | 重算缩略图/五视图派生资产 | 媒体文件与 revision 资产引用（经模型库端口登记） | `contentDigest+compilerVersion+viewSetVersion+rendererVersion+params` | 5min | 是 |
| `clay.review` | `{runId, checkVersion}` | 评价重试 Run：AI 多模态自检证据写回内容链与媒体资产；评价不可用时只保留 `check_incomplete`，不产生可审核候选 | `runs`、`run_steps`、`files`（证据） | `runId+checkVersion` | 5min | 是 |
| `clay.continue` | `{runId, decisionSeq}` | 用户继续或检查重试后恢复 production Run，在同一 Run 内继续修订 | 内容链工作内容/检查点、`runs`、`run_steps`、`files` | `runId+decisionSeq` | 15min + 清理 | 是 |
| `search.index.item` | `{familyId, itemId, itemVersion}` | 读取物品+位置+别名→分词/拼音/向量→upsert | `item_search_index` | `itemId+itemVersion` | 10s | 是 |
| `search.reindex.family` | `{familyId, indexVersion}` | 分批重建索引 | `item_search_index` | `familyId+indexVersion` | 30min | 是（可续跑） |
| `ai.storage_advice` | `{familyId, scope, snapshotVersion?}` | 家庭收纳快照→Harness 只读多步→文字建议 → Run output | `runs`、`run_steps` | 请求幂等键 | 60s | 是 |
| `ai.memory.aggregate` | `{scope}` | 聚合已批准模型/审查模式→系统记忆 | `system_memory`、`runs` | 时间片 | 60s | 否（幂等覆盖） |
| `export.family` | `{familyId, format, filters}` | 收集数据/照片→打包→`export_jobs` 就绪 | `export_jobs`、`files`（导出包） | 请求幂等键 | 10min | 是 |
| `notify.reminder.scan` | `{types}` | 按家庭时区派生提醒→`notifications` upsert（`dedupe_key=kind:targetId:windowIndex`）；窗口内 `dismissed` 免打扰，条件变化/窗口到期重新生成 | `notifications`、`reminders` | 家庭+本地日期+类型+窗口索引 | 60s | 是 |
| `ops.cleanup` | `{targets}` | 目标全集唯一来源 `OPS_CLEANUP_TARGETS`（媒体过期/引用对账、jobs/runs/idempotency 保留、auth-throttle、auth-pair、lifecycle-expired、admin-import、export-retention、items-trash、spaces-trash、family-deletion、notifications-retention、audit-retention、history-retention、render-retention、model-library）；`runs-retention` 先收尾超 TTL 的 `waiting_human` Run（自动取消 + 回收工作区/检查点）与终态 Run 残留，再删除过期行；`media-references` 软删超宽限期无引用文件但保护非终态 Run 资产；`admin-import`/`export-retention` 释放 `file_refs` 的导入上传/导出 owner 并软删无引用文件；`spaces-trash` 到期回收站柜子/收纳盒逐行物理删除（保存点隔离，RESTRICT 阻塞行跳过计数）；`family-deletion` 到期家庭物理删除（单家庭事务 + 事务提交后删媒体对象，受开关+备份门控制）；`notifications-retention`/`audit-retention`/`history-retention`/`render-retention` 分别清理通知（已读 90 天/未读 180 天）、审计（365 天）、历史记录（移动/流水/已归还借还/AI 用量 365 天，purged 文件行 90 天）与渲染终态对象（终态任务 30 天/离线客户端 7 天），按表按批写清理审计；`model-library` 清理工作台终态操作数据（终态 run 90 天、终态 target/batch 30 天；清 run 先置空 revision 的 `registered_by_run_id`，清 target 先删其 run，清 batch 仅置空 `target.batch_id`，不写业务审计）；未知目标或缺端口直接失败（不静默 skipped），执行后逐目标写 `job_events` | 各表（仅删除策略允许行）、`auth_login_attempts`、有界数据表、`audit_logs`、`model_targets`/`model_runs`/`model_batches`、`runs.checkpoint`、`admin_import_uploads`、`export_jobs`、`families`/`users` | 日期+目标 | 5min | 是 |

### 7.6 内置定时器

| 定时器 | 周期 | 行为 |
|--------|------|------|
| 清理 | 每小时/每日 | 入队 `ops.cleanup`、`media.gc`（不同 target） |
| 提醒扫描 | 15 分钟 | 入队 `notify.reminder.scan`（按家庭本地日界） |
| 搜索对账 | 每日 | 入队 `search.reindex.family` 或对账任务（`search.index.reconcile`，可并入 ops.cleanup） |
| 系统记忆 | 每周/事件 | 入队 `ai.memory.aggregate` |
| 备份/校验/演练 | 不在应用内 | 宿主 `ops` 的 systemd timer 执行（见[宿主 ops 实现](./host-ops.md)与[备份与恢复](../operations/backup-restore.md)） |

- 定时器只用幂等键（`type + 时间片`）入队，重复触发不重复执行；单 Worker 无调度锁。
- 提醒阈值单一来源：家庭设置 `inventory.lowRatio`/`inventory.expiringWarnDays`（默认 25%/30 天），物品 `low_threshold` 可覆盖；`reminders` 只存 `enabled` 与类型，不重复阈值/窗口。
- 时区：服务端 UTC；家庭时区存 `families.settings.timezone`；提醒按家庭本地日界计算；DST 不存在的时间跳过、重复时间只触发一次。

---

## 8. jobs / runs / run_steps 运行模型与人工闸门

### 8.1 jobs 状态机

见[数据与接口契约](./data-and-api.md) §3.2。实现要点：

- `queued` 是唯一排队状态；不存在 `pending`。
- `running` 只能由 claim SQL 进入；`done/dead/canceled` 为终态；终态写 `finished_at`、`last_error`（失败时）与结果摘要。
- `jobs.progress/stage` 由 handler 的 `progress()` 更新；`job_events` 同事务追加。
- `cancel_requested_at` 由取消 API 写入；Worker 检查点检测后置 `canceled`（终态不可逆）。
- `dead` 保留 payload 与错误，等待离线数据管理 CLI 重放；Web 任务视图只读与取消。

### 8.2 runs 状态机与运行时摘要

| 项 | runtime Run | production Run |
|----|-------------|----------------|
| 创建 | API 在调用 AI 时创建（`kind=runtime`，`job_id=NULL`，`status=running`） | API 入队时与 job 同事务创建（`kind=production`，`job_id` 非空，`status=queued`） |
| 步骤 | 不写 `run_steps` | 每一步写 `run_steps`（model/tool/human/stage）与检查点 |
| 终态 | `done/failed/canceled` + `output` 摘要 | 同左；人工闸门时 `waiting_human` |
| 保留 | 摘要保留 30 天 | `run_steps` 30 天；`runs` 摘要保留 90 天 |
| 审计 | 记录 capability/callVersion/provider/cost 到 `ai_usage` | 同左 + `run_steps` 证据 |

- `runs.waiting_human` 只能由 production handler 在闸门点设置；`waiting_reason` 取值：`family_preview`、`human_approval`、`sampling_review`、`model_action`。模型 Run 的具体用户动作由工作内容状态（`generating`/`checking`/`ready_for_confirmation`/`needs_revision`/`check_incomplete`）区分。
- 目录审批和抽检等人工闸门动作的事务：
  1. 校验 Run 状态 `waiting_human`（否则 409 `RUN_NOT_WAITING_HUMAN`）；
  2. 家庭模型的预览确认与系统模型的审核/发布不在本闸门内执行：起草完成时内容链回调模型库登记候选 revision，模型库 Run 进入终态；随后的审核、当前指针与绑定属于模型库命令。
  3. 需要继续修订时（内容链报告 `needs_revision`）同事务入队 `jobs(clay.continue)`；检查未完成时只允许 `clay.review` 重试；Run 状态迁移仍由内容链负责，模型库 Run 在等待期间保持 `running`。
  4. 模型库的审核命令只改 revision 的当前审核状态并收束 target；发布是独立命令，发布条件在发布时重新校验。
- Job/SSE 的 `runStatus` 与本规则同源：`waiting_human` 时 job 可 `running` 或 `done(result.waitingHuman=true)`；恢复后 `runStatus` 依次为 `running → done|failed|canceled`。
- 家庭预览确认走模型库命令：候选 revision 必须属于本模型、`pending_review`、RuntimeProfile 为当前值、资产完整；同一事务内把审核状态置 `approved`、设置 `current_revision_digest`、经绑定端口切换被生成物品绑定与展示参数、target 置 `done`、推进目录版本。用户补充反馈后继续同一内容生产 Run；`needs_revision` 与 `check_incomplete` 保留工作内容，`check_incomplete` 只能重试检查。终止清理按[数据与接口契约](./data-and-api.md)执行。
- 系统模型由管理员在模型库工作台审核并发布；不存在离线审批、发布或快照端点。

### 8.3 人工闸门 API 映射

| 闸门 | 入口 | 权限 | 写入 |
|------|------|------|------|
| 家庭预览确认并绑定 | `POST /models/:modelId/preview-confirm` | 家庭写成员（家庭作用域） | revision 审核 approved、`current_revision_digest`、被生成物品绑定与实例参数、target `done`、目录版本（同一事务；不写审计） |
| 系统模型审核 | `POST /models/:modelId/revisions/:contentDigest/review` | 管理员 | revision 审核当前状态与 target 收束 |
| 系统模型发布 | `POST /models/:modelId/publish` | 管理员 | `current_revision_digest`、`published_at/by`、目录版本；不迁移既有绑定 |
| 继续修订 / 检查重试 | `POST /models/runs/:runId/continue` / `.../check` | 管理者 | 经内容链端口恢复同一 Run；不写模型库发布状态 |
| 提升 / 硬删除 / 发行导入 / Profile cutover | `/models/:id/promote`、`DELETE /models/:id`、`/admin/model-library/*` | 管理员 | 见[模型库实现级详细设计](./model-library.md) §4、§7、§8 |

---

## 9. 配置注册表

> 启动时由 `packages/backend/src/config.ts` 用 Zod 解析；缺失/非法立即失败。所有键为环境变量（部署级），家庭级设置见[数据与接口契约](./data-and-api.md) §5.1。
> `AI_*` 段由共享 `parseAiEnv`/`AiEnvSchema`（`packages/shared/src/ai/env.ts`）独立解析后合并，不在全局 EnvSchema 中重复定义；其余键由全局 EnvSchema 校验。两段说明见[数据与接口契约](./data-and-api.md) §5.2，避免双来源漂移。

| 键 | 类型 | 默认 | 必填 | 生效层级 | 所属模块 | 说明 |
|----|------|------|:----:|----------|----------|------|
| `NODE_ENV` | 枚举（development / test / production） | `production` | 是 | 部署 | 全局 | 影响日志/安全默认值 |
| `PUBLIC_ORIGIN` | origin url | — | 是（api/worker） | 部署 | authFamily | WebAuthn RP ID / Origin 校验 / Cookie 域 / 二维码载荷；必须 https（仅本机回环允许 http）、无 path/query/fragment/尾斜杠/凭据，启动即校验；`cli` 进程不需要 |
| `DATABASE_URL` | url | — | 是 | 部署 | db | PostgreSQL 连接串（必须为 postgres/postgresql URL） |
| `MEDIA_ROOT` | path | `/data/files` | 否 | 部署 | media | MediaStore 根目录；生产必须挂载可写卷（`/readyz` 校验） |
| `CDN_BASE_URL` | url | 空 | 否 | 部署 | media/clay | 公开媒体与模型资产的 CDN 基址；非空时为 http(s) 绝对 origin（无 path/query/fragment/凭据，尾部斜杠归一化），空值保持同源私有路径。只由 API 组合根在注册路由前注入 URL 生成；Worker/CLI 保持同源路径。站点资源基址 `VITE_ASSET_BASE_URL` 与该键互不推导 |
| `PG_POOL_SIZE` | int 1–50 | `10` | 否 | 部署 | db | API 连接池；worker 固定 5 |
| `DB_STATEMENT_TIMEOUT_MS` | int ≥100 | `15000` | 否 | 部署 | db | 连接级语句超时；操作级预算取较小值 |
| `DB_LOCK_TIMEOUT_MS` | int ≥100 | `2000` | 否 | 部署 | db | 连接级锁等待超时 |
| `DB_TRANSACTION_TIMEOUT_MS` | int ≥100 | `20000` | 否 | 部署 | db | 连接级事务超时 |
| `DB_IDLE_IN_TRANSACTION_TIMEOUT_MS` | int ≥100 | `30000` | 否 | 部署 | db | 空闲事务超时 |
| `SESSION_TTL_DAYS` | int 1–90 | `30` | 否 | 部署 | authFamily | 会话闲置/滑动上限（天） |
| `SESSION_ABSOLUTE_DAYS` | int 30–365 | `90` | 否 | 部署 | authFamily | 会话绝对上限（天，从创建时间起算） |
| `SESSION_COOKIE_SECURE` | bool | `true` | 否 | 部署 | authFamily | Secure + `__Host-` Cookie；仅本机 HTTP 开发可设 `false` |
| `AUTH_THROTTLE_WINDOW_SECONDS` | int 60–86400 | `900` | 否 | 部署 | authFamily | 登录失败固定窗口（秒） |
| `AUTH_ACCOUNT_FAILURE_LIMIT` | int 2–100 | `10` | 否 | 部署 | authFamily | 账号维度失败阈值（同时要求来源 IP 下限） |
| `AUTH_ACCOUNT_DISTINCT_IP_MIN` | int 1–10 | `2` | 否 | 部署 | authFamily | 账号锁定所需不同来源 IP 数下限（防单 IP DoS） |
| `AUTH_PAIR_FAILURE_LIMIT` | int 1–100 | `10` | 否 | 部署 | authFamily | 账号+IP 维度失败阈值 |
| `AUTH_IP_FAILURE_LIMIT` | int 2–1000 | `30` | 否 | 部署 | authFamily | 来源 IP 维度失败阈值 |
| `AUTH_LOCK_BASE_SECONDS` | int 1–3600 | `30` | 否 | 部署 | authFamily | 短期锁定基础退避（秒） |
| `AUTH_LOCK_MAX_SECONDS` | int 60–86400 | `900` | 否 | 部署 | authFamily | 短期锁定退避上限（秒，必须 ≥ 基础值） |
| `UPLOAD_MAX_BYTES` | int | `104857600` | 否 | 部署 | media | 单文件上限（默认 100MB）；共享上传契约另以 100MiB 为绝对值上限 |
| `MEDIA_QUOTA_BYTES` | int | `21474836480` | 否 | 部署 | media | 家庭媒体配额（20GB） |
| `SSE_MAX_CONN_PER_PROC` | int 1–256 | `64` | 否 | 部署 | api/jobs | 每 API 进程 SSE 上限 |
| `API_HOST` | string | `127.0.0.1` | 否 | 部署 | api | API 监听地址；容器内为 `0.0.0.0`，宿主只发布回环 `127.0.0.1:3000` |
| `API_PORT` | int 1–65535 | `3000` | 否 | 部署 | api | API 监听端口 |
| `TRUSTED_PROXY_CIDRS` | CIDR 列表 | 空 | 否 | 部署 | api | 仅登记经部署验证的入口代理 peer（服务器 ops 的宿主 Caddy 到 `127.0.0.1:3000` 的固定路径）；默认不信任代理；不得以任意 hop 数、布尔全信任或整个共享应用网段替代固定 peer |
| `LOG_LEVEL` | enum | `info` | 否 | 部署 | observability | 日志级别 |
| `OTEL_ENABLED` | bool | `false` | 否 | 部署 | observability | 可选追踪 |
| `AI_ENABLED` | bool | `true` | 否 | 部署 | ai | 部署级 kill switch（默认开启） |
| `AI_PROVIDER_PRIMARY` | enum | `deepseek` | 否 | 部署 | ai | 主 Provider |
| `AI_PROVIDER_FALLBACK` | enum | `mimo` | 否 | 部署 | ai | 直接回退 Provider（addition-only） |
| `AI_BASE_URL` | url | — | 否 | 部署 | ai | Provider 网关地址 |
| `AI_FALLBACK_BASE_URL` | url | —（缺省回落 `AI_BASE_URL`） | 否 | 部署 | ai | 回退 Provider 基地址（MiMo 直连可选） |
| `AI_API_KEY` | secret | — | 否（兼容别名） | 部署 | ai | `AI_PRIMARY_API_KEY` 的兼容别名；优先主密钥 |
| `AI_PRIMARY_API_KEY` | secret | — | 是（AI 开启时） | 部署 | ai | 主 Provider 密钥；仅服务端 |
| `AI_FALLBACK_API_KEY` | secret | — | 否 | 部署 | ai | 回退 Provider 密钥；仅服务端 |
| `AI_MODEL_CHAT/VISION/EMBED` | string | 按 Provider | 否 | 部署 | ai | 能力模型名；chat/vision/embed 分别配置 |
| `AI_MODEL_AUTHOR` | string | —（复用 `AI_MODEL_CHAT`） | 否 | 部署 | ai | 作者模型（`model.author`）独立路由；独立作者模型不自动回退，避免静默换模型或跨供应商发错模型名 |
| `AI_AUTHOR_PLAN_REASONING_EFFORT` | 枚举（low/high/max） | —（作者 Profile 默认 `max`；部署常用 `high` 降思考预算） | 否 | 部署 | ai/clay | 作者首次调用（`phase=plan`，尚无工具结果）的思考强度覆盖；只对 `model.author` 生效，评价模型不读取；Provider 不具备思考协议能力时适配器不发送该参数；强度只影响推理预算，不改变工具轮次/阶段规则 |
| `AI_AUTHOR_TOOL_REASONING_EFFORT` | 枚举（low/high/max） | —（作者 Profile 固定 `max`） | 否 | 部署 | ai/clay | 作者收到工具结果后调用（`phase=tool`，写源码/修正）的思考强度覆盖；全流程默认 `max`，不做工具轮降档；Provider 不具备思考协议能力时不发送 |
| `AI_AUTHOR_REASONING_EFFORT` | 枚举（low/high/max） | — | 否 | 部署 | ai/clay | 阶段思考强度的兼容覆盖键；两个阶段专用键未配置时同时作用于 plan/tool，专用键优先。新部署使用上两行 |
| `AI_AUTHOR_MAX_OUTPUT_TOKENS` | int 1–384000 | `384000`（作者 Profile） | 否 | 部署 | ai/clay | 作者单次输出 token 上限；思考与正文共享该预算，必须容纳 max 思考与完整源码；单次调用超时 600 秒，仍受 Run 1800 秒墙钟约束 |
| `AI_EVALUATION_MAX_OUTPUT_TOKENS` | int 1–384000 | `384000` | 否 | 部署 | ai/clay | 评价单次输出 token 上限；结构化 JSON 与可能共享预算的思考必须容纳在内；预算耗尽产生可重试的 `review_output_truncated`（检查未完成，不写 revision）；部署按评价输出实际长度配置，不写死代码、不按环境分支 |
| `AI_MODEL_PRICE_INPUT_MICROS_PER_MILLION_TOKENS` | int | `0` | 否 | 部署 | ai | 输入 token 单价（micros / 百万 token） |
| `AI_MODEL_PRICE_OUTPUT_MICROS_PER_MILLION_TOKENS` | int | `0` | 否 | 部署 | ai | 输出 token 单价（micros / 百万 token） |
| `AI_MODEL_PRICE_IMAGE_MICROS` | int | `0` | 否 | 部署 | ai | 图片单价（micros / 张） |
| `CATALOG_ENABLED` | bool | `true` | 否 | 部署 | catalog | 部署级目录开关；关闭时不发起外部调用，家庭商品、系统商品与永久缓存仍可读 |
| `CATALOG_BASE_URL` | url | `https://route.showapi.com/66-22` | 否 | 部署 | catalog | ShowAPI 66-22 完整接入点地址（含 `/66-22`）；缺省使用官方地址，配置时须写完整地址 |
| `CATALOG_API_KEY` | secret | — | 否 | 部署 | catalog | ShowAPI appKey；仅服务端使用，不写日志、不下发前端 |
| `MODEL_GENERATION_ENABLED` | bool | `true` | 否 | 部署 | clay | 家庭模型生成总开关 |
| `MODEL_MAX_DOC_BYTES` | int | `262144` | 否 | 部署 | clay | 模型文档（Source/IR）序列化体积上限 |
| `MODEL_MAX_TRIANGLES` | int | `120000` | 否 | 部署 | clay | 单模型面数预算 |
| `MODEL_WORKER_CONCURRENCY` | int 1–2 | `1` | 否 | 部署 | clay | 模型派生渲染内部并发上限；与任务宿主并发独立 |
| `EMBEDDING_ENABLED` | bool | `false` | 否 | 部署 | search | 语义检索开关 |
| `EMBEDDING_MODEL` | string | — | 否 | 部署 | search | 向量模型；切换需整表重建 |
| `INDEX_VERSION` | int | `1` | 否 | 部署 | search | 索引版本；变更触发重建 |
| `SEARCH_SYNONYM_VERSION` | string | `v1` | 否 | 部署 | search | 同义词/词典版本 |
| `JOB_POLL_INTERVAL_MS` | int 100–5000 | `500` | 否 | 部署 | jobs | Worker 轮询间隔 |
| `JOB_MAX_ATTEMPTS` | int 1–10 | `3` | 否 | 部署 | jobs | 默认重试上限 |
| `JOB_TIMEOUT_MS` | int | `1950000` | 否 | 部署 | jobs | 兜底任务超时（32.5min；必须大于作者 Run 的 1800s 墙钟，给渲染/评价/落库留余量） |
| `WORKER_SHUTDOWN_GRACE_MS` | int | `60000` | 否 | 部署 | jobs | 优雅停机在途等待 |
| `WORKER_CONCURRENCY` | int | `1` | 否 | 部署 | jobs | Worker 任务宿主并发；固定为 1，`worker` 启动时校验（>1 拒绝启动） |
| `WORKER_SCHEDULERS_ENABLED` | bool | `true` | 否 | 部署 | jobs | 内置定时器总开关；关闭后 `media.gc`/`ops.cleanup`/搜索对账等不再自动入队 |
| `MEDIA_GC_INTERVAL_MS` | int ≥60000 | `3600000` | 否 | 部署 | jobs/media | `media.gc` 定时器周期（默认 1h） |
| `OPS_CLEANUP_INTERVAL_MS` | int ≥60000 | `86400000` | 否 | 部署 | jobs/ops | `ops.cleanup` 定时器周期（默认 24h） |
| `SEARCH_REINDEX_INTERVAL_MS` | int ≥60000 | `86400000` | 否 | 部署 | jobs/search | `search.reindex.family` 对账/重建周期（默认 24h） |
| `RETENTION_JOBS_DAYS` | int 1–3650 | `30` | 否 | 部署 | jobs/ops | 终结态任务保留天数（级联 `job_events`/关联 Run） |
| `RETENTION_RUNS_DAYS` | int 1–3650 | `90` | 否 | 部署 | jobs/runs | 终结态 Run 保留天数 |
| `RETENTION_IDEMPOTENCY_DAYS` | int 1–3650 | `7` | 否 | 部署 | api/jobs | 过期幂等键保留天数（按 `expires_at`） |
| `FAMILY_DELETION_ENABLED` | bool | `false` | 否 | 部署 | authFamily/ops | 家庭注销冷静期到期执行总开关；关闭时 `family-deletion` 目标只报告 skipped、不删除数据 |
| `FAMILY_DELETION_BACKUP_CONFIRMED` | bool | `false` | 否 | 部署 | authFamily/ops | 备份门确认；与上一项同时为真才执行物理删除（开启前置：`ops backup` + `ops verify` 已验证 OSS 备份） |
| `OPS_OPERATOR_ID` | string | — | 是（CLI 运行时，含只读 `status`） | 部署 | admin/cli | 离线数据管理 CLI 的 operator 身份；写命令写审计，`status` 不写库 |
| `OPS_CONTROL_SOCKET` | path | `/run/guiwei-ops/control.sock` | 否 | 部署 | admin/ops | 宿主机本机控制代理的 Unix socket（`guiwei-ops-control.service` 监听）；API 只读挂载运行目录，队列/状态目录不进入容器；路径不进入日志/响应 |
| `BACKUP_ENCRYPTION_KEY` | secret | — | 否 | 部署 | ops | 备份加密（宿主脚本使用） |

- `families.settings` 由 `FamilySettings` schema 校验；部署级开关优先于家庭级；成员可用性存 `family_members.ai_enabled`。
- 商品目录外呼需要 `CATALOG_ENABLED`、家庭 `settings.catalog.enabled` 与 `CATALOG_API_KEY` 同时就绪；`CATALOG_BASE_URL` 缺省为官方完整接入点，可按部署覆盖。任一开关或凭据缺失时只读家庭商品、系统商品与永久缓存，不发起外呼，也不写负缓存。
- 运维中心读取契约：API 经 `OPS_CONTROL_SOCKET` 调用本机控制代理，读取脱敏状态投影并提交固定低风险请求；队列/状态文件不挂载到 API 容器（ADR-179）。代理协议、动作白名单与降级语义见[数据与接口契约](./data-and-api.md) §7.16 与[宿主控制面](../operations/control-plane-design.md) §3.4；发布、回滚、恢复、演练仅 `ops` CLI。
- 密钥只来自环境变量/挂载 secret（0600）；不写日志、不入库、不进入镜像。配置变更需重启；`/readyz` 校验配置已验证。

---

## 10. 迁移、种子与离线数据管理

### 10.1 迁移工具与规则

- 迁移文件：`packages/backend/migrations/NNNN_<slug>.sql`，只前进、幂等（`IF NOT EXISTS`/`DO $$` 守卫），不依赖 down 脚本；由 `apps/cli migrate` 以 `pg_advisory_lock` 串行执行。
- 数据库最低前提 PostgreSQL 15（唯一索引 `NULLS NOT DISTINCT` 语义）；部署与 CI 统一使用 PostgreSQL 17。迁移中不得使用 15 以下语法或依赖 16+ 特性。
- **初始迁移拆外键**：`0002–0008` 只建表、CHECK、partial unique 与本表索引，**不写任何跨表 `REFERENCES`**；全部外键统一在 `0009_foreign_keys.sql` 用 `ALTER TABLE ... ADD CONSTRAINT` 添加。此后每个新迁移必须可单独在空库顺序执行；`0009` 是初始建库的最后一步。
- 迁移不在 API/Worker 进程内执行：部署时由宿主 `ops deploy --release <tag>` 在容器替换前串行执行迁移包（咨询锁、Expand/Contract、前向兼容）；迁移失败即中止部署，旧版本继续服务；schema 成功后不因应用回滚而回退。发布与恢复边界见 §10.5。
- 兼容：expand-contract；新增列可空/带默认；回填分批（≤5k/批）；索引 `CREATE INDEX CONCURRENTLY`；CHECK 先 `NOT VALID` 再 `VALIDATE`。
- 数据迁移：JSONB 结构版本升级（当前 `guiwei.cabinet/2`）、历史 `cell_key` 位置映射一次性迁移；迁移记录写入 `cabinet_structure_revisions.migration_report`。Clay 旧 v1 模型内容不迁移、不转换：按“数据可重建”策略删除后以 IR v2 重建，不保留 v1 适配或双格式路径。
- 回滚：应用回滚到上一 release 的镜像与站点；schema 不随应用回滚、只保证向前兼容；数据损坏从 OSS 备份经 `ops restore` 恢复；禁止依赖 down migration、禁止 `docker compose down -v`。

### 10.2 迁移登记与结构检查

迁移清单不手写：执行顺序 = `packages/backend/migrations/` 目录排序；已应用记录 = `schema_migrations`；历史 = git。已发布迁移文件不再修改（运行器校验和拒绝改动）。逐列结构由[生成字典](../backend/schema.generated.md)导出；结构变更执行见[迁移检查单](../backend/migration-checklist.md)。

> **空库全量迁移测试**：`ops test --profile db` 从空库执行 `0001→latest`（embedding 开/关两套）并断言结构快照与 7 条不变量；另用兼容夹具执行增量迁移。`0009` 前不得有跨表 `REFERENCES`，否则空库执行会在建表阶段失败。测试只经 `ops test` 编排（见[CI 测试策略](../operations/ci-test-strategy.md)）。

### 10.3 种子数据（离线数据管理 CLI）

| 数据 | 来源 | 命令 |
|------|------|------|
| 系统分类 | 仓库内 JSON（`packages/backend/seed/categories.json`，空数组表示无系统分类） | `seed` |
| 21 个 canonical 模型基线与内容库 | 版本化 Clay 配方、示例与黄金五视图，工程维护 | `clay library sync` |
| 系统模型当前集 | 由管理员在模型库工作台执行发行物导入建立；种子不写系统模型 | 无离线命令 |
| Profile/工具开关默认 | `packages/harness/profiles/*` 注册表 | `seed profiles` |

- 种子只写系统级内容库与配置数据（`family_id NULL`）；不含任何家庭业务数据与模型发布状态；重复执行幂等（contentHash/唯一键）。
- 生产环境禁止导入演示家庭数据；系统内容必须可编译、可渲染并通过质量门，不用占位模型填补。
- 发布产物包含由同一份种子定义渲染的 `seed-<release-id>.tar.gz`：`packages/backend/src/seed/sql.ts` 把分类/商品定义渲染为事务化、幂等的 SQL（稳定 ID 由 `seed/ids.ts` 生成，与 TypeScript 种子写入同口径），随 `ops ci` 打包并在 `ops deploy --fresh-db` 时由 psql 执行，不依赖目标主机的 Node/CLI；空分类合法，商品目录缺省使用内置 24 条。

### 10.4 离线数据管理 CLI（无 Web 入口）

| 命令职责 | 作用 | 审计 action |
|----------|------|-------------|
| `migrate` | 串行迁移 + 版本校验 | `ops.migrate` |
| `seed [level]` | 系统级种子（分类、canonical 模型内容、Profile/工具开关；`empty/minimal/demo/edge/stress` 为数据档位，家庭数据永不由种子写入） | `ops.seed` |
| `status` | 只读检查数据库健康与迁移状态，不写审计 | — |
| `clay library sync` / `seed profiles` | Clay Library 内容与 Profile 种子 | `ops.seed` |
| `jobs replay --job <id>` | 死信重放（重置为 `queued`、`attempts=0`，保留原 payload） | `ops.job_replay` |
| `search reindex` | 全量/按家庭重建检索索引 | `ops.search_reindex` |
| `models render --model <id> --content-digest <sha256>` | 重建缩略图/五视图派生资产 | `ops.model_render` |
| `gc` | 强制清理（同 Worker GC，但可指定目标） | `ops.gc` |
| `model-library export / import stage|preview|apply / status / profile preflight|cutover`（`library` 为同命令组别名） | 系统模型发行物导出为 ZIP 单包（`release.json` + `assets/<sha256>.bin` + `SHA256SUMS`）、导入暂存/预演/全量替换应用、RuntimeProfile preflight 与原子 cutover、发行链只读状态；环境级操作，由宿主 `ops library` 转交 | `ops.model_library_*` |

- 入口：应用级 CLI（`apps/cli`，安装后为 `guiwei <command>`）；具体命令名、参数与退出码以 CLI 注册表为准，本文只约定职责与审计 action。
- 数据管理命令以部署 operator 身份执行，所有命令（含只读 `status`）必须带 `--operator` 或 `OPS_OPERATOR_ID`；写命令写 `audit_logs`（`result` 成功/失败），`status` 不写库。退出码：0 成功、1 运行失败（配置/迁移/种子/数据库/发行链冲突或缺口）、2 用法错误；不提供交互式提示，便于审计与自动化。模型库的审核、发布、提升与家庭绑定命令只由管理员/成员在 Web 工作台执行；发行物导出与全量替换导入、RuntimeProfile preflight/cutover 是环境级操作，同时提供管理员 Web 入口与宿主 `ops library|model-library`（经本 CLI），两者复用同一 release/profile 服务与事务语义。
- 发行物命令：`model-library export [--out <file.zip>]` 导出当前系统集 ZIP（`--out` 必须为 `.zip`；缺省文件名 `model-library-<manifestDigest 前 8 位>.zip`）；`model-library import stage|preview|apply --artifact <zip|dir|tar.gz|oss://>` 分别暂存资产、只读预演（存在冲突时退出码 1）、按 `--plan-digest` 与 `--yes` 应用；`model-library status` 只读状态；`model-library profile preflight|cutover` 处理运行时配置。ZIP 编解码与包校验由共享契约 `release-package` 唯一实现，CLI 与管理员 Web 入口复用；ZIP 归档时间戳不参与身份，发行物身份以 `manifestDigest` 为准。
- 旧目录与 `.tar.gz/.tgz` 仅作为 `--artifact` 的兼容读取输入（也接受 `oss://` 前缀），读取后走同一暂存/预演/应用路径，不再作为导出格式；发行物 ZIP 的保存、传输与 OSS 归档由运维在宿主处理。
- 宿主发布、备份、恢复、演练、回滚等交付命令统一经 `ops`（`ops deploy`/`ops backup`/`ops restore`/`ops drill`/`ops rollback`），不在本 CLI 定义；模型库发行物由 `ops library export|import` 生成/消费，以 ZIP 单包（`release.json` + 资产字节 + `SHA256SUMS`）保存与传输，OSS 归档由运维在宿主处理；`ops deploy` 与回滚只切应用版本，不导入模型库发行物。

### 10.5 发布、回滚、备份与恢复的边界

**发布与恢复不属于应用后端**。API 进程只提供业务读写、任务入队与只读状态投影；管理台只展示状态并提交固定低风险队列操作。宿主 `ops` 是公网变更的唯一入口：公开 11 个核心运维子命令（含 `test`），`ci` 为构建兜底、`agent` 为 systemd 内部入口，站点原语由 `deploy`/`rollback` 内部调用，CDN 与维护态由受支持的 `ops cdn` / `ops maintenance` 提供；具体参数、退出码、幂等与补偿见[宿主 ops 实现](./host-ops.md)。

- **构建与发布分离**：GitHub Actions 在语义化 tag 上由 `release-light.yml`/`release-heavy.yml` 构建 api/worker 镜像（app 资产）、renderer 镜像、站点 tar、迁移包、`SHA256SUMS` 与 `build-info.json` 并上传 GitHub Release；`ci.yml` 执行 `ci` 与 `docs` 检查，`db-pr.yml` 对数据库面 PR 执行 `db` 检查，`warm.yml` 只预热缓存。VPS 不构建镜像、不安装前端依赖、不从源码发布。实现见[CI 与发布实现](./ci-workflows.md)。
- **三个应用镜像**：发布产物包含 api、worker 与 renderer 镜像；运行面为 api/worker/postgres，renderer 由可选 override 提供；不存在 CLI 镜像或其它应用镜像。
- **部署**：`ops deploy --release <tag>` 校验 Release 产物与 `SHA256SUMS`/`build-info.json`，生成部署前 OSS 备份并远端校验，按版本顺序执行迁移包，加载三个应用镜像并单实例替换，最后做健康检查与关键旅程冒烟；任一阶段失败保持旧版本并记录补偿。部署流程见[部署设计](../operations/deployment-design.md)与[公网环境运维手册](../operations/production-runbook.md)。
- **回滚**：应用回滚只切回上一 release 的镜像与站点版本；数据库只保证前向兼容，不向下迁移；数据损坏从 OSS 备份经 `ops restore` 恢复。禁止手工复制站点、手工切符号链接、手工改清单、`docker compose down -v`。
- **备份与恢复**：生产以 OSS 为唯一全量备份存储；每日备份 + 部署前备份，保留 30 天，季度从 OSS 解冻、下载、隔离恢复并记录 RTO/RPO；RPO ≤24h、RTO ≤4h。未启用 OSS 的 dev 以隔离本地归档完成备份、校验、一次性实例演练与隔离恢复预演并标注偏差。备份、校验、演练、恢复只经 `ops backup`/`ops verify`/`ops drill`/`ops restore`，实现见[备份与恢复](../operations/backup-restore.md)。
- **无任意入口**：应用不提供部署、回滚、恢复、演练端点，也不执行任意 shell 或接受任意命令/路径。管理台运维中心只读状态/任务/存储；备份、校验、清理与 CDN 证书续期由 owner 提交到固定低风险队列，再由宿主 `ops agent` 按白名单执行；发布、回滚、恢复、演练只能由人在受控终端执行 `ops`。

---

## 11. 日志、指标与健康检查

### 11.1 结构化日志字段

| 字段 | 说明 |
|------|------|
| `ts` / `level` / `msg` | UTC 毫秒时间、级别、事件 |
| `requestId` | 贯穿请求/任务/审计；异步任务记录提交时 requestId |
| `traceId` / `spanId` | 可选追踪 |
| `familyId` / `userId` / `memberId` | 内部 ID，不记录姓名/邮箱 |
| `module` / `action` | 如 `inventory` / `stock.take` |
| `jobId` / `runId` / `stage` | 异步关联；模型库命令另记 `modelId`/`contentDigest`/`catalogVersion` |
| `status` / `latencyMs` / `errorCode` | 请求/任务结果 |
| `route` / `method` | API 日志 |

- 不记录：Cookie、token、密码/恢复码、邀请 token、AI Key、OSS key、完整用户内容、上传文件内容、Source 全文与图片字节；用户内容只记录长度/哈希。
- 脱敏：pino 字段 `redact` 清单覆盖 Authorization/Cookie/密码/token/恢复码/API key/OSS key/连接串；自由文本消息与错误 `name/message/stack` 经文本脱敏，未知错误对象不序列化自定义字段；审计摘要写库前按敏感键递归脱敏，失败不改变业务判定。
- 审计与运行日志分离：`audit_logs` 入库且不被运行日志轮转影响；模型库命令不写 `audit_logs`。revision、审核当前状态、当前指针与发行物摘要由模型库保留，不随内容链 Run 清理。

### 11.2 指标词典

| 指标 | 类型 | 标签 | 用途 |
|------|------|------|------|
| `http_requests_total` | counter | route,method,status_class | RED |
| `http_request_duration_seconds` | histogram | route,method | P50/P95/P99 |
| `sse_connections` / `sse_disconnects_total` | gauge/counter | — | 长连接 |
| `jobs_total` / `jobs_failed_total` / `jobs_dead_total` | counter | type,status | 任务健康 |
| `jobs_queued` / `jobs_oldest_queued_age_seconds` | gauge | type | 积压（统一 queued 命名） |
| `job_duration_seconds` | histogram | type,stage | 阶段耗时 |
| `runs_total` / `runs_failed_total` / `runs_waiting_human` | counter/gauge | kind,capability | Run 健康与闸门积压 |
| `model_library_published` / `model_library_drafts` / `model_library_pending_review` / `model_library_profile_stale` / `model_library_asset_missing` / `model_library_binding_dangling` | gauge | scope | 模型库当前状态 |
| `model_library_imports_total` / `model_library_cutovers_total` / `model_library_catalog_version` | counter/gauge | result | 发行与切换结果、目录版本 |
| `ai_calls_total` / `ai_cost_micros` / `ai_errors_total` / `ai_quota_used` | counter | capability,provider,status | AI 成本 |
| `catalog_lookups_total` / `catalog_hit_ratio` | counter/gauge | source,result | 目录 |
| `search_duration_seconds` / `search_zero_results_total` | histogram/counter | mode | 检索 |
| `media_bytes` / `media_files` | gauge | kind | 存储 |
| `pg_connections` / `pg_locks_waiting` / `pg_db_size_bytes` | gauge | — | 数据库 |
| `disk_used_ratio` | gauge | mount | 磁盘 |
| `web_vitals` / `model_load_failed_total` / `scene_first_frame_ms` | 上报 | platform,page | 前端体验 |

- 指标经内部 `/ops/metrics`（仅内网/SSH）暴露；不通过公网；指标命名以本章词典为唯一来源。
- 系统不发送远程告警，管理员经管理台与 `ops status` 主动查看；死信、备份失败与模型任务异常计入问题中心设计契约，但不新增问题存储/API/页面。

### 11.3 健康检查与停机

| 项 | 语义 |
|----|------|
| `/healthz` | 进程存活；不检查依赖；200 文本 `ok` |
| `/readyz` | PG 可连接、迁移版本匹配、`MEDIA_ROOT` 可写、`jobs` 可读；成功只返回固定 `ok`，失败 503 只返回固定 `not ready`，响应保留 request ID。原始数据库错误、主机路径和迁移详情只进入受限脱敏诊断，不进入公网响应 |
| renderer 健康 | 独立内部健康样本；renderer 不可用不改变 API `/readyz`，只让模型任务显式失败 |
| API SIGTERM | 停止新连接 → 在途请求 ≤30s → 关闭 SSE（发结束事件）→ 关闭连接池 |
| Worker SIGTERM | 停止领取 → 在途 job ≤60s，超时释放回 `queued`（attempts 不增）→ 关池 |
| Worker 启动 | `running → queued`；`running` production Run 置 `failed(WORKER_RESTART)` 或按 checkpoint 恢复（见 §8） |
| CLI migrate | 咨询锁串行；成功后更新 schema 版本；失败退出码非 0 |

---

## 12. 测试分层与 BR→验收映射

### 12.1 分层与唯一入口

所有测试、扫描与质量门禁只由 `ops test` 编排（本地与 GitHub Actions 共用同一入口）；`ops ci` 是本地 release bundle（构建 + 校验清单）的构建兜底，传输与部署由部署链消费，不是测试入口。profile 为 `fast`/`ci`/`db`/`render`/`e2e`/`docs`/`release`；本地可用 `--profile` 选择范围，PR 与 tag 使用固定 profile 清单。独立测试脚本、包级测试命令与直接调用 runner/扫描器均不属于受支持入口。profile 的范围、时长预算与阻断策略以[CI 测试策略](../operations/ci-test-strategy.md)为准。

| 层级 | 后端主要范围 | 覆盖 profile |
|---|---|---|
| unit | 领域纯函数、共享算法、校验、状态机与属性测试 | `fast`/`ci`/`release` |
| integration | PostgreSQL 事务/行锁/UoW/唯一约束、空库迁移与 Expand/Contract、service/API 副作用与故障路径 | `db`/`release` |
| contract | Problem+JSON、幂等、ETag、分页、SSE、OpenAPI 与跨包 schema | `ci`/`release` |
| e2e | 真实 API、数据库、Worker、Renderer 与隔离浏览器关键旅程 | `e2e`/`release` |
| security | 授权矩阵、secret 扫描、依赖/供应链扫描、上传与限流负向 | `ci`/`release` |
| docs | 链接、生成同步、文档站构建 | `docs`/`release` |

### 12.2 BR→验收映射（按模块）

| 需求域 | BR | 主要验收用例 |
|--------|----|--------------|
| 身份/家庭/偏好 | BR-101～106 | E2E-AUTH-01、SEC-AUTH-01、SEC-SESS-01、CT-03/11；邀请过期/用尽/撤销、恢复码一次性、登录锁定与冷却、会话闲置/绝对过期、撤权后 401 |
| 空间/结构 | BR-201～207 | E2E-SPACE-01、MT-STR-01～14、PT-CELL-01～03、PT-STR-01～02；A→B→A、并发 409、容量只展示 |
| 物品/集合/状态 | BR-401～409 | E2E-ITEM-01、E2E-SEARCH-01、CT-02/04/05；位置唯一/待归位、拆分守恒、借还状态、照片主图顺延、历史事件 |
| 库存/批次/提醒 | BR-501～505、BR-1101～1105 | E2E-INV-01/02、PT-INV-01～04、CT-07/08；超取 409、FEFO、批次汇总、低库存/临期口径、提醒去重 |
| 商品目录/条码 | BR-601～605 | E2E-SCAN-01、SEC-CAT-01、CT-28～30；校验位、一次逻辑查询/≤2 次 HTTP/缓存命中 0 外呼、永久缓存整条覆盖、负缓存 7 天、prepare 图片下载与 SSRF/格式限制/最后一张、第三方删除 If-Match/审计/删后重查；合并/批量导入导出（扩展） |
| 检索/AI | BR-701～706、BR-1001～1009 | E2E-SEARCH-01、E2E-AI-01、CT-12/31/32；Top1/Top3 评测集、AI 关闭/失败明确错误、用户主动选择关键词路径、找物答案忠实度、目录与 AI 字段静默合并、`item.model.find` 轮次/次数/8 秒与至少一次工具、`/ai/model-suggestion` 空建议 reason、自动绑定仅 AI 新建且失败不回滚、手动新建不触发 |
| 媒体/模型 | BR-801～806、BR-901～910 | E2E-MEDIA-01、CT-09/10/13/19/20/22～27；上传状态机/秒传/配额、Clay Source/IR v2 校验与渲染黄金样例、六阶段生成与四个作者工具（内部 render）、评价阻断、技术门禁 + AI 视觉自检 + 家庭预览确认→当前指针与物品绑定、系统模型管理员审核发布、硬删除引用守卫、家庭→系统提升、双向全量发行与 RuntimeProfile cutover、50 件常见家庭物品人工盲评 ≥80% 可辨识（[模型评价](../backend/model-evaluation.md)） |
| 提醒/事件/多端 | BR-1101～1105 | CT-14/15、E2E-PWA-01；SSE 续传、任务取消、ETag 304、离线只读 |
| 管理台/数据管理 | BR-1201～1210 | E2E-EXPORT-01、CT-11/16；分页/排序/筛选、批量逐项结果、导出任务、审计、第三方目录删除、CSV（P1） |
| 运维/质量 | BR-1301～1308 | `ops test` 的 `ci`/`db`/`render`/`e2e`/`release` profile；迁移 dry-run、恢复演练、契约/权限/并发/性能门禁（发布/备份语义见[运维与交付](../operations/README.md)） |

### 12.3 测试与质量门禁选择

```text
ops test --profile fast            # 改动范围 typecheck/lint + 相关单测
ops test --profile ci              # 全仓 typecheck/lint/单测 + 站点构建 + secrets 扫描
ops test --profile db              # 一次性 PostgreSQL、空库迁移、兼容矩阵、后端集成
ops test --profile render          # Clay 编译/渲染回归与 Worker/Harness
ops test --profile e2e             # 完整栈 + 隔离浏览器关键旅程
ops test --profile docs            # 链接、生成同步、文档站构建
ops test --profile release         # tag 上的完整阻断档（见 CI 测试策略）
ops ci                             # 构建兜底流水线，不是测试入口
```

---

## 13. 不变量与失败策略（实现层）

| 编号 | 不变量 | 实现/检测 |
|------|--------|-----------|
| BIM-1 | 所有请求/任务有 `requestId`，日志/错误/审计/任务可关联 | 中间件 + handler 上下文 |
| BIM-2 | 所有 repository 方法强制 `FamilyScope`；无作用域查询编译期/评审阻断 | 类型 + ESLint 规则 + 集成测试 |
| BIM-3 | 写操作幂等：同键不重复副作用 | 幂等中间件 + 唯一索引 + 测试 |
| BIM-4 | 跨模块写只经 UoW/service；无跨模块 SQL | 代码评审 + 架构测试（导入边界） |
| BIM-5 | API 进程不执行 >2s 的 CPU/外部调用；长任务在 Worker | 超时监控 + 任务清单 |
| BIM-6 | 迁移 expand-contract，破坏性变更分两次发布 | `db` profile 迁移矩阵 |
| BIM-7 | 越权/跨家庭不泄露存在性（404/403 统一） | 授权矩阵测试 |
| BIM-8 | 异步副作用失败不回滚已提交业务，但可重试/可观测 | 故障注入 + 死信计数指标 |
| BIM-9 | AI 只提议工具/草稿，Harness 执行；AI 不可发布/写业务 | 工具白名单测试 |
| BIM-10 | 生产 AI 只用 `jobs+runs+run_steps`；运行时 Run 只写 `runs` 摘要 | 状态机测试 |
| BIM-11 | 容量只展示：任何写入不因容量拒绝 | 负向集成测试 |
| BIM-12 | 模型库命令不写 `audit_logs`；系统模型审核发布、提升、发行导入导出与 Profile 切换只由管理员在模型库工作台执行，无离线审批或发布入口 | 路由清单/权限测试 + 写表边界检查 |
| BIM-13 | 发布、回滚、备份、恢复、演练只经宿主 `ops`；应用无对应 HTTP 入口 | 路由清单 + 网络边界检查 |
| BIM-14 | 问题中心只保留设计契约，运行面无独立存储/API/页面；不发送远程告警 | 路由/表清单检查 |
| BIM-15 | 运行面只有 api、worker 与 renderer 三个应用镜像；基础栈为 api/worker/postgres，renderer 由可选 override 提供 | 发布产物清单 + 部署校验 |
| BIM-16 | AI 新建的模型建议与绑定不在物品创建事务内：建议只读产生 code，绑定为创建成功后的 best-effort 二次写，失败不回滚物品；手动新建不自动绑定 | 事务边界检查 + 失败注入 |

失败策略：外部能力（目录、联网搜索、非关键 AI）失败返回明确的不可用或降级结果且不阻塞录入、查看与关键词找物；模型建议失败不阻塞物品保存，自动绑定失败不回滚物品；模型生成、模型库发布、发行导入、Profile cutover 与恢复按各自 fail-closed 语义处理，不伪造成功。数据库/磁盘故障进入显式不可用（`/readyz` 失败、写 503/507）；**不静默降级**：任何能力关闭/降级返回明确 `mode/fallback` 或错误码。

---

## 14. 交叉引用

- 数据表/端点/错误码：[数据与接口契约](./data-and-api.md)
- 领域语义与不变量：[领域模型](../backend/domain-model.md)
- 任务与事件概念：[任务与事件](../backend/jobs-and-events.md)
- 认证与会话：[认证与安全](../backend/auth-and-security.md)
- 媒体与模型概念：[媒体与模型](../backend/media-and-models.md)
- 模型库实现级详细设计：[模型库](./model-library.md)
- 模型/AI 实现入口：[模型与 AI](./model-and-ai.md)
- 模型生成器实现：[Clay 模型生成器实现级设计](./clay-model-generator-design.md)
- 前端消费：[前端实现](./frontend.md)、[UI 契约矩阵](./ui-contract-matrix.md)
- 观测与运维：[可观测与运维](../backend/observability-and-ops.md)、[恢复与可观测](../operations/recovery-observability-design.md)
- 运维与交付：[运维与交付](../operations/README.md)、[宿主 ops 实现](./host-ops.md)、[CI 与发布实现](./ci-workflows.md)、[CI 测试策略](../operations/ci-test-strategy.md)、[部署设计](../operations/deployment-design.md)、[备份与恢复](../operations/backup-restore.md)
- 模型专题：[模型格式](../backend/model-format.md)、[模型生成](../backend/model-generation.md)、[模型评价](../backend/model-evaluation.md)、[模型管理](../backend/model-management.md)
- 需求：[需求分析](../requirements-analysis.md)、[后端开发需求](../backend/requirements.md)

## 附录：模块职责与事务边界速查

| 模块 | 主要职责 | 不承担 |
|---|---|---|
| `authFamily` | 认证、会话、邀请、恢复码、角色与审计 | 业务数据读写 |
| `spaces` | 房间、柜体、格位、结构与容器放置 | 库存数量与模型渲染 |
| `items`（含 `inventory`、`notify`） | 物品、照片、库存批次、流水、低库存、提醒与通知 | 结构布局、模型生成 |
| `catalog` | 家庭商品、条码解析与第三方缓存 | 物品创建、模型目录与内容生产 |
| `models` | 模型身份、revision、工作台、审核发布、目录投影、发行链、Profile 切换、权限谓词与引用守卫 | 内容生成/编译/渲染/评价、物品绑定、媒体字节 |
| `clay` / `media` | 内容生产链执行与评价证据、上传与媒体引用 | 模型身份、发布状态、目录、Harness 通用执行内核、UI 状态 |
| `search` | 索引管线、检索与投影查询 | 业务事实写入 |
| `ai` | Harness 适配、网关、配额与工具注册 | 业务写入、质量判定 |
| `admin`（含 `home`） | 只读聚合、审计查询、固定低风险队列投影 | 跨模块业务写、任意 shell、发布/恢复 |
| `jobs` / `runs` | 队列、Run、`run_step`、事件与取消 | 业务规则与模型质量判定 |

事务边界：一个业务命令对应一个 UoW 或一个模块内事务；跨模块写入只通过 service 端口或明确的跨模块 UoW 编排，不在 repository 层复制不变量。内容链负责工作内容、执行与评价证据；模型库负责 revision 登记、审核当前状态、当前发布指针与目录；家庭预览确认是唯一把候选 revision 同时设为当前指针并切换被生成物品绑定的原子操作。
