# CI 与发布构建

本文回答“发布产物在哪里、由哪些工作流构建、light/heavy 发布通道如何判定、失败时发生什么”；它位于交付面，承接[运维平台总体设计](./devops-platform.md)的构建入口，向[发布与信任](./release-and-trust.md)提供可部署的产物，向[部署设计](./deployment-design.md)提供被消费的对象。相邻文档：测试 profile 见[CI 测试体系](./ci-test-strategy.md)，公网部署见[deployment-design.md](./deployment-design.md)，站点版本见[static-asset-versioning.md](./static-asset-versioning.md)，workflow 级实现契约见[CI 与发布实现](../implementation/ci-workflows.md)。

## 1. 边界与不变式

1. **构建一次，部署在 VPS**：发布产物在 GitHub Actions 托管 Runner 上由 tag 触发构建一次；公网 VPS 只下载或读取、校验和运行，从不构建镜像或站点。GitHub Release 是标准部署来源，`ops ci` 本地包是 GitHub 不可用时的兜底。
2. **可部署产物只构建一次**：同一 tag 的 bundle 由 release 通道构建一次，workflow 只校验并上传该 bundle，不重复构建；部署不重新构建，也不接受“本地重新构建后认为相同”的替代物。
3. **公开仓库零生产凭据**：仓库与 GitHub Release 公开，VPS 下载产物不需要 token；Actions 不保存公网 SSH、数据库、OSS、应用 secrets 或部署凭据，只使用 `github.token` 与仓库变量。
4. **发布即不可变**：tag、Release 资产与本地 bundle 不覆盖、不移动；修复通过新 tag 产生新发布。
5. **测试入口唯一**：workflow 的检查只调用 `ops test`，构建只调用 `ops ci`；不得在 workflow 内直接调用 pnpm、Vitest、Playwright 或扫描器。`ops ci` 不是测试入口。
6. **发布通道不改变产物契约**：light 与 heavy 通道产出同一套 bundle、同一份 `SHA256SUMS`/`build-info.json`/`release.json`，差异只在门禁范围。
7. **两档发布通道**：普通 tag 走轻量通道（ci + docs 门禁），`vX.0.0` 或数据库面发生变化的 tag 强制重型通道（全量 release profile）；数据库面变化不得以轻量通道发布。
8. **本地包不改变产物契约**：GitHub 不可用时 `ops ci` 在开发/构建机构建同一套产物，经受控传输交给 `ops deploy`；部署记录标注产物来源。

明确不提供（非当前设计）：独立私有镜像仓库、密钥签名与构建证明链、发布状态机、在 VPS 上构建、由 GitHub Actions 直接部署公网、发布 Environment 人工审批。公共容器镜像作为 Release 的附加分发渠道推送到 GHCR，不改变 Release 作为部署来源。

## 2. 组成与职责

### 2.1 工作流

| 工作流 | 触发 | 门禁 | 职责 |
|---|---|---|---|
| `ci.yml` | PR、直推 master | `ops test --profile ci` 与 `ops test --profile docs`（拆两个并行 job） | 全仓检查与文档门禁；合并必需检查 |
| `db-pr.yml` | PR 且改动数据库面路径 | `ops test --profile db` | 空库迁移、结构快照、对账 SQL、后端集成 |
| `release-light.yml` | 推送语义化 tag `vX.Y.Z` 且通道判定为 light | `ci` + `docs` 门禁，随后 `ops ci` 构建 | 校验 tag、构建 bundle、草稿校验后发布 GitHub Release |
| `release-heavy.yml` | 推送语义化 tag 且通道判定为 heavy | `ops test --profile release`（ci+db+render+e2e+docs+供应链扫描+构建） | 全量门禁、构建 bundle、草稿校验后发布 GitHub Release |
| `warm.yml` | 每晚定时、手动触发 | 无门禁 | 预热 pnpm store，只影响时长，不影响结论 |

