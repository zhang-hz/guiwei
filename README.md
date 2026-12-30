# 归位 GUIWEI

把家里的收纳空间变成可以旋转、打开、用一句话就能找到的微缩模型沙盘。

iPhone 主屏 PWA（iOS 26+）+ iPad/桌面浏览器；服务端自托管，数据与 AI 能力可控。需求、架构、设计与实现级契约文档已建立；实现按固定交付顺序推进：`ops test` 唯一测试入口 → 全量 `ops` 与当前版本部署到测试主机 → 生产部署、备份与 CDN 启用 → 安全整改 → 模型生成器 v2 → GitHub 发布与生产更新。当前版本先形成可回滚基线，模型生成器 v2 与 GitHub 发布不提前进入生产。

公开仓只包含当前源码树与通用文档（fresh history）；迭代记录、部署环境事实与运维证据保留在私有开发镜像，不随公开仓分发。

## 目录

```
apps/
├─ web/                 浏览器端 PWA 与管理台（React 19 + Vite + three.js/R3F；HTTP DataSource 接真实 API，开发预览夹具仅在未联调时替换）
├─ api/                 API 应用（Fastify 传输层：路由、鉴权、校验、错误映射、SSE、上传接收）
├─ worker/              任务宿主（轮询、handler、内置定时器、渲染适配器子进程）
└─ cli/                 运维 CLI（迁移、种子、模型审批、死信重放、索引重建、渲染、GC）
packages/
├─ shared/              唯一机器可读契约源（schema、DTO、错误码、枚举、共享纯函数）
├─ backend/             服务端实现（数据库/UoW、8 个业务模块、任务与运行基础设施、配置、观测）
├─ harness/             AI Harness 内核（RunEngine、Profile/Skill、工具契约、Provider 网关）
└─ model-runtime/       ModelDocument 校验与确定性编译运行时（浏览器/Node 双适配器）
docs/
├─ architecture/        知识型架构文档（需求、B/S、系统、后端、领域模型、决策）
│  └─ implementation/   实现级详细设计（数据与接口契约、前后端实现、UI 契约矩阵、模型与 AI）
├─ design/              知识型设计文档（概念、视觉、设计系统、交互规格、系统流程）
├─ research/            知识型研究（平台能力、3D/PWA、扫描导入等外部事实）
├─ reference/           由 TSDoc 生成的代码文档（生成物，禁止手改）
└─ progress/            进度型记录（迭代日志、性能日志、架构审计与历史截图）
scripts/
├─ hooks/               Git 提交钩子（密钥扫描 + lint + typecheck）与安装脚本
├─ dev/                 开发环境脚本（数据库 SSH 隧道等，由基础设施维护）
└─ check-secrets.mjs    仓库密钥扫描
tests/                  跨包测试、契约/E2E/安全/性能/无障碍测试与测试夹具
```

## 运行与验证

环境要求：Linux（bash）、Node.js 24+、pnpm 12+；所有命令在仓库根目录执行。仓库固定 Node 24.16.0（`.nvmrc`）与 pnpm 12.31.0（`packageManager`）；执行前先 `source ~/.nvm/nvm.sh && nvm use`，不要用宿主机默认版本冒充固定版本。

```bash
# 工作区依赖（一次安装，覆盖 apps/* 与 packages/*）
pnpm install

# 唯一测试入口（本地与 GitHub Actions 共用；profile: fast/ci/db/render/e2e/docs/release）
# ops 固定使用 Node v24.16.0（入口按仓库 .nvmrc 解析）
ops test --profile fast     # 改动包 typecheck/lint + 相关单测
ops test --profile ci       # 全仓 typecheck/lint/unit + 站点构建 + secrets 扫描
ops test --profile db       # 迁移/数据库集成（按需）
ops test --profile render   # Clay 编译/渲染/golden 回归（按需）
ops test --profile e2e      # 浏览器旅程（发布前/按需）
ops test --profile docs     # 文档审计、参考生成同步与站点构建
ops test --profile release  # 发布前串行聚合；不构建/上传/部署产物

# 公网运维只经 ops（宿主机；11 个核心公开命令，补充 cdn / maintenance / release fetch，ci 为构建兜底、agent 为 systemd 内部）
# ops bootstrap/doctor/status/backup/verify/drill/restore/deploy/rollback/gc/test
# CDN 由 ops cdn 管理（status/verify/set-origin/set-cache/cert-issue/cert-deploy/cert-renew/refresh；分发 /assets/** 与公开媒体/模型资产 /api/v1/cdn/**）
# 环境选择：ops --env dev|production <命令>；未给出时读取 OPS_ENV 或本机环境标识，
# 不按主机名/目录猜测；主机、域名、Compose 项目或 secrets 路径不匹配即拒绝执行。

# 发布链建立前的生产基线部署产物来源；GitHub 不可用时的本地构建兜底（不是测试入口）
# ops ci

# 开发构建仍可用于受控服务端产物
pnpm -w build           # tsc -b --force 全量构建服务端包与应用（输出到各自 dist/）

# 根/包级质量命令仅供 pre-commit 与 ops test 适配器内部使用，不作为公开测试入口或通过证据；
# 适配器与内部命令映射见 docs/architecture/implementation/test-orchestrator.md。

# 提交钩子：core.hooksPath 指向 scripts/hooks（安装脚本会补可执行位）
pnpm -w hooks:install

# 开发数据库 SSH 隧道依赖内部主机配置；脚本只在私有开发镜像保留，公开仓不提供。

# 知识文档站（VitePress）
pnpm -w docs:dev        # 本地预览
pnpm -w docs:build      # 构建静态站点到 docs/.vitepress/dist
pnpm -w docs:preview    # 预览构建产物

# 浏览器端 PWA 与管理台构建（apps/web，使用其自身 Vite 配置）
pnpm --filter web dev
pnpm --filter web build
```

