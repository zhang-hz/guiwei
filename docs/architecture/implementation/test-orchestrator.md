# 测试编排与报告实现

本文定义 `ops test` 唯一测试入口的实现契约：模块边界、适配器注册与执行契约、profile 组合、本机锁、超时、退出码与报告字段。测试分层、profile 语义与门禁口径以[CI 测试体系](../operations/ci-test-strategy.md)为准；宿主命令分发见[宿主 ops 实现](./host-ops.md)；代码注释与文档生成边界见[代码注释规范](./code-documentation.md)。

## 1. 边界与不变量

- **入口不是 runner**：`ops test` 负责选择、依赖准备、本机隔离、运行、聚合与报告；底层 pnpm/tsc/oxlint/vitest/vite/VitePress 与扫描器只作为适配器内部命令。
- **profile 是固定集合**：`fast`/`ci`/`preview`/`db`/`render`/`e2e`/`docs`/`docs-full`/`release` 九个 profile 的组成、预算与资源不可由命令行增删。
- **适配器只包装现有工具**：适配器声明命令、前置、超时与资源，不实现断言、不重写测试配置、不改业务源码。
- **无证据不通过**：未执行、超时、日志缺失、结果无法解析或报告不完整均按失败处理，不产生“没跑但绿灯”。
- **失败不降级**：不自动重试、不把 error 降为 warning、不通过跳过审计或减少用例换取通过。
- **严格串行**：同一 profile 内适配器按声明顺序执行，适配器内部步骤也串行；全机同一时间只允许一个运行。
- **现场保留**：每次运行的报告与日志按 runId 归档，不被后续运行覆盖；失败记录不因重跑成功而消失。

## 2. 模块与依赖

入口与辅助模块位于 `scripts/ci/`，由 `infra/prod/scripts/ops.sh` 的 `test` 子命令分发。分发层只解析 Node 运行时（优先 `.nvmrc` 对应的 nvm 安装，其次 PATH）并 `exec` 入口，不复制参数、锁或报告逻辑。

| 模块 | 职责 | 依赖方向 |
|---|---|---|
| `ops-test.mjs` | 参数解析、profile 校验、Git/工具链上下文、运行编排、退出码 | 只依赖 Node 内置模块与同目录辅助模块 |
| `profiles.mjs` | 八个固定 profile 的组成、预算、资源、scope 与 partial 语义 | 依赖 `registry.mjs` 校验适配器 id |
| `preview-build.mjs` | 预览 bundle 编排：调用 `preview` profile、同源校验、确定性打包与摘要 | 依赖 Node 内置模块、`git`/`tar` 与 `ops.sh` 的 `test` 分发；不导入 Web 源码 |
| `registry.mjs` | 适配器元数据聚合、唯一性校验、占位条目与查询视图 | 依赖 `adapters/*.mjs`；不依赖入口 |
| `changes.mjs` | Git 改动识别、工作区包映射、单测过滤与 Web 改动文件 | 只依赖 Node 内置模块与 git 命令 |
| `runner.mjs` | 本机锁、runId、子进程组执行、超时、适配器结果与汇总 | 依赖 `changes.mjs` 的原因码；不依赖入口 |
| `reporting.mjs` | report/meta/JUnit 生成与人类可读摘要 | 依赖 `changes.mjs` 的原因码；不依赖入口与运行控制 |
| `db-session.mjs` | 单次 db 运行的一次性 PostgreSQL 生命周期、空库迁移、结构快照/不变量检查、集成测试与清理 | 只依赖 Node 内置模块、`docker`/`pnpm` 与后端构建产物 |
| `render-summary.mjs` | 读取 golden 清单，输出渲染器类型/平台/耗时/确定性摘要并校验基线完整性 | 只读 golden 资产；不启动浏览器 |
| `e2e-session.mjs` | 单次 e2e 运行的 WebKit 预检、动态端口、生产预览栈、隔离浏览器旅程、清理与凭据核对 | 依赖 Node 内置模块、`apps/web` 的 `playwright`、隔离浏览器入口与 `tests/e2e/run.mjs` |
| `release-summary.mjs` | 读取当次 `report.json`、`release-build.json` 与 bundle 清单，按阶段汇总 release 结果、独立复算摘要并写 `release-summary.json` | 只读同 run 报告与 bundle、写同 run 摘要；不依赖入口 |
| `adapters/*.mjs` | 逐类质量检查的命令包装与指标解析 | 只声明元数据与 `buildPlan()`；不依赖入口 |

