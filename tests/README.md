# tests/ — 跨包测试与测试基础设施

本目录承载不属于单个包内部的测试层级、夹具与测试数据工厂。包内纯函数测试与被测代码同目录
（`src/**/*.test.ts`），由根命令 `pnpm -w test:unit` 统一运行；本目录的测试使用独立命令，
避免单元测试被数据库、浏览器或网络耗时拖慢。

## 目录与职责

```text
tests/
├─ helpers/
│  ├─ test-environment.ts   测试库连接串解析与安全校验（仅本机回环测试库，脱敏日志）
│  ├─ test-database.ts      独立 schema 的数据库工厂、只回滚事务、连接上限、遗留 schema 回收
│  ├─ fastify-inject.ts     Fastify inject 辅助（结构化契约，不引入 fastify 依赖）
│  ├─ api-client.ts         API 行为测试客户端（cookie/幂等/If-Match/problem+json/ETag/分页）
│  └─ sse-test.ts           SSE 解析、流式连接、断线重连与 Last-Event-ID 续传工具
├─ fixtures/
│  ├─ identity.ts           家庭/角色夹具（owner/admin/editor/viewer）与双家庭越权夹具
│  ├─ clock.ts              可注入时钟（手动推进，禁止用 sleep 等真实时间）
│  └─ seeds.ts              五档种子导入接口占位（后端种子命令就绪后替换实现）
├─ setup/
│  └─ global-setup.ts       集成测试前置：测试库连通性校验 + 过期遗留 schema 回收
├─ integration/             集成冒烟用例（数据库工厂 + 夹具/辅助契约）
├─ unit/                    API 基座与矩阵自测（独立配置运行，见下文命令）
├─ e2e/                     统一 E2E 入口与旧回归脚本迁移基线（node tests/e2e/run.mjs）
├─ security/                全量角色矩阵、行为用例骨架、OpenAPI 对齐工具
├─ contract/                端点契约与 OpenAPI 校验（pnpm -w test:contract，待接入）
├─ perf/                    k6 场景与报告（待接入）
└─ a11y/                    axe 无障碍扫描（待接入）
```

`tests/unit/` 当前包含 API 基座自测（`api-client`、`sse-test`、`role-matrix`）与 **110 个行为用例 todo**
（`api-behavior-skeleton`：幂等/If-Match/IDOR/self/AI 开关/限流/P1），通过独立配置
`tests/vitest.api-baseline.config.ts` 运行。
根 `vitest.config.ts` 尚未包含 `tests/**`（把 tests 纳入根门禁由工程门禁任务处理）；接入前不要假设
`pnpm -w test:unit` 会执行本目录测试。

## 集成测试（数据库）

- **连接方式**：只连接本机 SSH 隧道映射的开发库 `127.0.0.1:5432`（数据库名必须包含 `test`）。
  隧道由 `scripts/dev` 提供：`pnpm -w dev:db:tunnel`（Start/Stop/Status/Restart）。
- **连接串来源**：环境变量 `GUIWEI_TEST_DATABASE_URL` 优先；其次 `DATABASE_URL_TEST`；
  最后读取仓库外本机 secrets 文件 `../secrets/db.env` 的 `DATABASE_URL_TEST`。
  解析层会拒绝非回环主机、非 5432 端口与不含 `test` 的数据库名，日志只输出脱敏地址（不含密码）。
- **隔离方式**：每个测试文件创建独立 schema（带创建时间戳），`search_path` 指向该 schema，
  `afterAll` 回收；用例级数据隔离使用只回滚事务，不共享可变状态。
- **收集范围**：`tests/integration/**`（跨包测试基建自检）与 `packages/*/test/integration/**`
  （包内迁移/UoW/仓储集成测试，由包自带 test/support 管理连接与 schema 重置）都经根命令串行执行。
- **资源上限**：连接池默认 4、硬上限 5；`fileParallelism=false` + `maxWorkers=1` 保证文件串行；
  所有语句带 30s 语句超时与 5s 锁超时，卡住时快速失败。
- **遗留回收**：进程被强杀时 schema 可能残留，globalSetup 会回收创建时间超过 2 小时的 `guiwei_test_*` schema。
- **测试库串行锁**：globalSetup 通过 PostgreSQL advisory lock（key `0x67756977`）在整个测试运行期持有运行锁，
  同一开发机同一时刻只允许一个集成测试进程操作测试库；后启动者等待锁（默认最多 120s，
  `GUIWEI_TEST_DB_LOCK_TIMEOUT_MS` 可调），超时给出持有者 pid 与可操作错误。进程崩溃时连接断开自动释放，
  不会残留死锁。锁只新增 1 个连接，连接上限仍为 5。
