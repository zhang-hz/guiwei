# 运维平台总体设计

本文回答“公网环境的运维平台由哪些平面组成、哪些东西可以变、哪些边界不可越过”；它位于运维文档的第二层，向上承接[公网环境运维架构](./README.md)中的环境与拓扑，向下把运行面、交付面、数据面与控制面的具体契约交给各专题文档。相邻文档：宿主控制面见[control-plane-design.md](./control-plane-design.md)，发布链见[ci-release-design.md](./ci-release-design.md)与[release-and-trust.md](./release-and-trust.md)，部署执行见[deployment-design.md](./deployment-design.md)，恢复与状态见[recovery-observability-design.md](./recovery-observability-design.md)。

## 1. 目标、约束与不变式

平台目标：在单台公网 VPS 上，用“一个人 + AI Agent”可维护的组件，把已审查源码变成可验证、可回滚、可恢复的公网服务。平台不追求多节点高可用，也不为尚未出现的规模预建分布式组件。

| 约束 | 当前取值 | 对设计的含义 |
|---|---|---|
| 主机 | 2 vCPU / 1.7 GiB 内存（+2 GiB swap）/ 40 GiB 磁盘 | 单机运行、无并行双版本运行实例、资源预检先于部署；单次部署净增约 2.2–2.6 GiB，必须靠保留清理维持余量 |
| 维护人力 | 1 名人类 + AI Agent；无 7×24 值班 | 命令幂等、失败安全、自解释状态优先于自动化编排 |
| 停机容忍 | 发布停机 1–5 分钟 | 单槽替换 + 自动回滚，不做零停机切换 |
| 仓库 | 单仓（应用与控制面脚本同仓），GitHub 公开仓库 | 控制面脚本随仓库版本演化，不设第二仓库 |
| 公网入口 | 服务器 ops 的宿主 Caddy（交付面外） | 入口配置、TLS 证书与宿主站点不进 guiwei 发布产物；应用栈只发布回环 API 端口 |
| 备份 | 全量备份：每日 + 部署前，季度隔离恢复演练 | 生产唯一恢复点来自 OSS；未启用 OSS 的环境使用隔离本地归档完成 backup/verify/drill/隔离 restore 预演并标注偏差；保留策略、RPO/RTO 与校验口径见[备份与恢复](./backup-restore.md) |
| 通知 | 无邮件、即时消息、Webhook 或外部告警 | 问题由管理员主动查看；问题契约见[恢复与可观测设计](./recovery-observability-design.md) |

服务目标与停机语义：平台不承诺多节点高可用；可用性由单机发布与回滚能力、备份恢复能力与安全边界共同支撑，不宣称超出单机能力的可用性数字。发布停机窗口受上述约束限制，发生在单槽替换与容器重建期间；预检负责避免因磁盘、内存或镜像拉取不足扩大窗口。维护窗口同样写入部署历史，不能用“维护”掩盖失败。RPO/RTO 的定义与验收口径见[备份与恢复](./backup-restore.md)。

成本与简化原则：优先使用 GitHub、PostgreSQL、Docker Compose、systemd 与 OSS 原生能力，不引入独立的注册中心、调度器、日志平台或第二台主机；新增组件必须由可测量的容量、恢复、安全或隔离需求触发，并能在一天内被单人 + Agent 理解与修复。

平台不变式：

