# 测试门禁（scripts/gates）

本目录是本地质量门禁与浏览器并发护栏的统一入口。门禁只负责「按阶段执行命令并汇总」，不包含业务测试实现；
测试实现按实现计划 §7 的分层（L1 单元 / L2 集成 / L3 契约 / L5 E2E / L6 视觉 / L7 性能 / L8 安全 / L9 无障碍）落在各包与 `tests/` 下。

## 目录职责

| 文件 | 职责 |
|------|------|
| `run-gates.ps1` | 分阶段门禁骨架：探测根/app 的 pnpm 脚本，注入保守并发参数，浏览器阶段前检查浏览器锁，汇总退出码 |
| `smoke-browser-isolation.mjs` | 轻量冒烟：allowlist 行为、唯一入口导入兼容、锁回收/拒绝、一次真实 WebKit 下的路由闸门验证（单个浏览器实例） |
| `browser-lock-probe.mjs` | 子进程探针：验证「另一进程持锁时新进程在创建浏览器前被拒绝」，供冒烟与并发门禁复用 |

## 阶段与并发默认值

| 阶段 | 职责 | 默认并发保护 | 典型命令（当前探测结果） |
|------|------|--------------|---------------------------|
| `lint` | 静态检查（oxlint） | 单进程 | `pnpm run lint` |
| `typecheck` | TypeScript 全仓类型检查（`tsc -b`） | 单进程 | `pnpm run typecheck` |
| `unit` | L1 单元测试（vitest） | `--maxWorkers=2`，`VITEST_MAX_THREADS/FORKS=2` | `pnpm run test:unit --maxWorkers=2` |
| `integration` | L2 模块集成（真实 PostgreSQL，本机 SSH 隧道） | `--maxWorkers=1 --no-file-parallelism`，`VITEST_MAX_*=1`，数据库连接 ≤5 | `pnpm run test:integration --maxWorkers=1 --no-file-parallelism` |
| `contract` | L3 API 契约 + OpenAPI 生成物一致性 | 与集成相同：串行 | 建议顺序：`pnpm run openapi:generate` + `git diff --exit-code packages/shared/openapi.json` → `pnpm run test:contract`（contracts 配置就绪后）→ `node tests/security/reconcile-openapi.mjs --strict`（**当前差异=0，已具备接线条件**，见下文） |
| `e2e` | L5 E2E 冒烟 | `--workers=1`，`PLAYWRIGHT_WORKERS=1`，且浏览器锁保证全局单浏览器 | 统一入口已就绪：`node tests/e2e/run.mjs`（根 `test:e2e:smoke` 挂接待工程门禁任务） |

并发参数只在探测到的脚本正文包含对应工具（`vitest` / `playwright` / `tsc` / `oxlint`）时追加，
避免把工具专属参数传给自定义 runner；`Env` 作为兜底。需要更高吞吐时**不要改门禁默认值**，
应在命令行显式覆盖并记录原因。

## 运行方式

必需：Node 24+、pnpm（仓库根 `pnpm install` 已完成）、Windows PowerShell 5.1+ 或 PowerShell 7+。

```powershell
# 列出阶段、命令探测结果与并发参数（不执行）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/gates/run-gates.ps1 -List

# 预览每个阶段将执行的命令与环境变量（不执行）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/gates/run-gates.ps1 -DryRun

# 按阶段执行（可单独、可组合；组合时按固定顺序串行）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/gates/run-gates.ps1 -Stages "lint,unit"
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/gates/run-gates.ps1 -Stages typecheck

# 发布前全量：预留占位阶段（integration/contract/e2e 未接入时）视为失败
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/gates/run-gates.ps1 -Strict

# 失败后继续后续阶段，便于一次看清全部问题
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/gates/run-gates.ps1 -KeepGoing
```

PowerShell 会话内直接调用可写 `.\scripts\gates\run-gates.ps1 -Stages lint,unit`；
`-Stages` 同时接受逗号分隔的单个字符串，兼容 `-File` 传参。退出码：`0` 通过、`1` 失败、`2` 参数或环境错误。

## 浏览器并发护栏

- 浏览器锁文件：`%TEMP%\guiwei-isolated-browser.lock`（与 `apps/web/scripts/isolated-browser.mjs` 共用；
  内容为持有进程 pid/hostname/token/脚本路径，**不含凭据**）。
