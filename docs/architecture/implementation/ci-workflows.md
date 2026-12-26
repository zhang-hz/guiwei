# GitHub Actions CI 与发布实现

本文回答“GitHub Actions 上 `ci.yml`、`db-pr.yml`、`release-light.yml`、`release-heavy.yml`、`warm.yml` 分别由什么触发、拥有什么权限、执行哪些步骤、如何判定发布通道、产出哪些发布资产，以及本地构建兜底 `ops ci` 如何与 `ops deploy --release` 衔接”；它位于实现层的交付面，向上承接[CI 与发布构建](../operations/ci-release-design.md)的构建边界与[发布与信任](../operations/release-and-trust.md)的产物与信任模型，向下补充 workflow、资产命名、校验文件与失败语义的脚本级契约。相邻文档：测试 profile 与门禁见[CI 测试体系](../operations/ci-test-strategy.md)，部署消费与回滚见[部署设计](../operations/deployment-design.md)，宿主命令面见 [host-ops.md](./host-ops.md)。本文不重复定义发布单元、tag 规则与信任模型，只说明它们在 workflow 中如何落地。

## 1. 目标与边界

发布产物在 GitHub 托管 Runner 上由 tag 构建一次；公网 VPS 只读取、校验和运行，从不构建。workflow 是构建执行者，不是部署系统。

- **唯一测试入口**：workflow 只调用 `ops test`，不直接调用 pnpm、Vitest、Playwright 或扫描器；`ops ci` 不是测试入口，只承担产物构建。
- **无可部署凭据**：Actions 不持有公网 SSH、数据库、OSS、应用 secrets 或部署凭据；只使用仓库令牌、发布 job 的 Release 与 GHCR 写权限、仓库变量。
- **一次构建、不可变**：同一发布单元（tag 或本地 release-id）的产物只生成一次；tag、Release 资产与本地 bundle 不覆盖、不移动，修复使用新 tag 或新 release-id。
- **构建与部署分离**：Actions 不连接 VPS、不触发部署；公网部署只由人在受控终端执行 `ops deploy --release <tag>`。
- **两档发布通道**：普通 tag 走 `release-light`（`ci`+`docs` 门禁与 `ops ci` 构建），`vX.0.0` 或数据库面变化的 tag 走 `release-heavy`（全量 `release` profile）；通道判定在 workflow 内从 git 历史计算。
- **信任即校验清单**：来源由公开仓库、Actions 运行记录、不可变 Release、`SHA256SUMS` 与 `build-info.json` 的 commit/tag 绑定共同证明；不引入签名链、构建证明、SBOM 或独立私有镜像仓库。公共 GHCR 镜像随 Release 分发，但部署仍以 Release 资产为准。
- **公开元数据不携带站点资源基址**：生产 CDN 基址只作为站点构建输入与入口校验依据；Release 正文、Actions step summary、`build-info.json` 与 `release.json` 不记录或展示该值，Actions 日志中遮蔽其值。站点入口仍以绝对 URL 引用资源。

非目标：私有 registry 部署拉取、跨 Runner 缓存服务、自动回滚编排、按分支发布、由 Actions 直接部署。

## 2. 工作流与触发

| 文件 | 触发 | 权限 | 并发 | 超时 | 产物 |
|---|---|---|---|---|---|
| `.github/workflows/ci.yml` | `pull_request`、`push` 到 `master` | `contents: read` | 同 ref 可取消旧运行（ci 与 docs 两个 job 共享） | 20 / 25 分钟 | 检查报告（非部署资产） |
| `.github/workflows/db-pr.yml` | `pull_request` 且改动数据库面路径 | `contents: read` | 同 ref 可取消旧运行 | 35 分钟 | 数据库检查报告（非部署资产） |
| `.github/workflows/release-light.yml` | `push` tag `v*.*.*` 且通道判定为 light | 顶层 `contents: read`；发布 job `contents: write` + `packages: write` + `attestations: write` | 同一 tag 串行，不取消 | detect 5 / 发布 75 分钟 | GitHub Release 资产 + GHCR 镜像 |
| `.github/workflows/release-heavy.yml` | `push` tag `v*.*.*` 且通道判定为 heavy | 顶层 `contents: read`；发布 job `contents: write` + `packages: write` + `attestations: write` | 同一 tag 串行，不取消 | detect 5 / 发布 90 分钟 | GitHub Release 资产 + GHCR 镜像 |
| `.github/workflows/warm.yml` | 每日定时、`workflow_dispatch` | `contents: read` | 可取消 | 20 分钟 | 无（只写 pnpm 缓存） |

