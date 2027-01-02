# 公网环境运维架构

本文是本目录的入口，回答“公网环境如何构建、发布、运行、备份与恢复”；它位于架构文档的运维层，向上承接系统架构与运行环境约束，向下展开为控制面、发布链、测试、部署、安全、恢复与站点版本等专题。相邻文档：运行环境与质量属性见[需求分析](../requirements-analysis.md)，运行组件与部署摘要见[系统架构](../system-architecture.md)，备选与取舍见[备选方案与取舍](../alternatives-and-tradeoffs.md)。

本目录的运维范围是 **guiwei 应用栈及其交付面**：api/worker 镜像、可选 renderer 镜像、站点版本、迁移包、控制面归档、`ops` 脚本与 CDN 配置。公网入口的 TLS 终止、HTTP→HTTPS、路由、安全响应头、ACME 与其它宿主站点由**服务器 ops 的宿主 Caddy**承载；该入口配置不在本仓库，也不由 guiwei `ops` 管理或校验。开发环境同样没有入口反向代理容器；`.51` 的入口由服务器 ops 的宿主 systemd Caddy 承载，使用内部 CA，只服务 `ab.invalid` 与 IP 入口，也不属于生产交付面。

## 1. 环境与隔离

归位 GUIWEI 同时运行两套环境。两套环境使用独立主机、域名、目录、数据卷、网络、Compose 项目与 secrets，禁止混用。

| 维度 | 公网环境 | 开发环境 |
|---|---|---|
| 性质 | 生产级测试环境；数据可重建，但发布、备份、回滚与安全约束与生产一致 | 日常开发、联调与本地验证 |
| 主机 | 阿里云 VPS `203.0.113.10` | `192.0.2.51`；本地诊断机 `192.0.2.52`（`dev-host`） |
| 入口 | `https://abcde.example.invalid`，由服务器 ops 的宿主 Caddy 终止 TLS | `https://ab.invalid`（局域网），由服务器 ops 在 `.51` 的宿主 Caddy 终止 TLS |
| 证书 | 服务器 ops 的宿主 Caddy 签发与续期；入口证书、ACME 账户与私钥不在本仓库交付面 | 开发宿主 Caddy 内部 CA，根证书手工安装到设备 |
| 数据 | `/srv/example-prod/data/prod-pg`（卷 `example-prod-pgdata`）与媒体目录 | `example-dev-pgdata` 与开发媒体目录 |
| secrets | `/srv/example-prod/secrets`（root-only，`0600`） | `/srv/example/secrets` |
| 部署 | 只部署经校验的发布产物；GitHub Release 链未启用时使用 `ops ci` 本地包，链启用后以 GitHub Release 为标准来源、`ops ci` 为 GitHub 不可用时的兜底；公网部署入口为 `ops deploy --release <release-id>` | 开发者本地构建运行；可选执行本地构建 |
| 回滚 | 旧镜像 digest + `previous` 站点版本 + OSS 备份 | `site/current` 符号链接 + 镜像 digest |

公网环境是生产级测试环境，**数据可重建不等同于可随意破坏**：发布、恢复、回滚仍需回滚点、备份与确认；“重建”只用于模型数据迁移等明确允许丢弃数据的场景。禁止把开发根证书、数据库、媒体、账号、密钥与内部 CA 私钥复制到公网环境。

环境判定的机械依据：主机地址、域名、Compose 项目名、数据卷名与 secrets 根目录五者全部匹配目标环境；任一不匹配即停止操作，不靠“看起来像”判断。控制面按显式 `--env`、`OPS_ENV`、本机标识 `/etc/example/ops-env` 的顺序选择环境；三者冲突或缺失即拒绝执行，选择顺序、固定配置与 fail-closed 校验见[宿主控制面](./control-plane-design.md) §2.2.1。

## 2. 运行拓扑

```text
Internet
   │ 80/443
   ▼
服务器 ops 的宿主 Caddy（交付面外）
   ├─ abcde.example.invalid：TLS、HTTP→HTTPS、路由与安全响应头
   ├─ 静态站点 /srv/example-prod/site/current、文档 /srv/example-prod/docs
   ├─ /api/*、/healthz、/readyz → 127.0.0.1:3000
   └─ 其它宿主站点
        │
        ▼
   api 容器（宿主回环发布 127.0.0.1:3000；HTTP/SSE、业务事务）──┐
                                                               ├─► postgres 容器 + 命名卷
   worker 容器（任务消费、定时器）──────────────────────────────┘
        └──────────────► renderer 容器（可选 override；独立 render 网络）

宿主控制面
   /usr/local/bin/ops → 仓库脚本与 systemd 单元
   /srv/example-prod/{ops,site,data,secrets}

生产变更入口
   dev-host / 局域网 → .51 受控跳板终端 → SSH → 生产 VPS
   本机（dev-host）不直连生产；生产命令只在 .51 受控终端执行

OSS：每日备份 + 部署前备份；VPS 只保留备份过程目录

CDN（交付面）：阿里云 CDN，源站为主站 https://abcde.example.invalid
   ├─ /assets/**            站点内容 hash 资源
   └─ /api/v1/cdn/**        公开媒体/模型资产能力 URL
```