- `run-gates.ps1` 在 `e2e` 等浏览器阶段执行前做只读预检：锁被活跃进程持有 → 该阶段 `BLOCKED` 并以失败结束，
  **绝不排队等待、绝不并发启动**；锁的持有进程已退出 → 标记为可回收，由浏览器入口在启动时原子回收。
- 陈旧锁由 `isolated-browser.mjs` 按「pid 已退出 / pid 属于当前进程」判定后回收；手工恢复前必须先确认
  `Get-Process -Name WebKitWebProcess,WebKitNetworkProcess` 无残留，并核对锁文件中的 pid 确实不存在。
- 重型截图/性能脚本（`apps/web/scripts/*.mjs`）通过唯一入口启动浏览器，因此天然受同一把锁约束；
  需要更早失败时可在启动 dev server 前调用 `assertBrowserSlotFree()` 预检。

## 隔离浏览器冒烟

```powershell
node scripts/gates/smoke-browser-isolation.mjs
```

- 整个脚本最多启动 **一个** WebKit 实例，不访问 dev server、不渲染 3D，浏览器在 `finally` 中关闭；
- 覆盖：allowlist 放行/阻断判定、11 个原型脚本仍从唯一入口导入、入口无 `channel`/`executablePath` 且固定
  headless、陈旧锁回收、活跃锁拒绝、同进程与跨进程重复启动拒绝、`data:` 页面、本机白名单请求可达、
  非白名单本机地址被 `route` 阻断（不产生真实外网请求）；
- 退出码：`0` 通过、`1` 有失败项、`5` 环境忙（锁被其他测试占用，直接跳过而不是抢占）。

## 环境变量与副作用

- 门禁给所有阶段注入 `npm_config_verify_deps_before_run=false`：pnpm 默认可能在 `run` 前自检并重装依赖，
  门禁不应隐式改动 `node_modules`（既拖慢门禁，也可能与并行任务抢安装目录）。依赖安装属于显式步骤，由人执行。
- E2E/视觉/性能阶段的浏览器相关变量只在对应阶段注入，不污染其他阶段。
- 门禁不修改任何根配置；命令来源按「根 `package.json` scripts → `apps/web` scripts → 内置 `tsc` 回退」探测，
  测试基建接入后替换根脚本即可，无需改门禁。

## 预留占位与 SKIP 语义

工程骨架用 `scripts/reserved-gate.mjs` 承载未接入的命令，并让命令本身显式失败。门禁识别到该占位时：

- 默认标记 `SKIP` 并打印依赖说明，保证门禁可运行且不误报全绿（汇总行明确显示 SKIP）；
- `-Strict` 下同一情况计为失败，作为发布/合并前的强校验；
- 依赖接入后把根脚本替换为真实命令，门禁自动转为 `READY`，无需改动本目录。

## 数据库前置（integration）

集成测试连接本机 SSH 隧道映射的开发库 `127.0.0.1:5432`（数据库名必须包含 `test`，连接串只允许回环主机）。
门禁在 `integration` 阶段执行前探测该端口：隧道未启动时直接标记 `BLOCKED` 并提示
`pnpm -w dev:db:tunnel`，不会进入测试再超时；globalSetup 还会做一次真实连接校验并回收过期遗留 schema。
测试库连接串来自环境变量 `GUIWEI_TEST_DATABASE_URL` 或仓库外本机 secrets 文件；门禁不读取、不打印任何密码。

## 重型门禁占位与依赖阶段

以下门禁已登记、尚未接入脚本阶段；接入后沿用本脚本的阶段模型与「同一时间一个浏览器」约束。
未接入期间不得用它们宣称质量通过，发布前必须用 `-Strict` 明确未覆盖项。

| 计划阶段 | 范围 | 依赖 | 接入后约束 |
|----------|------|------|------------|
| visual | L6 视觉回归：关键页 × 三主题 × 三档玻璃 × reduced-motion | 稳定视觉基线、`isolated-browser.mjs` | 串行、单浏览器、截图基线审批 |
| perf | L7 性能：API P95、3D、首屏、SSE、队列 | 后端链路与真机遥测 | 软件渲染只做不变量；真机帧率需 Safari 遥测记录 |
| security | L8 安全：角色矩阵、跨家庭、上传异常、CSP、依赖扫描 | P1 契约与 API 权限实现 | 高危阻塞；不访问外部站点 |
| a11y | L9 无障碍：axe 全 P0 页、键盘旅程、减少动态 | P0 页面稳定 | 每条旅程独立会话、失败可追踪 |