`db-pr.yml` 只在 PR 上运行：`ci.yml` 已覆盖 PR 的代码检查，重型数据库门禁只在数据库面改动时触发，避免阻塞与数据库无关的日常提交。PR 的必需检查是 `ci` 与 `docs`；数据库面 PR 还必须通过 `db-pr`，该检查由评审纪律与路径级触发共同保证。

### 2.2 发布通道判定

tag 推送后，发布 workflow 的 `detect` job 先做前置校验并从 git 历史计算通道，判定结果决定执行 light 还是 heavy job。轻量与重型两个 workflow 都监听 `v*.*.*` tag，只有一个会因判定结果继续执行。

| 判定 | 条件 | 通道 |
|---|---|---|
| major 版本 | tag 形如 `v<major>.0.0` | heavy |
| 首个发布 | 无上一发布 tag，fresh-history 或新仓没有可比较基线 | heavy |
| 数据库面变化 | 自上一发布 tag 到当前 tag 的 diff 命中 `packages/backend/migrations`、`scripts/db/reconcile`、`infra/prod/sql` 任一目录 | heavy |
| 其余 | 普通 `vX.Y.Z` 语义化 tag | light |

判定是确定性的：`detect` 在完整历史 checkout 上执行；tag 格式非法、tag 提交不匹配、tag 不属于 master 历史、工作树不干净、同名 Release 已存在或仓库变量缺失时终止，不产生可部署 Release。通道判定在测试与构建之前完成，light 与 heavy 共用同一判定脚本。

| 门禁 | light | heavy |
|---|---|---|
| `ci` profile | 执行 | 由 `release` profile 覆盖 |
| `docs` profile | 执行 | 由 `release` profile 覆盖 |
| `db` profile | 不执行（数据库面未变化） | 执行 |
| `render`/`e2e` | 不执行 | 执行 |
| 依赖漏洞与镜像 digest 扫描、镜像漏洞扫描 | 不执行 | 执行 |
| 产物构建与 bundle 校验 | 执行 | 执行 |
| GitHub Release 上传与保留清理 | 执行 | 执行 |

裁剪依据是数据库面与前端渲染面未变化；light 仍执行覆盖全仓代码、站点构建与文档的门禁，并完成同一套 bundle 校验，不降级产物、不跳过构建。需要完整供应链扫描的发布必须走 heavy：依赖或镜像变更触及数据库面时由判定自动进入 heavy，其余情况由发布评审决定是否以 major 版本或人工在受控构建机执行 `release` profile 验证。

### 2.3 权限与环境

| 能力 | PR（ci/db-pr） | tag 发布（light/heavy） |
|---|---|---|
| 仓库内容读取 | 需要 | 需要 |
| GitHub Release 写入 | 无 | 需要（仅发布 job 的 `contents: write`） |
| 生产 SSH/数据库/OSS 凭据、secrets | 无 | 无 |
| 仓库变量 | 无 | `vars.PRODUCTION_CDN_BASE_URL` |
| 第三方 Action | 固定到完整 commit | 固定到完整 commit |
| Runner | GitHub 托管 Linux | GitHub 托管 Linux，构建前清理磁盘并校验预算 |

构建环境固定：Node 与 pnpm 版本由仓库声明（`.nvmrc` 与 `packageManager`），依赖安装使用锁文件；第三方 Action 使用 commit 固定版本，不使用浮动 tag。Actions 令牌只用于读取仓库与操作本仓库 Release，不申请 `packages`、`id-token` 或其他写作用域。

构建可复现性约束：构建只从 tag 指向的干净提交开始，不在构建期间执行修改工作树的步骤；依赖安装只来自锁文件与固定源；基础镜像固定 digest。构建产物不包含开发机路径、构建机环境变量值或未提交文件。

### 2.4 交付物来源边界

| 来源 | 产物 | 是否可部署 |
|---|---|---|
| GitHub Release（标准路径） | 全部发布产物 + `SHA256SUMS` + `build-info.json` + `release.json` | 是 |
| `ops ci` 本地发布包 | 同一构建脚本产物 + 摘要清单 | 是；GitHub 不可用时的应急来源，部署记录标注来源 |
| GitHub Actions 中间 artifact | 工作流内部报告、日志、中间文件 | 否，不是 Release |
| 本地手工构建或镜像 tag | 无校验清单的产物 | 否 |