依赖方向固定为“入口 → profile/registry/changes/runner/reporting → 适配器声明”，禁止适配器反向导入入口或运行控制层。`db-session.mjs`、`render-summary.mjs`、`e2e-session.mjs` 与 `release-summary.mjs` 是适配器 `buildPlan()` 调用的运行时辅助脚本，不注册为适配器，也不得被 profile 直接引用。

## 3. 适配器契约

每个适配器模块默认导出元数据对象：

| 字段 | 含义 |
|---|---|
| `id` | 稳定标识，同时用于报告、日志文件名与 profile 引用 |
| `title` / `summary` | 展示名与职责摘要 |
| `status` | `ready` 可执行；`planned` 占位，仅声明范围 |
| `timeoutMs` | 单次适配器执行上限（毫秒） |
| `scopeSupport` | 是否消费 `context.scope` |
| `resources` | 资源标记：`db`、`browser`、`renderer` |
| `logFileName` | `.artifacts/ci/<runId>/logs/` 下的日志名 |
| `commands` / `prerequisites` | `--explain` 展示用命令与前置 |
| `notes` | 边界说明 |
| `buildPlan(context)` | 返回串行步骤或带 `skipReason` 的空步骤 |
| `analyze(logText, context)` | 可选，从日志提取计数指标 |

`commands` 只用于展示；实际执行以 `buildPlan()` 返回的步骤为准，两者不一致视为实现缺陷。适配器失败不自动重试；`continueOnFailure` 只决定同一适配器内后续步骤是否继续执行，用于一次收集审计与构建等同源证据。`status` 非 `ready` 的条目不得执行：profile 含此类适配器时，入口在创建运行目录与获取锁之前以退出码 4 拒绝。

适配器 id 与日志文件名全局唯一，由注册表在加载时校验；新增适配器必须在注册表登记、在 profile 中引用，并遵守同一元数据与计划契约。

`ui-framework` 适配器不包装测试框架，而是调用静态硬门禁脚本；它以 `--baseline` 运行，把 `scripts/ui-framework.baseline.json` 之外的新增违规作为失败。注册表完整性（`REG-*`）不参与基线冻结：共享目录未登记组件、注册表文档未生成或指纹不一致直接失败。门禁逻辑与规则见 `scripts/ui-framework/`、[CSS 所有权](./css-ownership.md) §5 与[设计系统实现契约](./design-system.md) §3/§12.3；`--update-baseline` 与 `--force` 只作为维护者迁移工具，适配器不暴露该路径。

### 3.1 适配器内部命令映射

下表是适配器内部命令；它们只在编排内部执行，不是公开入口，也不作为通过证据，公开入口只有 `ops test`。实际执行以各适配器的 `buildPlan()` 为准：

| 适配器 | 内部命令 |
|---|---|
| `typecheck` | `pnpm -w typecheck` |
| `lint` | `pnpm -w lint`；fast 且改动含 Web 源文件时追加 `pnpm --filter web exec oxlint <文件>` |
| `ui-framework` | `node scripts/ui-framework-check.mjs --baseline`（UI 框架硬门禁：层权/页面 DIY/共享组件注册表；默认即失败，基线只冻结既有违规） |
| `unit` | `pnpm --filter @guiwei/clay-library build:library` → `pnpm -w test:unit --maxWorkers=2`（fast 追加受影响包目录或 `tests/unit`） |
| `site` | `pnpm --filter web build` |
| `secrets` | `pnpm -w secrets:scan` |
| `db` | `pnpm -w build` → 一次性 PostgreSQL 迁移 → `schema-export --check` + `reconcile`（结构快照/7 条不变量全 0）→ `pnpm -w test:integration` → 清理 |
| `render` | 工作区/Clay/Renderer/Library 构建 → golden 校验 → `pnpm -w exec vitest run <渲染回归文件> --maxWorkers=2` → 渲染器集成 |
| `e2e` | `node tests/e2e/run.mjs --server preview --check smoke,isolation,bundle`（由 `e2e-session.mjs` 编排） |
| `docs` | `node scripts/audit/knowledge-docs.mjs` |
| `docs-full` | `pnpm -w docs:code:check` → `pnpm -w docs:build` |
| `release` | `bash infra/prod/scripts/ops.sh ci --allow-dirty` → `node scripts/ci/release-summary.mjs`（读取同 run 的 `report.json` 与 `release-build.json`） |