Runner 统一为 GitHub 托管 Linux，不使用自托管 Runner；Node 与 pnpm 版本由仓库声明（`.nvmrc`、`packageManager`），依赖安装只使用锁文件。第三方 Action 固定到完整 commit，基础镜像固定 digest，不使用浮动 tag。workflow 直接以 `bash infra/prod/scripts/ops.sh` 调用仓库入口，不安装宿主控制面、不接触 `/srv/example-prod`、不执行 `deploy`/`rollback`/`restore` 等变更命令。

`:ci`、`:db-pr`、`warm` 为只读 workflow；发布 workflow 的写权限只落在包含 `gh release create` 的发布 job（`contents: write` + `packages: write` + `attestations: write`），detect job 与其余 job 继承顶层只读权限。所有 workflow 都声明 `concurrency.group`：CI 与 PR 检查按 ref 取消旧运行，发布按 tag 串行且不取消进行中的上传。

## 3. `ci.yml`

```text
pull_request / push master
  ├─ job ci  ：checkout → 固定 Node/pnpm → pnpm install --frozen-lockfile → ops test --profile ci
  │            → 上传 .artifacts/ci/（ci-report）
  └─ job docs：checkout → 固定 Node/pnpm → pnpm install --frozen-lockfile → ops test --profile docs
               → 上传 .artifacts/ci/（docs-report）
```

| 步骤 | 契约 |
|---|---|
| 触发 | PR 与直推 `master` 都执行；不按路径跳过两个必需检查 |
| 权限 | 仅 `contents: read`；fork PR 获得只读令牌，不注入任何 secret |
| ci profile | 全仓 typecheck/lint/unit、站点构建、secrets 扫描；预算 ≤10 分钟 |
| docs profile | 知识文档审计、代码参考生成同步、VitePress 构建；预算 ≤10 分钟，冷缓存构建另计 |
| 运行方式 | 两个 profile 都实际执行且成功；缺失、跳过、名称不匹配都不算通过 |
| 失败语义 | 任一 profile 失败即失败并阻断合并；不自动重试、不降级为警告 |
| 报告 | `.artifacts/ci/<runId>/` 的报告 JSON/JUnit 与日志作为 Actions artifact 保留；不作为部署输入 |

`ci.yml` 不构建发布产物、不创建 Release、不写仓库内容。合并门禁只认同一提交上实际执行成功的必需检查；本地 `ops test` 通过不替代 Runner 结果。

## 4. `db-pr.yml`

```text
pull_request（paths：packages/backend/migrations/**、scripts/db/reconcile/**、infra/prod/sql/**）
  → checkout → 固定 Node/pnpm → pnpm install --frozen-lockfile
  → ops test --profile db（一次性 PostgreSQL、空库迁移、结构快照、对账 SQL、后端集成）
  → 上传 .artifacts/ci/（db-report）
```

| 步骤 | 契约 |
|---|---|
| 触发过滤 | 只由 PR 触发，只对三个数据库面路径生效；`push`、定时与手动触发不进入该 workflow |
| 权限 | `contents: read`；不使用 secrets 与写权限 |
| 资源 | 一次性 PostgreSQL 容器（当次 run 创建并删除），不连接开发库或公网库；宿主端口固定回环 5432 |
| 预算 | db profile ≤15 分钟；job 超时 35 分钟覆盖依赖安装、镜像拉取与清理 |
| 失败语义 | 任一检查失败即失败；不自动重试、不跳过迁移或对账项 |
| 与发布的关系 | `db-pr` 是数据库面 PR 的合并证据；heavy 通道在发布时再次执行 `db` profile，不以 PR 结果跳过大版本重跑 |

路径触发的 workflow 不能作为全量 PR 的必需状态检查：数据库面 PR 由评审确认 `db-pr` 通过，发布时由 heavy 通道二次覆盖。

## 5. `release-light.yml` 与 `release-heavy.yml`

### 5.1 前置校验与通道判定

两个发布 workflow 都监听 `v*.*.*` tag，先执行 `detect` job；判定结果决定发布 job 是否执行。`detect` 在完整历史 checkout 上完成：