1. **构建一次，按发布产物运行**：生产运行单元是经校验的不可变发布产物；GitHub Release 链启用后标准来源是 Release。链未启用时，生产使用 `ops ci` 在开发/构建机构建、经受控传输的同口径本地包并标注来源；链启用后切换到标准来源。公网主机不构建、不安装前端依赖、不从源码发布。
2. **测试与部署分开**：`ops test` 是唯一测试/检查入口；`ops deploy --release <release-id>` 是唯一公网部署入口；两者都不兼作对方。
3. **单一运维入口**：公网变更只通过宿主 `ops` 执行；管理台只读，外加固定低风险操作队列。
4. **单槽替换**：运行面同一时刻只有一套应用与站点；新版本替换失败即回滚到上一套，不保留并行第二套实例。
5. **应用回退与数据恢复分离**：镜像与站点可以回切上一 release；数据库只做前向兼容迁移，恢复必须显式选择 OSS 备份并停机执行。
6. **失败安全**：任何命令在无法证明目标状态时不发布、不清理受保护对象、不执行恢复，并留下可诊断证据。
7. **入口所有权外置**：公网入口由服务器 ops 的宿主 Caddy 承载，guiwei 交付面只承诺静态目录与 `127.0.0.1:3000` API 契约；入口配置、入口证书与宿主站点不进入发布产物、控制面归档或 `ops` 命令面。

明确不提供（以下均非当前设计，不在实现或文档中作为路径描述）：多节点高可用与负载均衡、独立控制面仓库与控制面发布流程、两套运行实例并行切换、发布状态机与跨机租约锁、密钥签名与构建证明链、外部告警与集中日志平台、VPS 上的源码构建。

## 2. 平面划分与职责

```text
交付面（GitHub Actions 或本地构建机）
  ci.yml / db-pr.yml / release-light.yml / release-heavy.yml / warm.yml：测试、构建、发布产物；`ops ci`：本地同口径 bundle
        │  公开仓库 + GitHub Actions 托管 Runner；本地构建机经受控通道暂存
        ▼
控制面（公网 VPS 宿主）
  /usr/local/bin/ops、仓库脚本、systemd 单元、状态与审计、操作队列
        │
        ├─► 运行面：api、worker、postgres；可选 renderer override
        └─► 数据面：数据库卷、媒体目录、站点版本、OSS 备份

宿主入口（交付面外）
  服务器 ops 的宿主 Caddy：80/443、TLS、HTTP→HTTPS、路由、安全响应头、ACME、其它宿主站点
        │  静态站点 /srv/example-prod/site/current；文档 /srv/example-prod/docs；/api、/healthz、/readyz → 127.0.0.1:3000
```

| 平面 | 负责 | 不负责 |
|---|---|---|
| 交付面 | 在干净 Runner 上执行测试、构建全部应用镜像与站点工件、生成校验清单并发布 GitHub Release | 接触公网主机、生产数据库、生产 secrets；不保存部署凭据 |
| 控制面 | 校验发布产物、备份门禁、迁移、单槽替换、健康检查、回滚、备份/恢复/演练、状态与审计、低风险队列消费 | 构建应用镜像；执行任意应用脚本；自动向下迁移数据库；管理宿主 Caddy、入口证书或宿主站点 |
| 运行面 | 提供 API、异步任务、渲染与数据库；执行健康检查与优雅停机 | 监听公网端口；持有宿主控制权限；生成或校验入口配置 |
| 数据面 | 保存业务数据、媒体、站点版本与 OSS 备份；提供恢复点与回滚点 | 把备份、密钥或用户数据作为公开产物发布；备份入口证书或宿主配置 |
| 宿主入口（交付面外） | 服务器 ops 在生产 VPS 与 `.51` 各自的宿主 Caddy 终止 TLS、跳转 HTTPS、路由站点/文档/API、设置 CSP/HSTS 与安全响应头、响应 ACME challenge，并承载其它宿主站点 | 由 guiwei `ops` 部署、校验、重启或备份；不属于发布产物、控制面归档或 `ops` 命令面 |

凭据边界：GitHub Actions 不持有公网 SSH、数据库、OSS 或应用 secrets；公网主机不持有 GitHub 写权限；应用容器不获得 Docker socket、宿主 `/srv/example-prod` 控制目录、`secrets/` 总目录或其他容器私有凭据。

## 3. 容器与网络基线

应用栈基线为 api、worker 与 postgres；renderer 是可选 compose override，需要隔离浏览器渲染的部署才叠加。每个单元独立镜像与资源预算，renderer 不与 API/Worker 合并。