`package.json` 的 `test:unit` 只被 `unit` 适配器调用，`test:integration` 只被 `db` 适配器调用；`vitest`、`playwright test` 与扫描器命令行不构成公开入口。未出现在上述映射中的根/包级脚本不属于 `ops test` 编排范围，不得作为门禁结论。`unit` profile 按根 `vitest.config.ts` 的收集范围运行，包含 `apps/web` 的 `.test.tsx` 组件/交互测试（需要 DOM 的文件按 `// @vitest-environment jsdom` 切换环境）；`apps/web/vitest.config.ts` 仅保留为包内开发命令，不作为独立门禁入口。

## 4. profile 组合

| profile | 适配器（按执行顺序） | 资源 | `--scope` | 结果性质 |
|---|---|---|---|---|
| `fast` | `typecheck`、`lint`、`ui-framework`、`unit` | 无 | 支持 | 局部（PARTIAL） |
| `ci` | `typecheck`、`lint`、`ui-framework`、`unit`、`site`、`secrets` | 无 | 不支持 | 完整 |
| `preview` | `typecheck`、`lint`、`ui-framework`、`site` | 无 | 不支持 | 局部（PARTIAL） |
| `db` | `db` | `db` | 不支持 | 完整 |
| `render` | `render` | `renderer` | 不支持 | 完整 |
| `e2e` | `e2e` | `browser`、`renderer` | 不支持 | 完整 |
| `docs` | `docs` | 无 | 不支持 | 完整 |
| `docs-full` | `docs-full` | 无 | 不支持 | 完整 |
| `release` | `typecheck`、`lint`、`ui-framework`、`unit`、`site`、`secrets`、`db`、`render`、`e2e`、`docs`、`docs-full`、`release` | `db`、`browser`、`renderer` | 不支持 | 完整 |

`db` 适配器先构建工作区，再启动一次性 PostgreSQL（唯一容器名、容器内一次性数据目录、不挂载持久卷），在空库执行官方迁移运行器并做幂等复跑；随后执行数据库保证检查——`schema-export --check`（结构快照与提交的[生成字典](../backend/schema.generated.md)一致）与 `reconcile`（7 项只读不变量共 13 个检查 SQL 全 0），任一失败即该次运行失败；然后用只指向当次运行一次性库的 `DATABASE_URL` 运行根集成测试，最后删除容器并校验 `docker ps -a` 无残留。宿主端口固定 `127.0.0.1:5432`：测试安全护栏只接受回环地址与 5432；端口被占用时以 precondition 失败，禁止改连既有数据库。precondition 失败在适配器日志中以 `precondition:` 标记并保留步骤退出码 4，最终由入口按检查失败映射为退出码 1；入口的退出码 4 仍只表示 profile 含未就绪适配器。

`render` 适配器串行执行：构建工作区与 Clay 页面运行时 → `build:library`（21 canonical + 3 系统 + 3 包装）→ `build:golden-manifest` 校验 golden 与源内容身份一致 → 输出渲染器类型/平台/耗时摘要 → Playwright WebKit 六视图集成测试 → Clay 构建/清单/渲染 dry-run、Worker 形状上下文与 Harness render 契约定向单测。golden 过期（`CLAY_GOLDEN_STALE`、视图哈希/尺寸不符）即失败，适配器不自动重渲或手改基线；源内容变化时由维护者显式运行 `scripts/clay/render-golden.mjs` 后执行 `build:golden-manifest`，并在进度记录中登记 golden 文件变化与渲染器类型。Playwright WebKit headless 属软件渲染，只提供画质不变量与确定性证据，不能替代硬件帧时间验收。

`docs` 适配器只运行知识文档链接/措辞审计，用于每次 PR 与本地测试。`docs-full` 适配器运行 `docs:code:check` 与 VitePress 构建：`docs:code:check` 调用官方 TypeDoc 生成器重建 `docs/reference`，要求生成物与 Git 记录无差异；工作树中未提交的生成物变更会明确失败。`docs-full` 只在推送 GitHub 前执行一次，并作为 `release` profile 的组成；生成页只能由脚本产生，禁止手改。