## 契约与安全阶段接线建议（契约阶段已具备接线条件，安全阶段测试侧部分可用）

以下命令已可运行；契约阶段的对齐门禁已完成收敛、可由工程门禁任务（task-12，backend-core）在根脚本层接线。
门禁不修改根配置，`run-gates.ps1` 会自动探测根 `package.json` 的对应脚本转为 READY。
安全阶段测试侧静态检查立即可用；P3 API 行为用例待后端域落地后由 todo 转真实链路用例。

### 契约阶段（L3 + OpenAPI 生成物）

| 候选命令 | 作用 | 启用条件 |
|----------|------|----------|
| `pnpm -w openapi:generate` + `git diff --exit-code packages/shared/openapi.json` | 生成物必须与注册表一致，防止手改/漂移 | contracts 提供生成脚本后可立即启用；在干净工作树上运行 |
| `pnpm -w test:contract` | schema 级契约测试（contracts 负责） | contracts 的契约测试配置与根脚本挂接后 |
| `node tests/security/reconcile-openapi.mjs --strict` | 权限矩阵与 OpenAPI 端点全量对齐（qa 行为侧） | **已满足**：OpenAPI **147 操作（写 94 / 读 53）**、矩阵 **94 写端点 100% 匹配**、双向差异 **0**、`--strict` 退出码 **0**（复核证据见 `docs/progress/test-baseline.md` §13）；接线归 task-12 |
| `pnpm -w exec vitest run --config tests/vitest.api-baseline.config.ts` | API/SSE 基座自测（不依赖后端），可作为契约阶段前置安全检查 | 立即可用；建议放契约阶段第一步，失败说明测试基建自身异常 |

契约阶段接线顺序（task-12）：

1. `pnpm -w openapi:generate`，随后 `git diff --exit-code packages/shared/openapi.json`（生成物漂移即阻断）；
2. `pnpm -w test:contract`（contracts schema 级契约测试，配置与根脚本就绪后）；
3. `node tests/security/reconcile-openapi.mjs --strict`（qa 行为侧端点覆盖门禁，放契约阶段最后）。

失败语义：`unregisteredInMatrix > 0`（OpenAPI 新端点未进矩阵）或 `missingFromOpenApi > 0`
（规格端点未注册 OpenAPI）任一即阻断；确需豁免时由 Lead 批准后在 reconcile 工具中加显式白名单
（含理由与到期日），**当前无豁免项**。

维护规则：端点变更需同步「规格 §7 → OpenAPI 注册 → `tests/security/role-matrix.ts`（必要时行为骨架）→
`openapi:generate` + reconcile 收敛 → `tests/README.md` 与 `docs/progress/test-baseline.md`」后再提交；
任何端点增删都会让 `--strict` 重新出现差异，属预期信号而不是回归。

### 安全阶段（L8 + 测试基建静态检查）

| 候选命令 | 作用 | 现状 |
|----------|------|------|
| `pnpm -w secrets:scan` | 仓库密钥扫描 | 立即可用（已有根脚本） |
| `pnpm -w exec oxlint -c oxlint.json tests` | 测试代码静态检查（tests 尚未纳入根 lint 范围） | 立即可用，当前 0 warning/0 error |
| `pnpm -w exec tsc -p tests/tsconfig.api-baseline.json --noEmit` | 测试基座严格类型检查 | 立即可用，当前 0 错误 |
| `node tests/security/reconcile-openapi.mjs` | 端点覆盖与缺失清单（报告模式，不失败） | 立即可用；当前差异=0，用于日常复核与端点变更后的回归确认 |
| P3 API 行为用例 | 角色矩阵 94 / 幂等重放 26 / If-Match 20 / 跨家庭 IDOR 15 / 限流 9 组 | 待 P3 后端域落地后由 todo 转真实链路用例；限流需可注入时钟或独立限流桶 |

安全阶段原则：高危问题阻塞；跨家庭一律 404 不泄露存在性；限流/配额断言只依赖本地可控时钟与端点；
不访问外部站点、不输入真实凭据。

## 附录：给工程门禁任务（task-12，backend-core）的精确挂接文本