| 校验 | 通过条件 |
|---|---|
| 版本格式 | tag 匹配 `vMAJOR.MINOR.PATCH`，三段均为非负整数且无前导零 |
| 提交归属 | tag 指向 `GITHUB_SHA`，且该提交属于 `origin/master` 历史（`git merge-base --is-ancestor`） |
| 工作树 | checkout 后工作树干净 |
| 唯一性 | 该 tag 尚无同名 Release；同 tag 指向不同提交时终止 |
| CDN 变量 | `vars.PRODUCTION_CDN_BASE_URL` 非空且为 `https://` 基址；该值在引用前被遮蔽 |
| 通道 | 计算 light 或 heavy，并写入 `GITHUB_STEP_SUMMARY`（不含站点资源基址） |

通道判定算法：

```text
minor == 0 且 patch == 0                     → heavy（major 版本）
否则取上一发布 tag（git tag --merged "<TAG>^" --list 'v*.*.*' --sort=-v:refname）
  无上一 tag 时以根提交为基线
  git diff --name-only <基线> <TAG> -- packages/backend/migrations scripts/db/reconcile infra/prod/sql 非空
                                             → heavy（数据库面变化）
其余                                         → light
```

判定不依赖 PR 状态、人工输入或标签文本约定，只依赖 tag 与提交历史；无上一发布 tag 的首次发布一律走 heavy，避免 fresh-history 仓因缺少基线而跳过数据库面与渲染门禁。两个 workflow 使用同一算法，只有一个发布 job 会执行。

detect 与发布 job 的第一个步骤以 `::add-mask::` 遮蔽 `OPS_ASSET_BASE_URL` 的原值与尾斜杠规范化变体，后续构建、校验与命令输出中的该 URL 均被 Actions 日志过滤；Release 正文与 step summary 的生成块不引用该变量。

### 5.2 light 通道

```text
detect（light）
  → 发布 job：遮蔽站点资源基址 → checkout → 清理 Runner 磁盘并校验 ≥15GiB 可用空间
  → 固定 Node/pnpm → pnpm install --frozen-lockfile
  → ops test --profile ci → ops test --profile docs
  → 上传检查报告 → ops ci --release-id <tag> --asset-base-url <CDN> --source github-release
  → 校验 bundle 与元数据 → 登录 GHCR 并推送 api/worker/renderer 版本 tag
  → 创建草稿 Release → 上传全部资产
  → 比对远端资产清单/大小/SHA256SUMS → 发布 Release
  → 清理超出保留数量的 Release → 输出摘要
```

| 步骤 | 契约 |
|---|---|
| 门禁 | `ci` 与 `docs` profile 全绿；不运行 `db`/`render`/`e2e` 与 `release` profile，不执行供应链扫描 |
| 构建 | 直接调用 `ops ci`，`--release-id` 取触发 tag、`--source` 取 `github-release`；干净 checkout 上不允许 `--allow-dirty` |
| 元数据 | `build-info` 的 releaseId/tag/commit、`dirty=false`、`source=github-release` 由 workflow 逐项校验；同时断言 build-info 顶层与 site 段不含 `assetBaseUrl`，公开元数据不得出现站点资源基址值 |
| 站点 | 入口资源必须引用生产 CDN 主机；仍含同源 `/assets` 引用时拒绝发布 |
| 上传 | 草稿 Release 先写全部资产，再比对远端名称、字节数与 `SHA256SUMS` 内容，最后发布为正式 Release |
| 失败 | 任一检查、构建、校验或上传失败即终止并删除未完成草稿；修复使用新 tag |

light 的通过结论只覆盖 `ci` 与 `docs`；需要 `db`/`render`/`e2e`/供应链扫描结论的发布必须走 heavy。数据库面变化由判定自动进入 heavy，不依赖评审记忆。

### 5.3 heavy 通道

```text
detect（heavy）
  → 发布 job：遮蔽站点资源基址 → checkout → 清理 Runner 磁盘并校验 ≥15GiB 可用空间
  → 固定 Node/pnpm → pnpm install --frozen-lockfile → 安装 Playwright WebKit（render/e2e 前置）
  → ops test --profile release（ci+db+render+e2e+docs+供应链扫描+ops ci 构建，≤40 分钟）
  → 上传检查报告 → 校验 bundle 与元数据 → 登录 GHCR 并推送 api/worker/renderer 版本 tag
  → 创建草稿 Release → 上传全部资产
  → 比对远端资产清单/大小/SHA256SUMS → 发布 Release
  → 清理超出保留数量的 Release → 输出摘要
```