`e2e` 适配器由 `e2e-session.mjs` 编排：先用现有 `tests/e2e/run.mjs --server preview` 构建生产站点并启动 `vite preview`（动态回环端口，不复用开发/预览默认端口），再经 `launchIsolatedBrowser()` 启动唯一 WebKit headless 实例，串行运行 `smoke`（PWA 壳层/未认证会话引导）、`isolation`（网络白名单运行时验证）与 `bundle`（生产构建扫描）。当前门禁固定为 3 条旅程、67 条断言，全部在登录前且不连接后端或数据库；登录后的页面与主链路、认证/注册/邀请接受、Passkey 注册与登录成功链均不在门禁内。隔离浏览器尚未提供虚拟认证器（virtual authenticator），因此不能用 headless WebKit 冒充平台认证器成功链；需要认证器的旅程必须显式引入虚拟认证器、一次性后端与合成账号后才能进入本 profile。`isolation` 在非白名单回环地址 `127.0.0.2` 上启动探测服务器，断言页面请求被隔离层阻断、探测服务器零命中、同源本机请求放行，并用保留域名验证外部目标不触达外部网络。旅程不输入凭据、不连接后端或数据库；需要登录凭据的真实 API 旅程不进入该 profile。运行结束后核对端口释放、浏览器锁释放、WebKit 进程与一次性容器无残留，并扫描运行日志与所选旅程源码中的凭据模式；任一核对失败即适配器失败。Playwright WebKit headless 为软件渲染，只提供壳层、路由语义、网络隔离与构建证据，不能替代真机帧时间。前置缺失（WebKit 未安装、端口或浏览器锁被占用）以 `precondition:` 记录并退出码 4，由入口汇总为检查失败。

`release` 适配器在全部前序适配器之后串行执行两步：先调用 `ops ci --allow-dirty` 构建本地 release bundle（API/Worker 与 renderer 镜像、站点、迁移包、控制面归档、`SHA256SUMS`、`build-info.json`、`release.json`），再由 `release-summary.mjs` 读取同一 run 的 `report.json` 与构建结果指针 `release-build.json`，按 ci/db/render/e2e/docs 分组汇总状态、退出码与耗时，独立复算全部可部署资产（含控制面归档）的摘要，写入 `release-summary.json` 并在日志中输出逐适配器失败定位。该 profile 聚合 `ci`、`db`、`render`、`e2e`、`docs` 五个 profile 与 `secrets` 扫描；任一前序适配器失败、超时或阻塞性跳过时，构建步骤在写产物前拒绝执行，聚合步骤退出 1，release profile 随之为失败。构建只在本机执行：`.51`/生产宿主、并发构建与未显式允许的脏工作树都会被拒绝；干净树是正式发布前提，`--allow-dirty` 只记录 `artifactsDirty=true`，不能作为正式发布来源。`release-summary.json` 记录 `artifactsBuilt`、bundle 路径、`artifactsDirty`、产物摘要与校验结果；deferred 只保留「GitHub Release 上传」与「部署与回滚」两类边界，不伪造上传或部署结果。

profile 总超时是外部预算上限；每个适配器另有自身超时。实际单步超时取“适配器截止时间”和“profile 截止时间”的较小值。profile 总截止时间耗尽后，剩余适配器记录为 `profile-timeout` 跳过并按失败汇总。

`fast` 的改动识别规则：

1. 取 `git diff --name-only HEAD` 与 `git ls-files --others --exclude-standard`；两者为空时回退到 HEAD 最近一次提交的文件清单。
2. `--scope` 只缩小改动集合；scope 内没有改动时以 scope 自身作为分析范围，避免静默空跑。
3. 根配置、锁文件或工作区定义变化视为全仓影响：unit 回退全量，不猜测最小集合。
4. 其余改动映射到 `apps/*`、`packages/*`、`tools/*` 工作区包；只有包含 `*.test.ts`/`*.test.tsx` 的 `apps/*/src`、`packages/*/src` 与 `tests/unit` 才进入 unit 过滤条件。
5. `apps/web/**` 的现有源文件额外交给 Web 配置的 oxlint；根 lint 的扫描范围不含 `apps/web`。
6. 改动未命中任何单测范围时，unit 以 `no-related-tests` 跳过；fast 的 `partial: true` 始终成立，跳过不被解释为通过证明。