### 2.5 缓存

缓存只加速依赖下载与编译：`warm.yml` 只预热 pnpm store，由 `setup-node` 的 `cache: pnpm` 消费。`ops ci` 使用 `docker build`，不消费 buildx `type=gha` 层缓存，因此 Docker 层缓存不在预热与发布契约内。缓存 key 绑定操作系统、Node 版本、锁文件与工具链版本；缓存 miss 只影响时长，不影响测试结论。禁止缓存测试结果、数据库状态、身份凭据或跨 tag 的未校验产物。

## 3. 关键流程

### 3.1 PR 与直推 master

```text
PR / push master
  ├─ ci.yml job ci   → ops test --profile ci（typecheck/lint/ui-framework/unit/site/secrets）
  └─ ci.yml job docs → ops test --profile docs（文档审计/生成同步/VitePress 构建）
数据库面路径变更的 PR
  └─ db-pr.yml → ops test --profile db（一次性 PostgreSQL、空库迁移、对账与后端集成）
```

`ci` 与 `docs` profile 的通过只代表其覆盖范围通过；合并门禁要求同一提交的必需检查实际执行且成功，缺失、跳过或名称不匹配均不成立。数据库面 PR 的 `db-pr` 结果属于发布前证据，不因 PR 已合并而跳过 heavy 通道的 `db` 重跑。

### 3.2 tag 发布

```text
推 tag vX.Y.Z（master HEAD、工作树干净）
  → detect：校验 tag 格式、提交归属、工作树、Release 唯一性、CDN 基址变量
  → 通道判定：light / heavy
  → light：ops test --profile ci → ops test --profile docs
           → ops ci --release-id <tag> --asset-base-url <CDN> --source github-release
  → heavy：ops test --profile release（含 db/render/e2e/docs/供应链扫描与 ops ci 构建）
  → 校验 bundle：六资产齐全、SHA256SUMS 复算、build-info 的 tag/commit/dirty、公开元数据不含站点基址、release.json 通过
  → 创建草稿 Release → 上传全部资产 → 比对远端资产清单/大小/校验文件 → 发布 Release
  → 清理超出保留数量的 Release → 输出发布摘要
```

- tag 发布时以 tag 作为 release-id，使 bundle 的 release-id/tag 与触发 tag 一致；workflow 只读取并上传该 bundle，不重复构建。light 通道通过 `--release-id`、`--asset-base-url`、`--source github-release` 显式传参；heavy 通道通过 `OPS_RELEASE_ID`、`OPS_ASSET_BASE_URL`、`OPS_BUILD_SOURCE` 环境变量透传给 release 适配器内的 `ops ci`。
- 构建来源如实写入 `build-info.source`：GitHub Actions 为 `github-release`；本地执行 `release` profile 或直接 `ops ci` 时为 `local-fallback`。伪装环境写 `github-release` 会被构建入口拒绝。
- 发布站点构建必须显式传生产 CDN 基址（与 `ops ci --asset-base-url` 同口径）。workflow 从仓库变量 `vars.PRODUCTION_CDN_BASE_URL` 注入，并设置 `OPS_REQUIRE_ASSET_BASE_URL=1` 使缺失或非 `https://` 基址在测试与构建之前失败；发布验收核对入口资源引用主机为 CDN 域名。该基址只作为构建输入与验收依据，不写入 `build-info.json`/`release.json`，Release 正文与 Actions step summary 不展示；detect 与发布 job 在引用它之前以 `::add-mask::` 遮蔽原值及尾斜杠规范化形式，避免出现在公开 Actions 日志。发布验收同时断言 build-info 顶层与 site 段不含 `assetBaseUrl` 字段，并拒绝公开元数据或 Release 正文出现该基址。
- 上传是原子的：先创建草稿 Release，再上传全部资产，随后比对远端资产名称、字节数与 `SHA256SUMS` 内容，全部通过后才把草稿发布为正式 Release。任一产物缺失或校验不完整时删除草稿，不产生可部署 Release。
- Release 保留最近 5 个；超出后从最旧开始删除，删除操作只作用于已发布 Release，不改动 tag。保留清理失败不阻断已成功发布，但写入工作流日志并在下次发布重试。
- 发布完成后输出机器可读摘要（tag、commit、资产名与 SHA-256），不包含站点资源基址，供部署侧在 `ops deploy` 前核对；构建日志与测试报告作为 Actions 记录保留，不作为部署输入。
- 发布 workflow 不自动重试检查；失败即停。已发布 tag 与 Release 资产不覆盖、不移动。