公网 80/443 由服务器 ops 的宿主 Caddy 监听；api 只发布宿主回环 `127.0.0.1:3000`，worker、renderer 与 PostgreSQL 不发布公网端口，宿主控制面只监听 Unix socket。应用栈的基础服务是 api、worker 与 postgres；需要模型渲染的部署叠加 renderer override，渲染容器只在内部 `render` 网络可达。容器基线、资源上限与扩展方式见[运维平台](./devops-platform.md)。

### 2.1 入口所有权与交付边界

- **服务器 ops 的宿主 Caddy**：负责 guiwei 站点与其它宿主站点的 TLS 终止、HTTP→HTTPS、路径路由、CSP/HSTS 等安全响应头、静态站点与文档站读取、`/api` 与 SSE 反代、ACME challenge 响应。入口配置与证书生命周期都在本仓库交付面之外，服务器 ops 的变更不需要 guiwei 发布。
- **guiwei 交付面**：发布产物与 `ops` 只管理应用栈、站点版本、迁移、控制面、备份与 CDN。仓库不包含生产反向代理配置、入口网络或入口证书；`ops` 没有 caddy 子命令，`deploy`/`rollback`/`doctor`/`status`/`bootstrap`/`healthcheck` 不安装、不校验、不重启宿主 Caddy，也不读取源站证书。
- **入口契约（固定路径）**：生产静态站点根为 `/srv/example-prod/site/current`、文档根为 `/srv/example-prod/docs`；开发静态站点根为 `/srv/example/site/current`、文档根为 `/srv/example/docs`。两套环境的 `/api/*`、`/healthz`、`/readyz` 都由宿主 Caddy 反代 `127.0.0.1:3000`。站点切换只改变 `current` 指针，入口无需同步配置。
- **CDN 仍是交付面**：CDN 源站为主站域名，分发站点 `/assets/**` 与公开媒体/模型资产能力 URL；域名、回源、缓存、CDN 证书与刷新只经 `ops cdn`；CDN 证书由 certbot 签发、`ops cdn` 上传与续期，其 ACME webroot 由服务器 ops 的宿主 Caddy 响应。入口证书与 CDN 证书是两条不同的证书链。公开能力 URL 的会话边界见[认证与安全](../backend/auth-and-security.md) §9.3.2，缓存规则见[站点版本管理](./static-asset-versioning.md) §5.2。
- **开发环境**：`.51` 没有入口反向代理容器，也没有仓库内的开发入口配置；开发入口由服务器 ops 的宿主 systemd Caddy 提供，使用内部 CA，保留 `ab.invalid` 与 IP 入口行为。开发交付栈与生产一致：api/worker/postgres（可按需叠加 renderer），api 发布 `127.0.0.1:3000`，静态与文档目录由宿主 Caddy 直接读取。

## 3. 运维入口

| 目标 | 唯一入口 |
|---|---|
| 测试与检查 | `ops test`（profile：`fast`/`ci`/`preview`/`db`/`render`/`e2e`/`docs`/`release`） |
| 构建发布产物 | GitHub Actions `release-light.yml`/`release-heavy.yml`（语义化 tag 触发；light/heavy 通道见[CI 与发布](./ci-release-design.md)；链启用后为标准来源） |
| 本地发布包 | `ops ci`（GitHub Release 链未启用时的生产来源，或 GitHub 不可用时的兜底；传输/部署由部署链消费） |
| 公网部署 | 在 `.51` 受控跳板终端执行 `ops deploy --release <release-id>`（本机不直连生产） |
| 备份、校验、演练、恢复、回滚、清理、CDN 证书等变更 | `ops` 运维子命令 |
| CDN 状态、源站、缓存、CDN 证书与刷新 | `ops cdn`（status/verify/cert-status/set-origin/set-cache/cert-issue/cert-deploy/cert-renew/refresh；覆盖站点 `/assets/**` 与公开媒体/模型资产能力 URL；dev 只读动作走本地模拟） |
| 管理台 | 只读状态/任务/存储与告警摘要页，以及固定低风险操作队列与失败重放；经本机控制代理访问宿主状态/队列；问题中心契约见[问题中心](../backend/problem-center.md) |
| 宿主入口、TLS、ACME 与其它宿主站点 | 服务器 ops 的宿主 Caddy（不在 guiwei `ops` 命令面） |