- **安全边界**：测试不保存真实家庭隐私数据；不访问外部网络；不得把连接串指向部署实例。

```powershell
pnpm -w dev:db:tunnel     # 启动/检查本机 SSH 隧道（devops 提供）
pnpm -w test:integration  # 集成测试（串行、连接 ≤5、自动等待测试库运行锁）
```

配置文件为 `tests/vitest.integration.config.ts`，与根 `vitest.config.ts`（单元测试）互不影响。
根 `package.json` 的 `test:integration` 指向该配置；门禁 `integration` 阶段执行前会探测 5432 端口。
空间域真实链路套件（P3b 行为/授权/幂等/CAS，使用数据库运行锁）：
`pnpm -w exec vitest run --config tests/security/spaces/vitest.spaces.config.ts`。

> **真实链路套件前置（必做）**：先构建后端产物，确保 `packages/backend/dist` 与源码同步：
> `pnpm --filter @guiwei/backend build`。`apps/api` 组合根直接引用 `@guiwei/backend` 的 dist 导出，
> 若 dist 落后于源码会出现 `createInboxCountPort is not a function` 一类**环境假失败**（非测试/业务缺陷）。
> 只跑包内单元测试不会自动重建 dist；集成/真实链路执行前显式构建，或先跑一次根 `pnpm -w build`。

物品/媒体真实链路套件（P3c/P3f 行为/ETag/回收站/上传下载/配额）：
`pnpm -w exec vitest run --config tests/security/items/vitest.items.config.ts`。
P9 扩域真实链路套件（catalog/media/notify/admin，均需先构建 backend dist）：`pnpm -w exec vitest run --config tests/security/{catalog,media,notify,admin}/vitest.*.config.ts`。\n\n检索真实链路套件（P3g `/search`/建议词/索引可见性/限流/AI 降级）：
`pnpm -w exec vitest run --config tests/security/search/vitest.search.config.ts`。
并发验证探针：`node tests/setup/db-lock-probe.mjs`（可用 `GUIWEI_LOCK_HOLD_MS`/`GUIWEI_TEST_DB_LOCK_TIMEOUT_MS`
验证等待与超时语义；不属于门禁）。

## 测试数据与夹具

- 家庭/角色夹具：双家庭 × 四种角色，ID 为固定合法 UUID，跨家庭 ID 不重叠；只提供数据形状，
  不复制权限矩阵（角色与权限以 `packages/shared` 契约为权威）。
- 可注入时钟：固定/手动推进，时间相关断言不得 sleep。
- 种子接口：五档 `minimal/demo/edge/stress/empty`，固定随机种子（`deriveRandomSeed`）与稳定 ID；
  后端种子命令就绪前 `loadSeedFixture` 显式抛错，不允许用空数据冒充成功。

## 并发与资源约束

- 单元测试默认 `maxWorkers=2`；集成测试串行（`maxWorkers=1`、`fileParallelism=false`），数据库连接数 ≤5。
- 同一开发机同一时刻只允许一个集成测试进程操作测试库：根 `pnpm -w test:integration` 已由 globalSetup
  运行锁自动串行；**直接运行包内集成配置**（`packages/*/test/vitest.integration.config.ts`、
  `apps/*/test/vitest.integration.config.ts`）目前不持有该锁，需与根命令错开时间段，或在该配置的
  globalSetup 中接入 `tests/helpers/db-run-lock.ts` 的 `acquireTestDatabaseRunLock()`。
- E2E 串行执行，同一时间只允许一个浏览器实例；重型截图/性能脚本运行前检查进程锁。
- 测试数据库只连接本机 SSH 隧道（`localhost:5432`），禁止连接部署实例或开发主机以外的数据库。

## 安全约束

- 浏览器自动化必须通过 `apps/web/scripts/isolated-browser.mjs` 的 `launchIsolatedBrowser()`；
  禁止系统 Edge/Chrome、禁止 headed 浏览器；测试结束必须在 `finally`/退出路径关闭浏览器。
- 测试不得输入真实密码或凭据，不得访问需要系统登录的地址，不得依赖外部网络。
- 测试数据使用生成色块与固定随机种子，不包含真实家庭隐私数据。