### 4.1 当前覆盖与目标覆盖

E2E 门禁的实际覆盖范围与产品目标范围分开维护；不得用 profile 通过推断未执行的旅程也已验证。

| 范围 | 内容 | 事实来源 |
|---|---|---|
| 当前 `e2e` 门禁 | `smoke` 25 条、`isolation` 18 条、`bundle` 24 条断言，共 3 条旅程 / 67 条断言 | 每次 `ops test --profile e2e` 的 `journeysPassed=3`、`assertionsPassed=67` |
| 当前不覆盖 | 登录后页面与主链路；密码登录、Passkey/FaceID 登录、首次注册、邀请接受、半注册恢复；虚拟认证器；真实后端/一次性数据库 | 旅程命令仅注册 `smoke`/`isolation`/`bundle`，且源码扫描禁止凭据输入 |
| 目标覆盖 | 注册/登录/邀请 → 建空间/柜子 → 添加物品与库存 → 找物/3D 定位 → 收件箱/回收站 → 模型 Run → 管理台关键流；布局、遮挡与安全区审查 | 前端验收清单与 P0 主链路 |
| 组件测试归属 | `apps/web` 的 `.test.tsx` 由根 Vitest 收集，属于 `unit` 适配器；不是 `e2e` 的替代证据 | 根 `vitest.config.ts` 收集范围 |

目标覆盖进入门禁的前提是同时具备：一次性后端与空库迁移、虚拟认证器、合成账号与受控清理、凭据不落日志、运行后无残留。缺少任一前提时，该旅程只能作为独立验证项，不能标为门禁覆盖。

### 4.2 模型库测试归属

模型库测试不新增适配器或 profile：测试文件落入既有分层目录，由 `unit`、`db`、`e2e` 适配器按目录与依赖选择运行。断言与用例编号见[模型库测试策略](./model-library-test-strategy.md)，业务用例见[测试与质量](../backend/testing-and-quality.md)。

| 测试对象 | 分层与目录 | profile（适配器） | 边界说明 |
|---|---|---|---|
| 纯领域：作用域归一、发布门禁、目录投影、状态机、canonical 摘要与计划映射 | unit；被测包同目录单测与 `tests/unit` | `fast`/`ci`/`release`（`unit`） | 不启动数据库、浏览器或真实端口 |
| 端口契约：内容链回调、绑定端口事务参与、媒体资产端口、身份端口 | unit；契约替身 | `fast`/`ci`/`release`（`unit`） | 只断言入参、回调与失败映射，不模拟内容链内部阶段 |
| 数据库事务、约束与并发：行锁、锁序、级联、删除守卫、导入与 cutover 原子性 | integration；`tests/integration`、`apps/*/test/integration` | `db`/`release`（`db`） | 一次性 PostgreSQL；串行；不连接共享库 |
| 媒体上传/派生/GC/历史 WebP 迁移：新上传规范化、条码跳过、引用迁移、旧文件保留与 GC 防护 | integration；`packages/backend/test/media` | `db`/`release`（`db`） | 真实 sharp + 测试专用本地 MediaStore + 一次性 PostgreSQL；含 0049 迁移、映射与审计断言 |
| API 与授权：端点、Problem+JSON、`If-Match`、幂等键、ETag/304、分页、家庭隔离 | integration；应用集成测试 | `db`/`release`（`db`） | 真实应用与一次性库；错误码按注册表断言 |
| 发行链往返与 RuntimeProfile cutover | integration | `db`/`release`（`db`） | 每个方向以夹具重建起点状态；校验和、计划与映射纳入证据 |
| UI 组件：目录、工作台、详情、预览、删除阻塞、提升、发行计划、Profile 计划 | unit；`apps/web` 组件测试（jsdom） | `fast`/`ci`/`release`（`unit`） | 七态与权限态断言；不渲染历史入口 |
| 浏览器旅程：家庭生成确认、系统审核发布、删除阻塞、提升、发行与切换操作面 | e2e；`tests/e2e` | `e2e`/`release`（`e2e`） | 需认证一次性栈；当前门禁不含登录后旅程，未执行不计入覆盖 |
| 内容链内部：六阶段、编译、渲染 golden、评价规则 | 内容链既有测试 | `render`/`ci`（`render` 等） | 模型库不重测，只保端口契约 |