| 容器 | 职责 | 网络 | 资源与边界 |
|---|---|---|---|
| api | HTTP/SSE、鉴权、校验、业务事务与任务入队；共享数据库与媒体目录 | `data`；宿主回环发布 `127.0.0.1:3000` | 唯一发布宿主端口的应用容器，且只绑回环；`uid:gid=1000:1000`；只读根 + tmpfs `/tmp`；cap_drop ALL；CPU/内存/进程/文件描述符与日志上限 |
| worker | 单进程消费任务队列、执行模型/AI/索引/导出/提醒/清理与内置定时器；共享数据库与媒体目录；调用内部 renderer | `data`、`render` | 同 api 的加固与资源上限；媒体目录为唯一业务可写挂载 |
| renderer（可选 override） | 隔离浏览器渲染，只接收 worker 的内部渲染请求 | `render`（`internal: true`） | 内存上限 1 GiB；`uid:gid=1000:1000`、只读根、tmpfs、cap_drop ALL；无数据库/OSS/AI/宿主凭据；输入预算与输出校验 |
| postgres | 数据库；命名卷 `example-prod-pgdata` 落在 `/srv/example-prod/data/prod-pg` | `data` | 不发布宿主端口；只接受应用私网连接；capability 仅保留初始化所需最小集合 |

### 3.1 资源与端口基线

| 边界 | 规则 |
|---|---|
| 端口发布 | 公网 80/443 归服务器 ops 的宿主 Caddy；guiwei 应用栈唯一宿主端口是 api 的 `127.0.0.1:3000`；worker、renderer 与 postgres 不发布宿主端口 |
| 容器资源 | 每个容器设置 CPU、内存、进程与文件描述符上限；renderer 内存上限 1 GiB；api 与 worker 各自独立资源预算；api/worker/renderer 只读根、cap_drop ALL 且无 Docker socket |
| 资源预检 | 部署前检查磁盘水位与空间、inode、内存与镜像/站点解包空间；不足时中止并保留旧版本 |
| 磁盘水位 | df 口径 `used/(used+avail)`：75% 告警、85% 严重、88% 阻断部署；部署要求可用 ≥ max(2×bundle + 4 GiB, 12% 容量) |
| 发布产物保留 | release bundle 与 release 镜像保留 current + keep（默认 1）与 previous 24h 宽限；保留窗口外由 `ops gc --bundles --images` 清理（部署后自动 + 每日 04:15 timer） |
| 出站 | api/worker 允许出站并受协议、重定向、响应大小与超时约束；renderer 所在 `render` 网络为 `internal`，无默认网关，不能访问 DB、OSS、宿主或公网 |
| 入口 | 宿主 Caddy 读取固定静态目录并把 `/api`、`/healthz`、`/readyz` 反代 `127.0.0.1:3000`；应用栈不挂载、不生成入口配置 |
| 日志 | 容器日志驱动 `json-file` 限制单文件 50 MiB、保留 3 个；journald 未显式设上限，容量异常由 `ops doctor` 报告 |

### 3.2 容量与发布产物保留

容量成本结构：每次部署在磁盘上留下约 0.7 GiB 的 release bundle 与 1.5–1.9 GiB 的唯一镜像层，站点版本约 0.01–0.16 GiB。40 GiB 盘在“产物永久保留”下约 10 次部署即耗尽，因此保留清理是部署链的一等步骤，而不是可选优化。

保留口径：

| 对象 | 保留窗口 | 清理入口 |
|---|---|---|
| release bundle（`releases/<id>/`） | `current` + `keep` 个最近 release（默认 1）+ previous 宽限 24h + 宽限期内新产物 + 未成功部署产物 7 天 | `ops gc --bundles` |
| release 镜像 tag（`guiwei/{api,worker,renderer}:<id>`） | 同上；另外永远保护运行中/Created 容器引用的镜像与无法证明归属的 tag | `ops gc --images` |
| 站点版本目录 | `keep=5`/`days=14`（current/previous 指针永远保护，资源硬链接去重） | `ops gc`（site-gc） |
| 部署历史 JSON | 最近 200 条（部署时裁剪）；证据目录保留供排障 | 不自动删除证据目录 |
| 隔离本地归档（dev） | 最近 5 份，最近一份与最近演练/恢复引用永远保护 | `ops gc` |