#### tag 与上传约定

- tag 创建前检查：目标提交已在 master、工作树干净、版本为语义化格式、无同名 tag；tag 推送后不删除、不移动，由 tag 保护规则强制。
- 资产命名包含产品与 tag（如 `<product>-<tag>.tar.gz`），`SHA256SUMS`、`build-info.json` 与 `release.json` 随资产一起上传。
- 上传中途失败时删除该次未完成的草稿；修复后使用新 tag 重新发布。

### 3.3 本地发布包：`ops ci`

GitHub 不可用时，开发/构建机执行 `ops ci`：

```text
ops ci [--release-id <id>] [--allow-dirty] [--asset-base-url <url>] [--source <local-fallback|github-release>]
       → 构建同一套发布产物（app/renderer 镜像 tar.gz、站点 tar.gz、迁移包、
         control-plane tar.gz、seed 包、SHA256SUMS、build-info.json、release.json）
       → 输出 .artifacts/releases/<release-id>/（原子替换，日志在 logs/）
       → 受控传输到 VPS 部署暂存目录
       → ops deploy --release <release-id> 按同一流程校验与部署
```

控制面归档包含宿主 `ops` 脚本、systemd 单元模板、compose 文件、非密钥 env 模板与对账/补码 SQL，不包含入口 Caddy 配置；归档内清单记录安装路径、权限、大小、SHA-256 与控制面 `revision`/能力标记；归档内容按安装路径排序、清单不含时间戳，构建时间只写入 `build-info.json`，保证同一 commit 的清单稳定。`ops ci` 不打包 secrets、本地路径、测试、旧 CI hook 或任何入口配置。

`ops ci` 的 `--source` 只写构建来源（`github-release`/`local-fallback`）；`github-release` 要求 `GITHUB_ACTIONS=true`、语义化 tag release-id 与干净工作树。镜像/下载来源不属于构建元数据，由下载器写入暂存目录的 `fetch.json`（`github-release`/`mirror`）。

构建与传输/部署分离：`ops ci` 只构建并校验本地 bundle，不推送 registry、不传输、不部署；默认要求工作树已跟踪与未跟踪文件均干净，`--allow-dirty` 只允许构建并在元数据记录 `dirty=true`。构建机身份在写操作前校验，`.51` 与生产宿主拒绝执行。release-id 默认 `local-<HEAD 短提交>`，脏树追加 `-dirty`；部署侧按同一摘要口径校验。本地包路径固定为开发机 `.artifacts/releases/<release-id>/` → 目标根目录 `releases/<release-id>/`，传输前后双端复算 `SHA256SUMS`。GitHub Actions 的发布 job 在 bundle 校验通过后，把同一批镜像重新打标并推送到公共 GHCR；推送是 Release 发布流程的附加分发步骤，不进入 `ops ci`，也不改变部署来源。

本地包路径不产生 GitHub Release，产物摘要与部署记录写入 `ops/history/`，并标注 `local-fallback` 来源。传输使用受控 SSH 通道写入部署暂存目录，不使用公开共享目录；VPS 侧仍执行摘要校验与备份门禁，校验不通过即终止。

### 3.4 缓存预热