以下文本可直接落地；qa 未修改根配置，避免与其他并行改动冲突。挂接后 `run-gates.ps1 -List` 应显示
`contract`/`e2e` 的 READY 状态（`e2e` 仍保留浏览器锁预检）。

1. 根 `package.json` scripts（精确替换/新增行，其他脚本行不动）：
   - `"test:e2e:smoke": "node tests/e2e/run.mjs"`
   - 契约测试就绪后：`"test:contract": "vitest run --config tests/vitest.contract.config.ts"`（配置文件名由
     contracts 提供者确定；若不采用独立配置，可用 `vitest run packages/shared/src/**/*.test.ts` 的等价入口）
   - 建议 `"typecheck": "tsc -b tsconfig.json --pretty false && tsc -p tsconfig.test.json --noEmit"`，
     或新增 `"typecheck:test": "tsc -p tsconfig.test.json --noEmit"` 并在门禁 `typecheck` 阶段追加。

2. 根 `tsconfig.test.json`（独立 project，避免测试产物进入 dist；带注释的 JSONC 与仓库风格一致）：
   ```json
   {
     // 测试代码独立类型检查：包含跨包测试基建、tests/unit 与包内测试。
     // 关键点：Bundler 解析模拟 Vitest 运行期；allowImportingTsExtensions 允许 role-matrix
     // 在 Node 原生类型剥离下被 .mjs 工具以显式 .ts 扩展名导入。
     "extends": "./tsconfig.base.json",
     "compilerOptions": {
       "composite": false,
       "incremental": false,
       "declaration": false,
       "declarationMap": false,
       "sourceMap": false,
       "noEmit": true,
       "module": "ESNext",
       "moduleResolution": "Bundler",
       "allowImportingTsExtensions": true,
       "types": ["node"]
     },
     "include": ["tests/**/*.ts", "packages/*/test/**/*.ts"]
   }
   ```

3. 根 `oxlint.json`/`package.json` lint 脚本（把 `tests` 加入扫描路径即可，oxlint.json 无需改动）：
   - `"lint": "oxlint -c oxlint.json packages apps/api apps/worker apps/cli scripts tests vitest.config.ts"`
   - `"lint:fix"` 同步加 `tests`。

4. 根 `vitest.config.ts` 的 include（把 `tests/unit` 纳入根单元测试；当前 70 个行为用例为 todo，不影响通过）：
   ```ts
   include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts', 'tests/unit/**/*.test.ts'],
   ```
   纳入后 `tests/vitest.api-baseline.config.ts` 仍保留为「只跑 API 基座自测」的独立入口，二者可并存；
   若要求单一入口，可删除独立配置并把其 `tests/unit/**` 覆盖交给根配置。

5. 门禁侧无需改 `run-gates.ps1`：`contract`/`e2e` 阶段会按根脚本自动探测，`e2e` 继续使用浏览器锁预检；
   契约阶段接线后把 `node tests/security/reconcile-openapi.mjs --strict` 作为 `contract` 阶段最后一步
   （差异=0 条件已满足）；若 `test:contract` 尚未挂接，可先单独接入该命令作为最小可运行的契约断言。

6. 挂接后验证命令：
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/gates/run-gates.ps1 -Strict -Stages "lint,typecheck"
   node tests/security/reconcile-openapi.mjs --strict   # 当前差异=0，应通过（契约阶段门禁断言）
   pnpm -w test:e2e:smoke                                # 自动起停 5177，单浏览器锁
   ```

## 后续接入

- 测试基建（`tests/` 辅助、数据库工厂、夹具）与 E2E 统一入口已就绪：集成冒烟见 `tests/README.md`，
  E2E 冒烟见 `tests/e2e/README.md`；契约/安全阶段的接线建议与 task-12 精确挂接文本见上文。
- 视觉回归、性能、安全、无障碍为重型/独立阶段，默认不纳入骨架门禁；接入后放在同一脚本中，并沿用
  「同一时间一个浏览器」约束。安全阶段的测试侧静态检查与 reconcile 报告已可用，见上文候选命令表。
- 收敛类门禁（`reconcile-openapi.mjs --strict`）**当前差异=0，已具备接线条件**；端点变更后先按维护规则
  重新收敛再放行，报告模式（不带 `--strict`）可用于定位新增/缺失端点，避免门禁常态化红灯。