命令契约见[宿主控制面](./control-plane-design.md)，测试 profile 见[CI 测试体系](./ci-test-strategy.md)，发布链见[CI 与发布](./ci-release-design.md)。`ops` 的公开命令集合不包含 caddy 子命令；入口配置变更不属于 guiwei 发布、回滚或自检步骤。

### 3.1 交付顺序与启用边界

平台能力按固定顺序交付，前序能力是后续阶段的运行、验证与回滚基础：

1. 准备与文档基线：文档、工作树、工具链与测试主机环境收敛到可开工状态。
2. `ops test` 唯一测试入口：八个固定 profile 覆盖日常检查、预览构建与发布门禁。
3. 宿主 `ops` 全量能力与当前版本部署到测试主机 `.51`：先以当前版本完成部署、回滚、备份与全功能验证；CDN 能力在同一阶段恢复为受支持命令。
4. 公网部署：备份与 CDN 随公网部署启用，形成可回滚基线。
5. 安全整改与验收。
6. 模型生成器 v2；与安全整改可并行，二者完成后进入发布链。
7. GitHub 发布与生产更新。

模型生成器 v2 与 GitHub 发布链不构成前序阶段的前置依赖：公网部署只要求经校验的发布产物，GitHub 不可用时由 `ops ci` 提供同口径兜底产物；模型版本随应用发布进入运行面，不改变部署、备份与回滚契约。

## 4. 运维铁律

1. 操作前确认目标主机、域名、Compose 项目与 secrets 路径属于公网环境；禁止跨环境操作。
2. 公网 80/443 只由服务器 ops 的宿主 Caddy 监听；不新增任何公网监听；api 的宿主发布只允许回环 `127.0.0.1:3000`。
3. 发布、回滚、恢复、演练与清理只经 `ops` CLI；管理台不提供这些操作的 HTTP 入口。
4. 公网只运行经校验的发布产物：GitHub Release 链未启用时，生产来源是 `ops ci` 在开发机构建的同口径本地包；链启用后以 GitHub Release 为标准来源，GitHub 不可用时回到同一本地包兜底。VPS 不构建镜像、不安装前端依赖、不从源码发布。宿主控制面（`ops` 脚本、systemd 单元、compose 与 env 模板）同样只从 bundle 安装，禁止手工同步。
5. 生产变更从 `.51` 受控跳板终端发起，本机（`dev-host`）不直连生产；命令只在确认目标环境后执行。
6. 部署前必须存在已远端校验的 OSS 完整备份；备份新鲜度、校验口径与部署门禁见[备份与恢复](./backup-restore.md)与[部署设计](./deployment-design.md)。
7. 应用回滚只回退镜像与站点版本；数据库只做前向兼容迁移，恢复只能通过 `ops restore`。
8. 禁止 `docker compose down -v`，禁止删除数据库卷与媒体数据。
9. 站点版本、清单与 `current` 切换零手动；禁止复制旧 assets、手工改清单或手工切符号链接。
10. secrets 使用 root-only 结构化文件；禁止打印、禁止写入发布产物与日志。
11. 不发送远程告警；问题由管理员通过 `ops status`、状态快照与运维日志主动查看；问题中心设计契约见[问题中心](../backend/problem-center.md)。

## 5. 阅读顺序