`warm.yml` 每晚预热 pnpm store，为次日的 PR 与 tag 构建缩短依赖安装时间。Docker 层缓存不预热：`ops ci` 使用 `docker build`，不消费 buildx `type=gha` 缓存；warm 不是发布门禁，也不得被当作构建成功的依据。预热失败只生成工作流失败记录，不阻断发布；发布构建在缓存缺失时必须仍能完成，且不改变检查结论。

### 3.5 发布源启用边界

`ops deploy --release <release-id>` 中的 `<release-id>` 解析为一个 release bundle：镜像 tar、站点 tar、迁移包、控制面归档、minimal seed 包、`SHA256SUMS`、`build-info.json` 与 `release.json`；既有四/五资产 bundle 仍可被预检识别，但缺席控制面或 seed 时按兼容输入处理并在部署证据中标记降级（`--fresh-db` 要求 seed 包存在）。生产部署接受两类同口径来源：GitHub Release（含经配置镜像下载）与 `ops ci` 本地发布包；GitHub Release 链启用后为标准来源，未启用时解析本地暂存目录。两类来源都必须包含上述资产，部署前完成摘要、标识与 commit 校验；来源差异只写入部署历史，不改变校验口径。

标准来源通过 `ops release fetch <tag>` 落盘到目标根目录 `releases/<tag>/`：从 GitHub Release 下载，或按优先级（显式 `--mirror` > `GUIWEI_RELEASE_MIRROR` > `RELEASE_MIRROR` > 默认 GitHub）与可配置顺序（默认 GitHub 后镜像）使用镜像；单来源失败/校验不通过时回退下一来源，全部失败则零残留拒绝。`ops deploy` 只消费已校验暂存目录；`--fetch` 是显式联网选项，未给出时本地缺失只提示先 fetch，不静默下载。`fetch.json` 记录分发来源（`github-release`/`mirror`）与降级事实；`build-info.source` 仍只记录构建来源（`github-release`/`local-fallback`）。

GitHub Release 链未启用时，生产部署使用本地包：构建在开发机完成，经受控 SSH 通道传到部署暂存目录，`.51` 受控终端执行 `ops deploy --release <release-id>`，按与 Release 相同的流程完成校验、备份、迁移、单槽替换、健康检查与回滚。GitHub Release 链建立后，标准来源切换为 Release；`ops ci` 退回 GitHub 不可用时的应急路径，已部署版本的回滚点仍按发布产物保留。本地 `vX.Y.Z` tag 只标识提交与 bundle，不等同于 GitHub Release 已发布。

### 3.6 依赖下载来源与超时

构建必须能在两类网络环境复现：本地开发/构建机与 `.51` 位于国内网络，GitHub 托管 Runner 位于外网。来源按环境显式选择，不靠连通性隐式回退：

| 下载项 | 本地与 `.51`（默认） | GitHub Actions | 实现位置 |
|---|---|---|---|
| npm/pnpm | `https://registry.npmmirror.com` | `https://registry.npmjs.org` | 根 `.npmrc`；workflow 的 `npm_config_registry` 覆盖 |
| Debian apt（renderer runtime） | `mirrors.aliyun.com` | `deb.debian.org` | Dockerfile `APT_MIRROR` build-arg |
| Playwright WebKit | 先 `https://cdn.npmmirror.com/binaries/playwright`，缺失时显式回退官方 | `https://cdn.playwright.dev` | Dockerfile `PLAYWRIGHT_DOWNLOAD_HOST`/`PLAYWRIGHT_FALLBACK_HOST` |
| pip | 无 Python 依赖 | 无 Python 依赖 | 当前构建不下载 pip 包 |

`NPM_REGISTRY`/`APT_MIRROR`/`PLAYWRIGHT_DOWNLOAD_HOST` 由 release 构建入口读取并透传为 `--build-arg`；未设置时 Dockerfile 使用国内默认（`.51` 的用户级 npm 配置只影响宿主命令，不进入镜像）。GitHub workflow 同时设置三者与 `npm_config_registry`，因此仓库 `.npmrc` 的国内源不会影响 Runner；仓库内不提交 GitHub 专用的镜像源覆盖。