- 模型库失败归属：`unit` 失败阻断 `ci` 与发布；`db` 失败阻断 `db` 与 `release`；`e2e` 失败只在实际执行该 profile 时阻断发布。报告必须声明实际执行的旅程与分层，不得用其他 profile 通过推断未执行的模型库浏览器旅程已覆盖。
- 模型库数据库与浏览器用例共享本机单运行约束：同一时间只允许一个运行；数据库用例串行，浏览器单实例；失败保留现场后运行完整 profile。

## 5. 本机锁、超时与退出码

- **锁文件**：`.artifacts/ci/.run-lock`，JSON 字段 `pid`、`profile`、`runId`、`startedAt`；以排他创建（`wx`）获取。
- **占用判定**：锁已存在时读取 pid，`process.kill(pid, 0)` 判断存活；存活则拒绝并行运行，陈旧则清理后重试。清理仅针对本入口格式的锁。
- **释放**：正常结束、失败与信号中断路径都释放锁；释放前校验锁内 runId，避免删除其他运行的锁。
- **超时**：子进程以独立进程组启动；超时先 SIGTERM 整个进程组，宽限期后 SIGKILL，结果记为 `timeout` 并进入失败汇总。
- **退出码**：

| 退出码 | 含义 |
|---|---|
| 0 | 所选 profile 全部必需适配器通过 |
| 1 | 检查失败、超时、阻塞性跳过或运行异常 |
| 2 | 参数非法、未知 profile 或 profile 不支持 `--scope` |
| 3 | 本机已有测试运行（锁被占用） |
| 4 | profile 含未就绪适配器，拒绝执行 |

## 6. 报告与产物

每次运行创建 `.artifacts/ci/<runId>/`，runId 由 UTC 时间戳与随机短串组成且不复用：

| 文件 | 内容 |
|---|---|
| `report.json` | `profile`、`runId`、`commit`、`branch`、`worktreeDirty`、`scope`、`partial`、开始/结束时间、耗时、`command`、`env`（Node/pnpm/平台）、`changes`（fast）、`adapters[]`、`summary`、产物路径 |
| `meta.json` | runId、profile、scope、commit、branch、环境、命令与产物路径 |
| `junit.xml` | 每个适配器一条 testsuite/testcase；失败、超时与阻塞性跳过带 `<failure>`，正常跳过带 `<skipped>` |
| `logs/<adapter>.log` | 适配器命令、超时上限与 stdout/stderr 追加输出；用于失败定位与指标解析 |
| `release-build.json` | 构建步骤写回的 bundle 指针：release-id、目录、`release.json`/`build-info.json` 路径、产物数、dirty 与 commit |
| `release-summary.json` | release profile 的阶段分组、逐适配器状态/耗时、失败定位、产物数量/路径/dirty、独立摘要校验结果与 deferred 边界 |

适配器结果包含状态、退出码、耗时、日志路径、逐步执行结果、指标与失败摘录。`--json` 只把一份 JSON 报告写入 stdout；进度、摘要与诊断写入 stderr，避免污染机器可读输出。`--help`、`--list`、`--explain` 不创建目录、不获取锁、不执行命令。

## 7. 扩展与维护

- 新增测试文件必须落在既有分层目录；适配器按目录与命令选择测试，不维护独立用例清单。
- 新增适配器：新增 `adapters/<id>.mjs`、在 `registry.mjs` 登记、在相关 profile 引用；同步更新本文的模块与 profile 表。
- 调整 profile 组成、预算、资源或阻断语义属于架构变更，先改[CI 测试体系](../operations/ci-test-strategy.md)，再改编排器与本文。
- release 产物构建复用公开入口 `ops ci` 与 `.artifacts/releases/<release-id>/` 契约；`release` 适配器不直接调用 Docker/pnpm/tar，也不复制构建逻辑。
- 报告字段变更必须保持向后可读，并在测试策略中同步；不得以缺失报告或跳过适配器作为通过路径。
- 公开命令只有 `ops test`；适配器、包级脚本与直接调用 runner 都不是公开测试入口。