水位与阻断以 df 口径为准：75% 告警、85% 严重、88% 阻断部署；`ops gc --bundles --images` 是唯一面向大体积发布产物的合规清理入口，不做 `docker system prune` 全局清理，不删除基础镜像（pgvector 等）、数据、媒体、secrets 与 OSS 备份。

扩展点：独立节点、托管数据库等由第 8 节触发条件决定；入口由服务器 ops 承载，增加入口能力不改变 guiwei 的发布单元、命令契约或回滚语义。

### 3.3 开发/构建机 Docker 存储

开发/构建机只构建、不承担生产运行，Docker 清理与应用发布清理分开：

| 对象 | 约定 |
|---|---|
| Build Cache | 保留预算 **10 GiB**；构建完成后或水位超过 75% 时执行 `docker builder prune -f --keep-storage 10GB`。只有确认无构建任务且水位超过 85% 时，才允许清空构建缓存。 |
| 悬空镜像 | 使用 `docker image prune -f`；只删 dangling，不使用 `docker image prune -a` 删除有 tag 的镜像。 |
| 本地 release 镜像 | 保留最近 **2 组** `guiwei/{api,worker,renderer}:local-*-library`；确认无本地容器引用后删除更早组。基础镜像、当前构建工具镜像不参与清理。 |
| 容器/网络 | 无运行中栈且确认无调试容器时，才可清理 stopped containers；不清理运行中容器。 |
| 数据卷 | **禁止** `docker volume prune`；本地卷可能承载开发数据库/媒体。 |
| 全局清理 | **禁止** `docker system prune`、`docker system prune -a`、`docker system prune --volumes`。 |
| `.51` / 生产 | 只使用 `ops gc --bundles --images`；生产不得直接执行 Docker prune。 |

水位继续按 75% 告警、85% 严重、88% 阻断部署执行；清理前后用 `df -h` 与 `docker system df` 记录。构建机清理不是发布回滚手段，release 回滚仍走 `ops deploy/rollback` 与备份链。

## 4. 入口面

平台对外只有四类入口，任何其他脚本、runner 或镜像 tag 都不构成受支持入口。

| 入口 | 作用 | 权威文档 |
|---|---|---|
| `ops test --profile <name>` | 唯一测试/检查入口，本地与 GitHub Actions 共用 8 个 profile（`preview` 仅 dev） | [ci-test-strategy.md](./ci-test-strategy.md) |
| GitHub Actions `release-light.yml`/`release-heavy.yml` | 语义化 tag 触发，按 light/heavy 通道测试、构建并发布发布产物 | [ci-release-design.md](./ci-release-design.md) |
| `ops ci` | 构建兜底：GitHub Release 链未启用时的生产来源，或在 GitHub 不可用时于开发/构建机构建本地 release bundle（镜像/站点/迁移包/控制面归档 + `SHA256SUMS`/`build-info`），由部署链消费；不推送 registry、不部署；不是测试入口 | [ci-release-design.md](./ci-release-design.md) |
| `ops deploy --release <release-id>` | 公网部署入口：校验、备份、迁移、单槽替换、健康检查、自动回滚 | [deployment-design.md](./deployment-design.md) |
| `ops` 其余运维子命令 | 公开 11 个核心运维子命令（初始化、自检、状态、备份、校验、演练、恢复、部署、回滚、清理、测试）；`ci` 为构建兜底；`agent` 为 systemd 内部入口；站点安装/切换由 deploy/rollback 内部调用；受支持的补充子命令为 `ops cdn`（状态、源站、缓存、CDN 证书检查/签发/续期与刷新；dev 只读动作走本地模拟）、`ops maintenance`（停写/恢复/状态，保留数据库与 renderer）、`ops release fetch`（从 GitHub Release/镜像下载、校验并暂存发布资产）与 `ops library`（`model-library` 别名；模型库发行物导出/暂存/导入 dry-run/apply 与 RuntimeProfile preflight/cutover，经宿主 CLI；无发行记录与回滚） | [control-plane-design.md](./control-plane-design.md) |