- 公开测试入口只有 `ops test`；根 `lint`/`typecheck` 是 pre-commit 与内部适配器使用的质量命令，
  不作为公开测试入口。`ops test` 的 `typecheck` 适配器覆盖根解决方案（`packages/*` 与
  `apps/{api,worker,cli,renderer}`）和测试工程，不含 `apps/web`；`apps/web` 的类型与构建由
  `ci`/`release` 中的 `site` 适配器（Web 生产构建）覆盖。`lint` 适配器执行根规则（`packages`、
  `apps/api`、`apps/worker`、`apps/cli`、`scripts`、`tests` 与根 `vitest.config.ts`），不含
  `apps/web`；`fast` profile 对改动的 Web 源文件追加 Web 规则检查。
- 知识文档只描述当前有效设计；进度/轮次/历史记录放在私有开发镜像的 `docs/progress/`，公开仓不包含。
- 自动化测试必须使用 `apps/web/scripts/isolated-browser.mjs` 的隔离浏览器；禁止系统 Edge/Chrome 与 headed 浏览器。
  首次使用需在 `apps/web` 下安装 WebKit：`pnpm exec playwright install webkit`；系统依赖：`sudo pnpm exec playwright install-deps`。

### 发布与公共镜像

- 语义化 tag 由 `.github/workflows/release-light.yml`/`release-heavy.yml` 构建：六类资产、`SHA256SUMS`、`build-info.json`；`vX.0.0` 或数据库面变化走 `release-heavy`。
- 同一批 API/Worker/Renderer 镜像按版本 tag 推送到公共 GHCR：`ghcr.io/zhang-hz/guiwei/api:<tag>`、`.../worker:<tag>`、`.../renderer:<tag>`；只推版本 tag，不推 `latest`。
- GHCR 是附加分发渠道；生产部署仍以 Release 资产与 `SHA256SUMS` 为准，不从 registry 拉取。
- 公开仓为 fresh-history 源码快照；`infra/prod/scripts/_env.sh` 只保存占位默认，真实身份由宿主 `/etc/example/ops-env-values.sh` 提供；示例见 `infra/prod/ops-env-values.sh.example`。不要改 `_env.sh`，控制面安装会覆盖。

### 密钥与环境变量

- 仓库只保留 `.env.example` 的键名占位；真实值放在仓库外受限文件（开发机）或部署主机的 `secrets` 文件（`600`）。
- `.gitignore` 覆盖 `.env*`、构建产物、本地性能遥测与密钥文件；提交前由 `scripts/check-secrets.mjs` 扫描
  已知令牌前缀、私钥块与被误纳入版本库的 `.env` 文件。

### 浏览器回归（隔离浏览器，禁止系统浏览器）

浏览器回归、3D 帧时间、布局不遮挡与画质检查统一由 `ops test` 的 e2e/release profile 编排；不再提供独立启动入口。
自动化测试必须使用 `apps/web/scripts/isolated-browser.mjs`。

## 文档入口

- 执行计划与进度记录由维护者在私有开发镜像中保存；公开仓不包含 `docs/progress/`。

- 架构与实现：[`docs/architecture/`](docs/architecture/index.md)，实现级详细设计见 [`docs/architecture/implementation/`](docs/architecture/implementation/index.md)。
- 设计：[`docs/design/`](docs/design/index.md)。
- 决策登记：[`docs/architecture/decisions.md`](docs/architecture/decisions.md)。
- 代码文档：[`docs/reference/`](docs/reference/index.md)（由注释生成，禁止手改）。

## 后端

后端知识设计见 [`docs/architecture/backend/`](docs/architecture/backend/index.md)，实现级契约见 [`docs/architecture/implementation/data-and-api.md`](docs/architecture/implementation/data-and-api.md) 与 [`backend.md`](docs/architecture/implementation/backend.md)。目标实现：Node.js + TypeScript（Fastify）、PostgreSQL、PostgreSQL 任务队列、本地 MediaStore；首版不默认引入 Redis/对象存储/独立搜索引擎（引入条件见架构文档）。实现代码落在 `apps/api`、`apps/worker`、`apps/cli` 与 `packages/{shared,backend,harness,model-runtime}`。

## 前端与技术栈

`apps/web` 技术栈：React 19 + Vite + TypeScript + three.js/R3F + Zustand；真实 3D 柜体与交互；数据层通过共享 `DataSource` 接入真实 API，开发预览夹具只在后端未联调时替换。

## 规范

- 工程与文档规范：[AGENTS.md](AGENTS.md)
- 设计变更需同步：`docs/design`（设计）、`docs/architecture`（模型/能力/实现契约）、私有镜像的 `docs/progress`（进度记录）。
- 代码、文档、注释使用中文领域术语；英文仅用于标识符与外部技术名词。

## 许可与安全

- 许可证：[MIT](LICENSE)；如维护者改选 `Apache-2.0`，以仓库根 `LICENSE` 为准。
- 漏洞报告与支持版本：[SECURITY.md](SECURITY.md)。
- 仓库不保存生产凭据、数据库导出或运维 secrets；部署凭据只存在于部署主机的受限文件。