| 顺序 | 文档 | 回答什么 |
|---|---|---|
| 1 | [devops-platform.md](./devops-platform.md) | 运维平台总体设计：平面、容器、入口、边界、扩展 |
| 2 | [control-plane-design.md](./control-plane-design.md) | 宿主控制面：命令契约、目录权限、状态与审计、队列、幂等 |
| 3 | [ci-release-design.md](./ci-release-design.md) | 构建来源（GitHub Release 或本地包）、缓存预热、超时与失败语义 |
| 4 | [ci-test-strategy.md](./ci-test-strategy.md) | `ops test` 唯一入口、8 个 profile、范围选择与门禁 |
| 4.1 | [preview-environment.md](./preview-environment.md) | 开发环境预览 CI：同源站点构建、站点级部署、测试账号/演示数据与清理 |
| 5 | [release-and-trust.md](./release-and-trust.md) | 发布单元、工件、信任模型、公开仓约束与回退语义 |
| 6 | [deployment-design.md](./deployment-design.md) | 单槽部署、备份与迁移门禁、健康检查、自动回滚、保留策略 |
| 7 | [static-asset-versioning.md](./static-asset-versioning.md) | 站点版本目录、清单、`current`/`previous`、缓存与清理 |
| 8 | [backup-restore.md](./backup-restore.md) | 备份对象、流程、校验、演练、恢复、RPO/RTO |
| 9 | [recovery-observability-design.md](./recovery-observability-design.md) | 恢复保证、状态采集、问题中心引用、无远程告警 |
| 10 | [runtime-security-design.md](./runtime-security-design.md) | 公网入口、容器与网络、Renderer、管理员、SSH、secrets、脱敏 |
| 11 | [production-runbook.md](./production-runbook.md) | 日常检查、发布、回滚、备份恢复的操作顺序与禁止事项 |
| 12 | [upgrade-guide.md](./upgrade-guide.md) | 自托管升级：备份与回滚边界、标签/打印历史迁移、宿主 CSP/CDN 前置与上线验收 |

### 5.1 按任务查找

| 任务 | 阅读顺序 |
|---|---|
| 执行一次发布或回滚 | [deployment-design.md](./deployment-design.md) → [production-runbook.md](./production-runbook.md) |
| 执行包含标签 60×40、打印历史重置、40×30 系统模板恢复与扫码回退的升级 | [upgrade-guide.md](./upgrade-guide.md) → [production-runbook.md](./production-runbook.md) |
| 调整构建、发布产物或 tag 规则 | [ci-release-design.md](./ci-release-design.md) → [release-and-trust.md](./release-and-trust.md) |
| 增加、调整或排查测试 | [ci-test-strategy.md](./ci-test-strategy.md) → [测试与质量](../backend/testing-and-quality.md) |
| 部署或排查开发环境预览站点 | [preview-environment.md](./preview-environment.md) → [宿主 ops 实现](../implementation/host-ops.md) |
| 备份、校验、演练或恢复 | [backup-restore.md](./backup-restore.md) → [recovery-observability-design.md](./recovery-observability-design.md) |
| 处理公网运行异常 | [production-runbook.md](./production-runbook.md) → [recovery-observability-design.md](./recovery-observability-design.md) |
| 调整站点版本、缓存或保留 | [static-asset-versioning.md](./static-asset-versioning.md) → [deployment-design.md](./deployment-design.md) |
| 调整入口、容器或 secrets 边界 | [runtime-security-design.md](./runtime-security-design.md) → [认证与安全](../backend/auth-and-security.md) |
| 新增运维命令、定时任务或队列操作 | [control-plane-design.md](./control-plane-design.md) → [devops-platform.md](./devops-platform.md) |

文档分工：本目录是知识型文档，只描述当前有效设计；执行记录、验证证据与迭代历史属于 `docs/progress/`，不写入本目录。

阅读约定：

- 每篇开头说明回答的问题、所在层级与相邻文档；正文先边界与不变式，再组成、流程、契约与扩展。
- 同一事实只在权威文档定义一次；其他文档用链接引用，不复制参数表。
- 文档中的命令、profile、容器、保留期与路径以权威文档为准；发现冲突时先修正权威文档与实现，再同步引用。

## 6. 术语与相邻文档

| 术语 | 含义 |
|---|---|
| 公网环境 | 本节表格中的公网主机与入口；生产级测试性质 |
| 服务器 ops | 承载宿主 Caddy、入口证书/ACME 与其它宿主站点的宿主级运维；其配置不在本仓库交付面 |
| 宿主入口 | 服务器 ops 的宿主 Caddy：TLS、HTTP→HTTPS、路由、安全响应头与 ACME；配置与证书不在本仓库交付面 |
| 发布产物 | GitHub Release 中的镜像 tar、站点 tar、迁移包、控制面归档、`SHA256SUMS` 与 `build-info.json` |
| 交付面 | 本仓库拥有并随发布产物更新的部分：应用栈、站点版本、迁移、控制面归档、`ops` 与 CDN 配置（站点 `/assets/**` 与公开媒体/模型资产能力 URL） |
| 控制面归档 | `control-plane-<release-id>.tar.gz`：宿主 `ops` 脚本、systemd 单元、compose、非密钥模板、SQL 与安装清单；不含入口配置；`ops deploy`/`ops rollback` 按清单幂等安装 |
| 构建兜底 | `ops ci`：GitHub 不可用时在开发/构建机构建同一套发布产物 bundle，再经受控传输与 `ops deploy` 部署 |
| 站点版本 | `site/releases/<tag>/` 下的不可变静态站点目录 |
| 备份点 | OSS 中一次完整备份的不可变目录（`backup-id`） |
| 单槽替换 | 新版本直接替换运行中的容器与站点，停机 1–5 分钟，不保留并行第二套运行实例 |