### 4.1 发布与运行职责矩阵

| 角色 | 负责 | 不负责 |
|---|---|---|
| 开发者 | 提交源码与测试、本地 `ops test`、创建 tag | 直接部署公网、持有公网凭据 |
| Lead | 创建并确认 tag、经 `.51` 受控跳板终端执行 `ops deploy`/`ops rollback`/`ops restore`、确认破坏性操作 | 手工修改运行面或数据库；从本机直连生产 |
| AI Agent | 运行测试、构建兜底、巡检状态、按本目录流程执行受控命令 | 未经确认执行恢复、回滚等破坏性操作 |
| GitHub Actions | 测试、构建发布产物、生成校验清单、上传 Release | 访问公网主机或生产 secrets |
| 管理台 | 只读状态/任务/存储与告警摘要；提交固定低风险队列操作与失败重放 | 发布、回滚、恢复、演练、shell |
| 宿主 `ops` | 委派受控子命令、写状态/审计/部署历史 | 任意命令执行、构建应用、管理宿主 Caddy 或入口证书 |
| 服务器 ops | 宿主 Caddy 的 TLS、路由、安全响应头、ACME 与其它宿主站点 | 不属于 guiwei 发布单元、控制面或 `ops` 命令面 |

管理台不新增第五类入口：它经本机控制代理读取状态投影，提供固定低风险操作队列（备份、校验、清理、CDN 证书续期）与失败重放；发布、回滚、恢复、演练只有 CLI。

生产变更的网络入口固定为 `.51` 受控跳板终端：开发机与局域网先登录 `.51`，再从 `.51` 使用已核对的 SSH 别名连接生产 VPS。本机（`dev-host`）不持有生产 SSH 通道，也不在生产主机之外执行生产变更命令。`.51` 同时是开发/测试主机，生产命令执行前必须确认目标主机、域名、Compose 项目与 secrets 路径属于公网环境，避免把 `.51` 的本地服务误当作生产。宿主 `ops` 的环境身份、选择顺序与 fail-closed 校验见[宿主控制面设计](./control-plane-design.md) §2.2.1。

## 5. 发布链总览

```text
开发机：git tag vX.Y.Z（master HEAD、工作树干净）
  → release-light.yml：ci+docs 门禁 → ops ci 构建 → GitHub Release；数据库面变化或 major tag 由 release-heavy.yml 执行全量 release profile（保留策略见发布与信任）
  → 生产 VPS（在 .51 受控跳板终端执行）：ops deploy --release vX.Y.Z
      下载或读取本地产物 → 校验 SHA256SUMS/build-info → 部署前备份（OSS；未启用 OSS 的环境用隔离本地归档）
      → 控制面安装/校验 → Expand/Contract 迁移 → 单槽替换（站点版本 + 容器）→ 健康检查 + 关键旅程冒烟
      → 成功写部署历史；失败恢复旧控制面并自动回滚到上一 release 的镜像与站点
```

发布链建立前的生产基线部署使用 `ops ci` 兜底产物：开发机构建同一套镜像、站点、迁移包与控制面归档，生成 `SHA256SUMS` 与 `build-info.json`，经受控 SSH 通道传到生产暂存目录，再由 `.51` 受控终端执行 `ops deploy`；校验、备份、迁移、健康检查与回滚流程不变。

细节分工：产物与信任模型见[release-and-trust.md](./release-and-trust.md)；构建与上传见[ci-release-design.md](./ci-release-design.md)；部署与回滚步骤见[deployment-design.md](./deployment-design.md)；站点版本目录见[static-asset-versioning.md](./static-asset-versioning.md)。GitHub 不可用时的构建兜底走同一条部署入口：`ops ci` 在开发机构建同一套产物、受控传输，再由 `ops deploy` 按相同摘要校验与门禁部署，部署历史标注产物来源。