超时分两层：Dockerfile 内每个下载/安装 `RUN` 用 `timeout` 包裹；宿主侧 `ops ci` 为依赖安装、站点构建、打包、API/Worker 镜像构建、renderer 镜像构建与镜像保存分别设置单步硬超时，单步超时先 SIGTERM 整个进程组、宽限期后 SIGKILL，并设置 bundle 总预算（默认 1800s，`OPS_BUNDLE_BUDGET_MS` 可调），超时在日志中输出步骤、命令、超时值、耗时与日志尾部。

依赖漏洞审计不跟随构建镜像源：`security-scan --deps` 固定使用公共 npm registry 的 security-audit 接口（国内镜像不代理该接口），否则 release 门禁会在审计阶段以 precondition 失败。

### 3.7 公共容器镜像（GHCR）

发布 job 在草稿 Release 校验通过后登录 `ghcr.io`（使用 `GITHUB_TOKEN`，不引用仓库 secrets），把同一批已构建镜像推送到公共 GHCR：

| 镜像 | 地址 | 构建来源 |
|---|---|---|
| API | `ghcr.io/<owner>/<repo>/api:<tag>` | `guiwei/api:<tag>` |
| Worker | `ghcr.io/<owner>/<repo>/worker:<tag>` | `guiwei/worker:<tag>` |
| Renderer | `ghcr.io/<owner>/<repo>/renderer:<tag>` | `guiwei/renderer:<tag>` |

- 只推版本 tag，不推 `latest` 等移动 tag，保持发布单元不可变；镜像 digest 写入 Release 说明，便于与 `build-info.json` 的 commit/tag 对齐。
- GHCR 是分发渠道，不是部署来源：`ops deploy` 仍消费 Release 中的镜像 tar 与 `SHA256SUMS`，不直接拉取 registry；公开镜像不携带生产凭据。
- API 与 Worker 镜像推送失败即终止发布；Renderer 镜像带 provenance/attestation，GHCR 对 Actions token 可能拒绝其 manifest，失败只记录告警，Release 继续并以镜像 tar 提供 renderer。
- 发布 job 需要 `contents: write`、`packages: write` 与 `attestations: write`；其余 job 与顶层保持只读。
- 首次推送后由维护者把包可见性设为 public，再在 README 中作为公共入口列出。

## 4. 契约与失败语义

发布完成检查：

| 检查 | 通过条件 |
|---|---|
| tag 与提交 | `vX.Y.Z`、属于 master 历史、工作树干净 |
| 通道判定 | light/heavy 判定与 tag 历史一致；数据库面变化进入 heavy |
| 测试 | light：`ci`+`docs` 全绿；heavy：`release` profile 全绿，无跳过与告警降级 |
| 产物 | 六个资产、`SHA256SUMS`、`build-info.json`、`release.json` 齐全；来源字段分工正确 |
| 摘要 | 每个资产与 `SHA256SUMS` 一致，`build-info` 的 tag/commit/dirty 一致，公开元数据不含站点资源基址 |
| 上传 | 草稿资产清单、大小与校验文件复核通过后发布；保留策略生效 |
| 证据 | Actions 记录、资产摘要与发布摘要可复制 |