| 步骤 | 契约 |
|---|---|
| 门禁 | `release` profile 全绿且无未批准跳过；不因 PR 已有结果跳过任何检查 |
| 构建 | release 适配器以 `OPS_RELEASE_ID=<tag>`、`OPS_BUILD_SOURCE=github-release` 调用 `ops ci`；workflow 只读取并上传同一 bundle，不重复构建 |
| 供应链扫描 | 依赖漏洞与镜像 digest 固定扫描、构建后镜像漏洞扫描由 release 适配器执行；工具缺失时记录缺口，不伪造通过 |
| 上传 | 与 light 相同的草稿 → 上传 → 远端比对 → 发布流程 |
| 失败 | 测试、构建、摘要或上传任一步失败即终止；草稿删除或标记失败，不以半成品继续 |

### 5.4 公共发布行为

- 发布 job 的 `contents: write` 只用于创建/上传/发布 Release 与按保留策略删除旧 Release；`packages: write` 与 `attestations: write` 只用于把同一批镜像（含 provenance）推送到 GHCR；不申请 `id-token` 或其他作用域。
- 发布不使用 Environment 人工审批：tag 由 tag 保护规则限制创建、禁止更新与删除，发布准入由规则与 workflow 前置校验承担。
- 站点构建必须显式传生产 CDN 基址：workflow 从 `vars.PRODUCTION_CDN_BASE_URL` 注入 `OPS_ASSET_BASE_URL` 并设置 `OPS_REQUIRE_ASSET_BASE_URL=1`；缺失或非 `https://` 时在构建前失败。该基址只作为构建输入与入口校验依据，不写入 `build-info.json`/`release.json`，Release 正文与 step summary 不展示；detect 与发布 job 首步以 `::add-mask::` 遮蔽原值与尾斜杠规范化变体，构建和校验命令中的 URL 不出现在公开 Actions 日志。发布验收断言 build-info 顶层与 site 段不含 `assetBaseUrl`，并拒绝公开元数据或 Release 正文出现该基址。
- 资产上传前先做构建预算检查与磁盘清理，构建后 `df`/目录大小写入日志，避免 Runner 磁盘耗尽导致半成品。
- 发布完成后输出机器可读摘要（tag、commit、资产名与 SHA-256），不包含站点资源基址，供部署侧在 `ops deploy` 前核对；Actions artifact 保留检查报告与构建日志，不进入部署输入。

### 5.5 发布资产

| 资产 | 内容 | 构建来源 | 部署用途 |
|---|---|---|---|
| `app-<tag>.tar.gz` | `docker save` 的 api 与 worker 镜像 | 应用 Dockerfile | `ops deploy` 加载后替换 api/worker 容器 |
| `renderer-<tag>.tar.gz` | 隔离渲染镜像 | Renderer Dockerfile | 启用 renderer override 时加载并替换 renderer 容器 |
| `site-<tag>.tar.gz` | 前端入口、`sw.js`、`manifest.webmanifest`、带 hash 的 `assets/` 与构建元数据 | 站点构建 | 安装为不可变站点版本 |
| `migrations-<tag>.tar.gz` | 有序迁移脚本、版本与逐文件 checksum 清单 | 迁移目录 | 按版本顺序执行 |
| `control-plane-<tag>.tar.gz` | 宿主 `ops` 脚本、systemd 单元、compose 文件、非密钥 env 模板、SQL、安装清单与 revision/能力标记；不含入口配置 | `infra/prod/` 白名单 | `ops deploy`/`ops rollback --with-control-plane` 安装与恢复控制面 |
| `seed-<tag>.tar.gz` | minimal seed 数据包 | seed 构建 | `--fresh-db` 初始化 |
| `SHA256SUMS` | 上述六个可部署资产的 SHA-256 | 构建后生成 | 下载完整性校验 |
| GHCR 镜像 | `ghcr.io/<owner>/<repo>/{api,worker}:<tag>` 必需；`renderer:<tag>` best-effort | 与 Release 同一批镜像重新打标 | 外部分发；renderer 失败时仍以 Release 镜像 tar 提供；不参与部署校验 |
| `build-info.json` | release-id/tag、commit、构建来源、工作树状态、构建时间、Node/pnpm/Docker、资产摘要；不含站点资源基址 | 构建后生成 | 来源与工具链核对 |
| `release.json` | bundle 清单、manifest 摘要与独立校验结果 | 构建后生成 | 部署侧读取与审计 |