## 6. 运行保障

- **状态**：`ops status` 生成状态快照，聚合站点版本、CDN 证书、磁盘水位（df 口径与总量口径并列）、发布产物构成（bundle 份数/字节、Docker 镜像可回收量）、最近清理结果、备份新鲜度、最近部署与告警摘要；管理台只读该快照，不直接访问 Docker socket、systemd 或 OSS 凭据。字段与来源见[recovery-observability-design.md](./recovery-observability-design.md)。
- **定时任务**：全部由固定 systemd timer/path 触发（每日 03:30 备份、04:15 发布产物清理、05:10 自检、状态刷新、备份校验、操作队列消费），应用发布不能注册新单元；清单与权限见[control-plane-design.md](./control-plane-design.md)。
- **备份**：每日一次与每次部署前一次，生产唯一权威存储在 OSS；本地只保留过程目录。30 天保留由 bucket lifecycle（`ops backup lifecycle --status|--apply`）与应用侧清理同口径保证，不手工删除现有备份。未启用 OSS 的环境以隔离本地归档承担部署前数据点、校验、一次性实例演练与隔离恢复预演，并标注口径偏差。对象、校验、演练与恢复见[backup-restore.md](./backup-restore.md)。
- **问题中心**：安全、备份、发布、迁移、健康、CDN 证书、容量、运行时与宿主控制面异常收敛为可查的结构化问题；不发送远程告警，设计契约见[recovery-observability-design.md](./recovery-observability-design.md)与[问题中心](../backend/problem-center.md)。当前运行面以状态快照与日志承载只读问题能力，独立问题页/API 属于扩展项。
- **日志**：结构化 JSON，UTC 时间、级别、request ID、模块、状态、耗时、错误码、job ID 与 release tag；不含凭据、请求正文、完整用户数据与媒体内容。脱敏边界见[runtime-security-design.md](./runtime-security-design.md)。

发布与恢复证据：每次部署可从 tag 追溯到 commit、资产摘要、备份点、迁移版本、健康结果、回滚动作与操作者；每次恢复可追溯到 backup-id、摘要校验、迁移版本、恢复目标、对账结果与耗时。证据只写摘要与状态，不含 secrets 与用户内容。

## 7. 平台级失败原则

| 失败 | 自动行为 | 人工入口 | 禁止行为 |
|---|---|---|---|
| 构建或测试失败 | 不生成可部署 Release | 修复后重新打 tag 或走构建兜底 | 用本地未校验产物冒充发布产物 |
| 发布产物校验失败 | 部署在解包前终止，旧版本继续运行 | 检查 Release 资产与摘要 | 跳过校验或改 `SHA256SUMS` |
| 备份失败或 RPO 超限 | 阻断部署，生成问题 | 修复 OSS 凭据或备份链路 | 用本地目录当权威备份 |
| 迁移失败 | 不启动新版本；数据库保持已执行到的迁移版本 | 修复迁移或按恢复流程处理 | 自动向下迁移、强制跳版本 |
| 健康检查或冒烟失败 | 恢复旧控制面并自动回滚镜像与站点到上一 release | 查看问题与部署历史 | 让未通过门禁的版本继续接流量 |
| 数据损坏 | 不自动选择恢复点 | 显式指定备份执行 `ops restore` | 部署流程自动覆盖数据库 |
| 磁盘或内存不足 | 部署预检阶段终止（水位 ≥88% 或空间余量不足），保留旧版本 | `ops gc --bundles --images` 清理保留窗口外产物或扩容；`ops doctor`/`ops status` 查看构成 | 删除数据库卷、媒体数据、唯一备份；`docker system prune` 全局清理 |
| 状态快照不可用 | 命令与页面显示不可用/过期 | `ops status --json`、journal | 把空状态当作健康 |
| 站点版本目录损坏或指针悬空 | 部署预检阻止继续；`doctor` 报告 | 回滚到上一有效站点版本 | 手工切换符号链接 |
| CDN 证书续期失败 | `ops cdn` 生成问题并保留证书配置现场 | 用 `ops cdn cert-status` 检查 CDN 证书与续期状态，确认 ACME webroot 由服务器 ops 的宿主 Caddy 正常响应 | 绕过 `ops cdn` 手工替换证书、改 DNS 或跳过 HTTPS |
| 入口 TLS / 宿主 Caddy 异常 | 不在 guiwei 平台自动处置范围 | 服务器 ops 的入口检查与端到端验收 | guiwei `ops` 修改入口配置、证书或 80/443 归属 |
| GitHub 不可用 | 使用 `ops ci` 构建兜底并标注来源 | 恢复后回到标准发布路径 | 在公网主机构建或跳过测试 |
| 季度恢复演练超期 | 生成问题；阻断依赖“可恢复”声明的发布 | 执行 `ops drill` 补足证据 | 用旧演练记录代表当前恢复能力 |
| 构建兜底传输失败 | 不部署；保持旧版本运行 | 重新传输或改用标准发布路径 | 使用不完整产物 |
| 回滚点不足 | 部署预检中止 | 补齐保留版本后重新部署 | 在无回滚点状态下发布 |