相邻文档：[系统架构](../system-architecture.md)、[需求分析](../requirements-analysis.md)、[备选方案与取舍](../alternatives-and-tradeoffs.md)、[管理台实现](../implementation/admin-console.md)、[问题中心](../backend/problem-center.md)、[可观测性与运维](../backend/observability-and-ops.md)、[自动化测试安全边界](../test-automation-safety.md)、[GitHub Actions 发布能力](../../research/github-actions-release-primitives.md)。

## 附录：命令与状态速查

| 命令 | 职责 | 关键失败边界 |
|---|---|---|
| `ops test` | 唯一测试/检查入口；本地与 GitHub Actions 共用 `fast`/`ci`/`preview`/`db`/`render`/`e2e`/`docs`/`release` 8 个 profile | 不产生发布签名或公网部署 |
| `ops bootstrap` | 安装/校验宿主目录、权限、`ops` 链接与 systemd 单元 | 权限或目标环境不符即停止，不覆盖已验证入口；不安装宿主 Caddy 或入口证书 |
| `ops doctor` | 自检本栈路径、权限、容器、API 回环、磁盘、备份新鲜度、OSS 与单元状态 | 只报告，不自动修复；不检查宿主 Caddy、80/443 归属或源站证书 |
| `ops status` | 生成状态快照（站点版本、CDN 证书、磁盘、备份、部署、告警） | `certificate` 只表示 CDN 证书；快照生成失败不覆盖上一份，读取方按 `generatedAt` 显示过期/不可用 |
| `ops backup` | OSS 全量备份（数据库+媒体）并做远端校验 | 部分上传不算恢复点；失败清理过程目录 |
| `ops backup lifecycle` | 查询/幂等应用 OSS 备份前缀的生命周期规则（30 天保留） | 不删除现有备份；冲突或漂移时 `--status` 退出 4，`--apply` 拒绝覆盖他人规则 |
| `ops verify` | 校验最近/指定备份的对象、清单与摘要 | 任一项不符即失败，不更新成功时间 |
| `ops drill` | 从 OSS 解冻、下载、隔离恢复并记录 RTO/RPO | 失败不更新最近成功演练 |
| `ops restore` | 显式选择备份执行恢复（可选隔离/生产覆盖）；生产按备份对应 release 启动并协调维护态 | 生产覆盖需额外确认与安全点备份；失败保持 paused 并记录 lastError |
| `ops gc` | 清理过期站点、运维过程文件与受保护对象之外的残留；`--bundles --images` 清理保留窗口外的 release bundle 与镜像 tag | 不删除 current、容器引用镜像、数据库、媒体与唯一备份；保护集合 fail-closed |
| `ops deploy` | 校验产物、备份、安装/校验控制面、迁移、单槽替换、API 回环健康检查、公网入口/摘要/manifest/sw.js 终检与自动回滚 | 任一阶段失败恢复旧控制面并保持旧版本；终检公网失败即回滚，`healthcheck.sh` 附加检查不阻断 |
| `ops rollback` | 回切目标 release 的镜像与站点；默认保持当前控制面 | 不向下迁移数据库；不兼容时拒绝回滚；`--with-control-plane` 受 revision 守卫，低于已安装版本时拒绝 |
| `ops ci` | GitHub 不可用时的本地 release bundle 构建兜底 | 产物仍需与 Release 相同口径校验；不推送 registry、不部署 |
| `ops cdn` | CDN 域名状态、回源与缓存配置（`/assets/` 与 `/api/v1/cdn/`）、CDN 证书签发/部署/续期、资源刷新与一致性校验 | 不改 DNS、不删除域名；只操作 CDN 配置，不打印凭据 |

所有命令共用同一契约：参数白名单、目标环境校验、结构化结果、明确退出码、审计记录与失败安全。命令之间的依赖与顺序见各专题文档；本表只用于快速定位入口。

内部原语（不公开）：站点版本安装/切换由 `ops deploy` 与 `ops rollback` 内部调用（必要时 `ops rollback --site-only`）；`ops agent` 仅由 systemd path 触发。CDN 由受支持的 `ops cdn` 管理，与上述命令共用参数白名单、退出码与审计契约；站点基址由构建写入清单，主机侧只经 `ops` 配置，不手工改写资源。