## API 行为测试基座

- `helpers/api-client.ts`：fetch 测试客户端（cookie 会话、`X-Request-Id`、`Idempotency-Key`、
  `If-Match`/`If-None-Match`、problem+json 解析、超时、ETag 304、游标分页）；基础地址强制本机回环。
- `helpers/sse-test.ts`：SSE 增量解析（分块/CRLF/注释/多行 data）、事件收集、断线重连与
  `Last-Event-ID` 续传工具。
- `security/role-matrix.ts`：**95 例**全量角色 × 写端点矩阵（覆盖 data-and-api §7 全部写端点与
  六类权限标签、14 个模块），按 ADR-155 修订后标记**幂等必填 37 / If-Match 必填 21 / P1 边界 10**；
  跨家庭 IDOR 基线 **18 例**、self ownership **2 例**；提供路径归一化、OpenAPI 端点 + 元数据双向对齐与覆盖统计。
  已与 OpenAPI **148 操作**（95 写 + 53 读）端点 100% 匹配，且 `x-permission`/
  `x-idempotency-key-required`/`x-if-match-required` 元数据 **0 差异**。
- `security/behavior-cases.ts`：行为用例骨架数据——幂等重放 **37**、If-Match 冲突 **21**（冲突码按端点：
  `STRUCTURE_CONFLICT`/`STOCK_CONFLICT`/`CONFLICT`；version 递增按端点区分）、IDOR **18**、self ownership **2**、
  AI 可用性三态开关 **9**、限流/配额 **13** 组（429 带 `Retry-After` + Problem.requestId；存储配额 20GiB）、
  P1 边界 **10**（仅权限/404 最小面）。`unit/api-behavior-skeleton.test.ts` 注册为 **110 个 todo**，
  P3 后端落地后转真实用例。
- `security/reconcile-openapi.mjs`：OpenAPI 端点与 `x-*` 元数据双向对齐报告工具（见下方命令）。
- 与 contracts 分工：contracts 负责 schema 级（请求/响应 schema、OpenAPI 一致性）；qa 负责行为级
  （认证/角色、幂等重放、ETag/If-Match、SSE、IDOR、限流），只消费契约 DTO，不定义第二套 schema。

## 命令

```powershell
pnpm -w test:unit          # 单元测试（含工作区结构自检）
pnpm -w test:integration   # 集成测试（本机测试库 + 测试数据工厂 + 包内迁移/UoW 集成测试，串行）
pnpm -w test:contract      # 契约测试（OpenAPI 与共享 schema 就绪后接入）
pnpm -w test:e2e:smoke     # E2E 冒烟（隔离浏览器，预留占位）

# API 行为测试基座自测（本地 mock server，无后端/数据库依赖）
pnpm -w exec vitest run --config tests/vitest.api-baseline.config.ts
pnpm -w exec tsc -p tests/tsconfig.api-baseline.json --noEmit

# 权限矩阵 ↔ OpenAPI 对齐报告（默认成功输出；--strict 差异非 0 时退出 1）
node tests/security/reconcile-openapi.mjs
node tests/security/reconcile-openapi.mjs --json
node tests/security/reconcile-openapi.mjs --strict
node tests/security/reconcile-openapi.mjs --openapi path/to/openapi.json
```

对齐状态（2026-11-09 ADR-155 修订后复核）：OpenAPI 已登记 **148 操作（95 写 + 53 读）**，矩阵 95 个写端点
**端点 100% 匹配**；`x-permission` 95/95、`x-idempotency-key-required` 37 个 true、`x-if-match-required` 21 个 true，
**元数据 0 差异**，`--strict` 退出 0。契约门禁已在 task-12 接线（`test:contract:reconcile`）；
任何端点或 `x-*` 元数据变更都会让 `--strict` 重新出现差异，属预期信号：先同步规格/OpenAPI/矩阵与行为骨架、
重新生成并运行 reconcile 收敛后再放行。`--json` 输出端点与元数据差异清单，供脚本/CI 消费。

权威测试分层与门禁：`AGENTS.md` §9 与 `docs/architecture/implementation/test-orchestrator.md`；
浏览器自动化安全规范：`docs/architecture/test-automation-safety.md`；
门禁与并发护栏：`ops test`（profile、并发与单实例约束见 `AGENTS.md` §9）。