容量扩展触发条件（任一满足即评估扩容，推荐系统盘扩到 80 GiB 或增加数据盘）：媒体与数据库合计超过 10 GiB；renderer 单版本唯一层超过 2 GiB；`keep=2` 后稳态水位超过 65%；按近 3 次部署增量预计 60 天内超过 75%。扩容属于基础设施变更，先做云盘快照，在线扩容后 `growpart`/`resize2fs`，再复核 `ops doctor`。

## 8. 边界与扩展触发

| 触发条件 | 重新评估的边界 | 保持不变的接口 |
|---|---|---|
| 需要多节点高可用 | 负载均衡、共享数据库、分布式发布 | 发布产物格式与 `ops deploy` 语义 |
| 多人值班或远程告警成为真实需求 | 外部告警、集中日志、值班流程 | 问题类型、指纹与保留期 |
| RPO 要求比当前更严格 | 更高频备份、托管数据库、日志归档 | `ops backup` / `ops verify` / `ops restore` 语义 |
| 渲染负载或风险上升 | 独立渲染节点、沙箱增强、异步渲染队列 | renderer 内部请求契约与健康样本 |
| 增加新的宿主站点或入口路径 | 服务器 ops 的宿主 Caddy 配置 | guiwei 交付面仍只承诺站点目录、文档目录与 `127.0.0.1:3000` API 契约 |
| 单仓权限不足以隔离控制面 | 控制面拆分与独立发布流程 | `ops` 命令契约与状态/审计格式 |
| 需要外部告警或集中日志 | 通知投递与日志聚合 | 问题类型、指纹与保留策略（见[问题中心](../backend/problem-center.md)） |
| 公开仓库或供应链威胁模型变化 | 签名、证明或私有分发 | 发布单元与校验清单语义 |

## 9. 相关文档

[README.md](./README.md)、[control-plane-design.md](./control-plane-design.md)、[ci-release-design.md](./ci-release-design.md)、[ci-test-strategy.md](./ci-test-strategy.md)、[release-and-trust.md](./release-and-trust.md)、[deployment-design.md](./deployment-design.md)、[static-asset-versioning.md](./static-asset-versioning.md)、[backup-restore.md](./backup-restore.md)、[recovery-observability-design.md](./recovery-observability-design.md)、[runtime-security-design.md](./runtime-security-design.md)、[production-runbook.md](./production-runbook.md)；运行环境与质量属性见[需求分析](../requirements-analysis.md)；外部能力依据见[GitHub Actions 发布能力](../../research/github-actions-release-primitives.md)。