| 步骤 | 失败处理 | 是否产生可部署 Release |
|---|---|---|
| tag 校验（历史、格式、工作树） | 终止工作流，不构建 | 否 |
| 通道判定失败 | 终止，两个通道的发布 job 都不执行 | 否 |
| 门禁失败（light 的 ci/docs、heavy 的 release） | 终止，保留日志与报告 | 否 |
| 镜像/站点/迁移包构建失败 | 终止，不发布半成品 | 否 |
| 下载/安装步骤超时 | 终止进程组并按失败上报，不发布半成品 | 否 |
| `SHA256SUMS`/`build-info` 生成或复算失败 | 终止，删除该次上传尝试 | 否 |
| 草稿上传不完整或远端资产校验不一致 | 删除草稿，不发布 | 否 |
| 保留清理失败 | 记录失败并在下次发布重试；已发布版本不受影响 | 是（已成功发布） |
| 权限不足 | 终止，报告权限问题 | 否 |
| 缓存不可用 | 继续构建，只影响时长 | 是（结论不变） |
| 下载来源全部失败或摘要不符 | `ops release fetch` 退出 4，零残留；不生成可部署暂存 | 否 |
| 镜像扫描器缺失 | heavy 构建后记录 `imageScan=unavailable` 缺口；来源/digest 校验仍执行 | 是（缺口显式） |
| 镜像扫描发现 HIGH/CRITICAL | release profile 失败，不产出可发布 bundle | 否 |
| tag 已存在且指向不同提交 | 终止；禁止移动或复用 tag | 否 |
| Release 保留策略清理了仍被引用的版本 | 部署前检查回滚点；必要时从 Release 重新下载并校验 | 视回滚点是否可用而定 |

发布 workflow 不自动重试测试；失败即停。Release 保留最近 5 个，超过的旧 Release 由保留策略清理，不删除仍被 `ops deploy` 回滚引用的版本。缓存与预热只服务于构建时长：预热失败、缓存不可用或 Runner 性能波动都不改变检查结论与发布判定。

## 5. 仓库级配置

发布链依赖以下 GitHub 仓库配置。配置表达为仓库 Rulesets、Actions 变量与工作流权限，不使用发布 Environment 人工审批；tag 保护是发布准入的实际闸门。

| 配置 | 要求 | 作用 |
|---|---|---|
| 默认分支 | `master` | PR 与发布 tag 的基线；tag 必须指向 master 历史 |
| 分支 Ruleset（master） | 禁止删除与强制推送；要求通过 PR 合并；必需状态检查为 `ci` 的两个 job 与文档检查 | 合并门禁；直推只允许维护者按规则绕过 |
| 状态检查 | `ci / ops test (ci)`、`ci / ops test (docs)` 必需；`db-pr / ops test (db)` 在数据库面 PR 上必需 | 合并前检查实际执行且成功 |
| tag Ruleset（`refs/tags/v*`） | 限制创建为维护者；禁止更新、删除与强制推送 | tag 不可变；发布修复只能新 tag |
| 工作流文件保护 | `.github/workflows/**` 的修改必须经 PR 与评审 | 防止发布流程被单人绕过 |
| Actions 权限 | 默认只读；发布 job 在 workflow 内申请 `contents: write` | 零生产凭据；最小权限 |
| 仓库变量 | `vars.PRODUCTION_CDN_BASE_URL` 为生产 CDN 的 `https://` 基址（变量而非 secret） | 站点产物使用生产 CDN 源；缺失时发布在构建前失败；该值只作构建输入，Actions 日志遮蔽且不进入 Release 正文、step summary 与公开构建元数据 |
| secrets | 不配置生产 SSH/数据库/OSS/应用凭据；发布不使用 secrets | 公开仓库零凭据边界 |
| Release 保留 | 最近 5 个；tag 永久保留 | 部署回滚点与仓库体积的边界 |

必需状态检查与路径触发存在取舍：`db-pr` 只在数据库面 PR 上运行，无法作为全量 PR 的强制检查；数据库面改动必须由评审确认 `db-pr` 通过，heavy 通道在发布时再次执行 `db` profile，形成第二道保护。

## 6. 相关文档

[devops-platform.md](./devops-platform.md)、[ci-test-strategy.md](./ci-test-strategy.md)、[release-and-trust.md](./release-and-trust.md)、[deployment-design.md](./deployment-design.md)、[static-asset-versioning.md](./static-asset-versioning.md)、[production-runbook.md](./production-runbook.md)；workflow 实现见[CI 与发布实现](../implementation/ci-workflows.md)，外部能力依据见[GitHub Actions 发布能力](../../research/github-actions-release-primitives.md)。