`SHA256SUMS` 覆盖全部可部署资产且不含自身与 `build-info.json`；`build-info.json` 的 tag/commit 必须与触发 workflow 的 tag 及其提交一致；`release.json` 的 `verification.status` 必须为 `passed`。两个派生文件的字段格式保持稳定，部署侧只读取不生成。资产名固定为 `<product>-<tag>.<ext>`，不追加时间戳或构建序号；资产中不得出现开发机路径、构建机环境变量值、未提交文件、生产 secrets、`.env`、测试账号或用户数据；公开构建元数据不得包含站点资源基址，Release 正文与 step summary 不输出该值。

### 5.6 Release 保留

- 保留最近 5 个已发布 Release；超出后从最旧开始删除 Release 及其资产，清理在发布成功后执行。
- 删除 Release 不删除 tag；已发布 tag 永久保留，重建同一 tag 的资产属于禁止操作。
- 保留清理失败不阻断已成功发布，但写入工作流日志并在下次发布重试。
- VPS 只保留 `current` 与 `previous` 两个版本；本机缺失时从 Release 重新下载并校验，超出 Release 保留范围则视为回滚点不足，部署拒绝继续。

## 6. `warm.yml` 与缓存

`warm.yml` 每晚只预热 pnpm store，只影响后续依赖安装时长，不产生检查结论或发布资产：

```text
schedule（UTC 18:00）/ workflow_dispatch
  → checkout 默认分支
  → 安装固定工具链（setup-node cache: pnpm）
  → pnpm install --frozen-lockfile（填充 store 缓存）
  → 结束（不创建 Release、不写仓库内容、不预热 Docker 层）
```

缓存规则：缓存不参与判定，命中不跳过任何必需步骤；禁止缓存测试结果、数据库状态、身份凭据、Release 资产或跨 tag 的未校验产物。预热失败只生成工作流失败记录，不阻断发布；发布构建在缓存全 miss 时仍须完成。`ops ci` 以 `docker build` 构建镜像，不消费 buildx `type=gha` 层缓存，因此 warm 不预热 Docker 层，warm 也不是发布门禁。

## 7. 本地发布包 `ops ci`

GitHub Release 不可用时，开发/构建机执行 `ops ci`，从当前 HEAD 构建与发布 workflow 同口径的本地 release bundle：

```text
ops ci [--release-id <id>] [--allow-dirty] [--asset-base-url <url>] [--source <local-fallback|github-release>]
  → 预检：工作树干净（默认）、Node/pnpm、Docker、构建机身份
  → 构建：工作区 → 站点 → 迁移包 → 控制面归档 → minimal seed 包 → api/worker 镜像 → renderer 镜像
  → 生成：SHA256SUMS、build-info.json、release.json
  → 校验：文件非空、SHA-256 复算、SHA256SUMS 交叉核对、commit/release-id/dirty 绑定
  → 原子发布到 .artifacts/releases/<release-id>/（日志在 logs/）
```

| 契约 | 说明 |
|---|---|
| 运行位置 | 开发/构建机；`.51` 与生产宿主明确拒绝（地址或宿主控制面标识），VPS 不构建 |
| release-id | 默认 `local-<HEAD 短提交>`，脏树追加 `-dirty`；显式 `--release-id` 必须符合字母/数字/._-，最多 64 字符；发布通道使用触发 tag |
| 站点基址 | `--asset-base-url` 注入 `VITE_ASSET_BASE_URL`；发布构建必须显式传生产 CDN 基址，由 workflow 的 `vars.PRODUCTION_CDN_BASE_URL` 提供；基址只进入站点构建与入口引用，不写入 `build-info.json` |
| 工作树 | 默认已跟踪与未跟踪文件均干净；`--allow-dirty` 只允许构建并把 `dirty=true` 写入元数据，不能作为正式发布来源 |
| 资产一致性 | 与发布 workflow 使用同一套文件名、`SHA256SUMS` 格式与 `build-info` 字段；缺任一项或校验失败不发布 bundle |
| 并发与失败 | 同一时间只允许一个本地构建；失败保留 staging 与 `logs/`，不生成可部署目录；重跑同一 release-id 原子替换 |
| 测试边界 | `ops ci` 不运行测试、不宣称检查通过；`release` profile 先跑完全部门禁，再调用本命令构建 |

bundle 目录布局：

```text
.artifacts/releases/<release-id>/
  app-<release-id>.tar.gz
  renderer-<release-id>.tar.gz
  site-<release-id>.tar.gz
  migrations-<release-id>.tar.gz
  control-plane-<release-id>.tar.gz
  seed-<release-id>.tar.gz
  SHA256SUMS
  build-info.json
  release.json
  logs/
```

## 8. 与 `ops deploy --release` 的衔接

| 部署输入 | 标准来源 | 兜底来源 | 校验 |
|---|---|---|---|
| release 标识 | GitHub Release 的语义化 tag | 本地 release-id（`local-<短提交>[-dirty]`） | 语义化格式或本地标识规则、commit 绑定 |
| 资产集合 | Release 资产 | 本地 bundle 或部署暂存目录 | 基础四资产齐全且文件名匹配 release-id；控制面归档与 seed 包存在时按六资产严格校验；`--fresh-db` 要求 seed 包存在 |
| 完整性 | `SHA256SUMS` | 同格式校验文件 | 逐文件复算，缺一即拒绝 |
| 来源绑定 | `build-info.json` | 同字段构建信息 | tag/commit 一致；存在 `fetch.json` 时校验分发来源与降级事实 |
| 回滚点 | 本机保留的上一 release | 同标准路径 | 镜像与站点版本可用或可从 Release 重新校验；不可得时拒绝部署 |
| 部署前备份 | OSS `pre-deploy` 备份点 | 同标准路径 | 远端对象、大小、清单与摘要校验 |

`ops deploy` 只选择一个来源：存在完整且校验通过的 Release 时使用 Release；GitHub 不可用时使用目标根目录 `releases/<release-id>/` 的本地暂存 bundle；两者不混用、不拼接、不以“本地重建认为相同”替代。部署记录保存资产来源与摘要，回滚只使用本机保留或重新校验过的版本。

部署预检从已通过入口摘要校验的站点入口推导 `site.assetBaseUrl`，供 `releases.json` 的 `cdnBase` 写入；旧 bundle 继续读取 `build-info` 顶层或 `site` 段的 `assetBaseUrl`。入口含多个不同基址时预检拒绝部署。

## 9. 失败语义

| 场景 | 工作流行为 | 是否产生可部署 Release |
|---|---|---|
| tag 格式、历史归属或工作树校验失败 | 在测试前终止 | 否 |
| 通道判定失败 | 两个发布 workflow 的发布 job 都不执行 | 否 |
| light 门禁（`ci`/`docs`）或 heavy 门禁（`release`）失败 | 终止并保留日志与报告 | 否 |
| 镜像、站点或迁移包构建失败 | 终止，不发布半成品 | 否 |
| `SHA256SUMS`/`build-info`/`release.json` 生成或复算失败 | 终止，删除该次上传尝试 | 否 |
| 草稿资产缺失或远端校验不一致 | 删除草稿，不发布 | 否 |
| 上传中断 | 草稿删除或保留为失败状态；修复后新 tag 重发 | 否 |
| 保留清理失败 | 记录失败并在下次发布重试 | 已发布版本不受影响 |
| 权限不足 | 终止并报告权限问题 | 否 |
| 缓存不可用或 miss | 继续构建，只影响时长 | 是，结论不变 |
| 预热失败 | 仅工作流失败，不影响发布 | 是 |
| 同名 tag 已发布或指向不同提交 | 终止；禁止移动或复用 tag | 否 |

失败即停，不自动重试测试；修复通过新版本 tag 重新发布。Actions 记录、资产摘要与发布摘要共同构成发布证据，不额外引入证明服务。

## 10. 安全边界

- **权限最小化**：PR workflow 只读令牌；发布 workflow 顶层只读，只有发布 job 申请 `contents: write`；不申请 `id-token`、`packages`、`actions: write`。
- **凭据隔离**：仓库与 Actions 不保存公网 SSH、数据库、OSS、应用 secrets 或部署凭据；生产凭据只在 VPS 的 root-only secrets 中。
- **供应链固定**：第三方 Action 固定 commit，基础镜像固定 digest，依赖只来自锁文件与固定源；构建不执行网络脚本安装未固定版本。
- **不可信输入**：不对 fork PR 使用 `pull_request_target` 或注入写令牌；PR 不执行需要 secrets 的步骤；Actions 日志不打印环境变量值与凭据，站点资源基址在日志中遮蔽且不进入公开构建元数据与 Release 正文。
- **资产内容**：站点 tar 不含 `.env`、开发配置与测试资产；迁移包只含 schema 变更与执行元数据；镜像不内嵌 secrets。
- **公开可审计**：仓库、workflow 定义与 Release 公开；信任由运行记录与摘要清单承担，不引入签名、attestation 或 SBOM 作为补救。
- **部署不去令牌化**：VPS 下载公开 Release 不需要 token；Actions 不接收 VPS 的部署指令，也不持有 VPS 的任何长期凭据。

## 11. 本地静态校验

`scripts/ci/workflows-check.mjs` 解析 `.github/workflows/*.yml`，由 `ops test --profile ci` 的 unit 适配器执行；它不替代 GitHub Actions 实跑。检查集合：

| 规则 | 断言 |
|---|---|
| `workflow-set` | 固定五份 workflow 文件；出现未登记文件或缺少文件即违规 |
| `trigger`/`concurrency`/`timeout`/`permissions` | 顶层 permissions 存在、`concurrency.group` 存在、每个 job 有正整数超时；只读 workflow 不得出现写权限 |
| `actions-pinned`/`actions-allowed` | 每个 `uses` 固定到 40 位 commit，且属于登记 Action 集合 |
| `shell-syntax` | 每个 `run` 块通过 `bash -n` |
| `forbidden-capabilities` | 禁止 `pull_request_target`、`secrets.`、自托管 Runner、生产 SSH/传输命令、镜像 push/login |
| `ci-contract` | `ci.yml` 同时响应 PR 与 push master，执行 `ci` 与 `docs` profile，不运行 release/db/render/e2e |
| `db-pr-contract` | 只由 PR 触发，触发路径覆盖三个数据库面目录，执行 db profile，不运行其它 profile |
| `release-light-contract` | tag 触发、通道判定、ci+docs 门禁、`ops ci` 构建、不得运行 release/db/render/e2e |
| `release-heavy-contract` | tag 触发、通道判定、`release` profile 全量门禁，不重复单跑组成 profile |
| `release-channel` | 判定脚本含 semver 校验、major 分支、数据库面 diff 与双通道标记；发布 job 由 detect 输出的 mode 门控 |
| `release-tag`/`release-cdn`/`release-source` | tag 归属、工作树、Release 唯一性、CDN 变量与 CDN 基址注入、heavy 的构建来源 |
| `release-privacy` | Release 正文与 step summary 不输出站点资源基址；detect 与发布 job 在引用该值前遮蔽其值 |
| `release-publish`/`release-retention`/`release-permissions`/`release-disk` | 草稿 → 远端比对 → 发布、保留 5 个、写权限收窄到发布 job、构建前磁盘清理与预算 |
| `warm-cache-scope` | warm 只预热 pnpm store，不使用 buildx/type=gha，不是测试或发布门禁 |

## 12. 扩展与维护

- 新增发布资产：同时更新构建步骤、`SHA256SUMS` 覆盖范围、`build-info` 记录范围、`ops deploy` 的校验与本文；资产命名仍为 `<product>-<tag>.<ext>`。
- 新增或调整 workflow：必须声明触发、最小权限、并发、超时与失败语义，并同步本表、`workflows-check.mjs` 的固定文件集合与发布契约断言；不得引入生产凭据、自托管 Runner 或对外部署入口。
- 调整发布通道判定：同步更新两个发布 workflow 与 `release-channel` 断言，保持 light/heavy 门禁组合与失败语义；判定条件不得放宽到“数据库面变化可走 light”。
- 调整保留：Release 5 个与 VPS 2 个是部署可回退性的边界；减少前必须确认回滚点仍可从本机或 Release 获得。
- 缩短构建时间：优先优化缓存、并行与镜像分层，不删减 `release` profile 检查；GitHub 长期不可用时重新评估兜底传输与来源审计，而不是在 VPS 构建。

## 13. 相关文档

[ci-release-design.md](../operations/ci-release-design.md)、[release-and-trust.md](../operations/release-and-trust.md)、[ci-test-strategy.md](../operations/ci-test-strategy.md)、[deployment-design.md](../operations/deployment-design.md)、[static-asset-versioning.md](../operations/static-asset-versioning.md)、[production-runbook.md](../operations/production-runbook.md)、[host-ops.md](./host-ops.md)；外部平台能力依据见[GitHub Actions 发布能力](../../research/github-actions-release-primitives.md)。
