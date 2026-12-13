# 可观测性与运维（Observability & Ops）

> 定位：公网环境上的**可观测、可发布、可恢复**设计：日志/指标/追踪、SLO 与问题检测、构建与单槽发布、OSS 备份恢复、容量规划与 runbook。异常写入问题中心供管理员主动查看，不配置邮件、即时消息或其他远程告警。运维平台权威设计见[生产 DevOps 平台](../operations/devops-platform.md)；组件清单与进程模型见 [overview.md](./overview.md)，备份的数据范围见 [persistence.md](./persistence.md)，问题的设计契约见 [problem-center.md](./problem-center.md)。
>
> 需求追溯：[需求分析](../requirements-analysis.md) NFR-201（可用性 ≥99.5%/月）、NFR-202（故障恢复）、NFR-203（RPO ≤24h / RTO ≤4h）、NFR-204（数据损坏防护）、NFR-405（部署与回滚可重复）、NFR-406（三端共享 Core）、FR-1204（三端同一 Core 与构建产物）、C-02（单机自托管）、C-14（无需求不引入组件）、A-01（公网 VPS 2 vCPU/1.7 GiB/40 GiB）、A-10（异地备份）、OQ-08（备份目标）。
>
> 实现契约：进程/配置/迁移/停机以[后端实现](../implementation/backend.md) §7、§9–§11 为准；指标与配置键命名以该文 §11 与 §9 为准。

## 1. 目的与范围

- **覆盖**：日志与指标口径、可选追踪、SLO/问题检测/运维视图、镜像与站点发布、备份恢复与演练、容量与扩展触发条件、故障 runbook。
- **不覆盖**：业务不变量（见 [domain-model.md](./domain-model.md)）、任务队列内部设计（见 [jobs-and-events.md](./jobs-and-events.md)）、安全威胁模型（见 [auth-and-security.md](./auth-and-security.md)）、运维命令逐条契约（见 [operations/](../operations/README.md)）。
- **设计立场**：
  1. **运维预算与产品规模匹配**：单家庭、≤5 并发、单 VPS，默认组件越少越好；任何新增基础设施必须先有可量化的触发条件。
  2. **可恢复性优先于高可用**：单机无法承诺高可用，因此把资源投入到 OSS 备份、季度演练与快速重建，而不是多副本或并行环境。
  3. **问题必须可行动**：每类当前问题关联诊断或 runbook；不支持外部通知，不能把管理员主动查看描述成送达保证。
  4. **可观测数据最小化**：日志/指标不采集凭据与用户内容；AI/商品目录外呼只记录调用元数据。
  5. **三端共用同一 Core 与构建产物**：iPhone/iPad/PC 发布一次、同时生效，平台差异只在 `platform/` 壳层；PC 管理台只编排 Core 能力与 API，不重写业务规则。因此前端指标按 `platform` 维度拆分，真机验证覆盖三端，不能只验证 iPhone。
  6. **运维单一入口**：公网环境的备份/校验/演练/恢复/发布/回滚/清理/部署/CDN 证书/自检一律 `ops <命令>`；管理台只提供只读状态/任务/存储页与固定低风险队列操作。

## 2. 术语与口径

| 术语 | 定义 | 本项目口径 |
|------|------|------------|
| SLI | 服务水平指标（可测量的比例/数值） | 请求成功率、延迟 P95、任务成功率、备份成功率 |
| SLO | SLI 的目标值与时间窗 | 见 §4 |
| 错误预算 | `1 − SLO` 允许的失败量 | 99.5% 月可用 ≈ 3h36m 不可用 |
| RED | Rate、Errors、Duration | API/SSE/任务提交接口 |
| USE | Utilization、Saturation、Errors | CPU/内存/磁盘/连接池/队列 |
| 队列 | PostgreSQL 任务表（非 Redis） | 积压、最老任务年龄、失败率 |
| RPO | 恢复点目标：最多丢多少数据 | ≤24h（每日 OSS 备份） |
| RTO | 恢复时间目标：多久恢复服务 | ≤4h |
| 恢复演练 | 在隔离环境从 OSS 备份实际恢复并冒烟 | 每季度一次；发布前/每周可做远端校验 |
| 发布产物 | GitHub Release 中的镜像包、站点包、迁移包、`SHA256SUMS` 与 `build-info.json` | 信任来自摘要与 commit/tag 绑定，不用密钥签名 |
| 单槽部署 | `api`/`worker` 容器整体替换，启用的 renderer 随发布替换；不保留并行旧版本 | 停机 1–5 分钟；失败自动回滚到上一 release |
| runbook | 故障症状 → 诊断 → 处置 → 升级的固定步骤 | 见 §9 |
| 文档站 | VitePress 静态产物，独立目录 `/srv/example-prod/docs`，由服务器 ops 的宿主 Caddy 读取 | 不随产品站点 `current` 切换 |

## 3. 日志、指标与追踪

### 3.1 结构化日志

| 字段 | 示例 | 说明 |
|------|------|------|
| `ts` | ISO-8601 UTC 时间戳 | UTC ISO-8601，毫秒 |
| `level` | `info` / `warn` / `error` | 级别策略见下 |
| `requestId` | `req_01J...` | 由服务器 ops 的宿主 Caddy 透传或 Fastify 生成；贯穿日志/错误/审计/任务 |
| `traceId` / `spanId` | 可选 | 启用追踪时写入 |
| `familyId` / `userId` | `fam_...` / `usr_...` | 内部 id，不记录邮箱/姓名 |
| `module` / `action` | `inventory` / `stock.take` | 模块与动作 |
| `status` / `latencyMs` | `200` / `37` | 请求完成时记录 |
| `errorCode` | `VALIDATION_FAILED` | 稳定错误码，不记录堆栈给客户端 |
| `jobId` / `queue` | 异步任务关联 | 任务日志同样带提交时的 `requestId` |

- **级别策略**：`error` = 需人工关注（5xx、任务最终失败、不变量断言失败）；`warn` = 可自愈（重试、降级、熔断打开）；`info` = 状态变化与关键操作；`debug` 默认关闭、按需短期打开。
- **脱敏**：不记录 Cookie、会话 token、Passkey/密码、恢复码、邀请 token、AI Key、完整上传路径；用户内容（物品名、备注、AI 提示词）默认只记录长度/哈希；AI 请求日志记录 provider/模型/token 数/耗时，不记录提示词全文。
- **采样**：单家庭写入量低，成功请求 100% 记录 request 完成行；高频读（场景/搜索）可按 10% 采样，错误与慢请求（>P95 阈值）全量记录。
- **保留与轮转**：容器日志驱动 `json-file`，`max-size=50m`、`max-file=5`；应用只写 stdout；审计日志存数据库（保留 ≥90 天，见 §9），不与运行日志混放。需要长期检索时导出到压缩文件，默认不引入日志系统。

### 3.2 指标

| 类别 | 指标 | 类型 | 标签 | 用途 |
|------|------|------|------|------|
| API RED | `http_requests_total` | counter | `route, method, status_class` | 请求量/错误率 |
| API RED | `http_request_duration_seconds` | histogram | `route, method` | P50/P95/P99 |
| SSE | `sse_connections` / `sse_disconnects_total` | gauge/counter | — | 长连接与断线率 |
| 任务 | `jobs_total` / `jobs_failed_total` / `jobs_dead_total` | counter | `type, status` | 任务成功率与死信 |
| 队列 | `jobs_queued` / `jobs_oldest_queued_age_seconds` | gauge | `type` | 积压与等待（与 [jobs-and-events.md](./jobs-and-events.md) §10 同名，统一 queued 语义） |
| 任务耗时 | `job_duration_p95` / `job_duration_seconds` | gauge/histogram | `type, stage` | 阶段定位（含模型生成） |
| DB | `pg_connections` / `pg_locks_waiting` / `pg_db_size_bytes` / `pg_slow_queries_total` | gauge/counter | — | 连接与容量 |
| 磁盘 | `disk_used_ratio` / `disk_inodes_used_ratio` | gauge | `mount` | 磁盘与 inode |
| 主机 | `cpu_used_ratio` / `memory_used_ratio` / `load1` / `swap_used_ratio` | gauge | — | USE（1.7 GiB 内存需关注 swap） |
| 存储 | `media_bytes` / `media_files` | gauge | `kind` | 照片/模型/导出增长 |
| AI | `ai_calls_total` / `ai_cost_micros` / `ai_errors_total` / `ai_quota_used` | counter | `kind, provider, status, stage` | 成本与可用性；stage 区分草稿与模型建议 |
| AI 工具 | `ai_tool_calls_total` / `ai_tool_duration_seconds` | counter/histogram | `tool, result` | 工具轮次、超时与无调用 |
| 物品模型 | `item_model_bind_total` | counter | `mode, result` | 自动绑定成功率；失败不回滚物品 |
| 目录 | `catalog_lookups_total` / `catalog_hit_ratio` / `catalog_cache_hits` | counter/gauge | `source, result, attempt` | 外呼次数、命中率与超时 |
| 目录缓存/图片 | `catalog_cache_refresh_total` / `catalog_image_fetch_total` | counter | `result` | 图片 URL 过期刷新与商品图下载失败 |
| 第三方目录 | `catalog_third_party_deletes_total` | counter | `result` | 管理台硬删除与审计 |
| 模型 | `runs_total` / `runs_failed_total` / `run_stage_duration_seconds` | counter/histogram | `stage, reason` | 生成/渲染/评价阶段失败率与 Run 健康度 |
| 渲染器 | `render_jobs_total` / `render_failures_total` / `renderer_memory_bytes` | counter/gauge | `kind` | 独立 renderer 容器健康度 |
| 搜索 | `search_duration_seconds` / `search_zero_results_total` | histogram/counter | `mode` | 检索质量与延迟 |
| 前端上报 | `web_vitals`（LCP/INP/CLS）、`model_load_failed_total`、`scene_first_frame_ms` | 上报 | `platform(iphone/ipad/pc), page` | 三端体验与 3D 失败率 |
| 提醒 | `reminders_generated_total` / `reminder_job_failed_total` | counter | `kind` | 提醒管线健康 |

- **采集形态**：API/Worker 暴露内部 `/ops/metrics`（OpenMetrics 文本或 JSON）；不通过公网暴露，仅宿主回环或 SSH 端口转发访问；服务器 ops 的宿主 Caddy 不转发 `/ops/metrics`。
- **最小落地**：由 `/ops/metrics` + 定时快照文件 + 容量周报脚本构成；需要历史曲线/仪表盘时再引入 Prometheus + Grafana（见 §10 备选）。
- **前端指标**：前端上报走采样（≤10% 设备）且可关闭；只上报性能与错误类别，不上报物品内容。

### 3.3 追踪（可选）

- 使用 OpenTelemetry：自动埋点 HTTP、PG、外部 AI/目录调用；默认关闭，`OTEL_ENABLED=true` 时按 1–5% 采样，故障排查时可短期提高。
- 传播 W3C `traceparent`；日志写入 `traceId` 便于串联；任务记录提交时的 trace 上下文。
- 不引入独立追踪后端作为默认部署；排查时导出到本地文件或短期使用供应商，用完关闭。

## 4. SLO、错误预算与问题检测

### 4.1 SLO

| 编号 | SLI | 目标 | 窗口 | 测量方式 | 预算动作 |
|------|-----|------|------|----------|----------|
| SLO-1 | 可用性：非 5xx 响应比例（含首页/API） | ≥99.5% | 28 天滚动 | 外部探测 + 服务端请求日志 | 预算耗尽 → 冻结非必要发布，先修稳定性 |
| SLO-2 | 非 AI API 延迟 P95 | ≤200ms | 28 天 | histogram 聚合，按分钟桶 | 连续 3 天超阈值 → 性能排查 |
| SLO-3 | 柜体场景接口 P95 | ≤300ms（60 格/90 物品） | 28 天 | 同上 | 同上 |
| SLO-4 | 搜索 P95 | ≤300ms | 28 天 | 同上 | 同上 |
| SLO-5 | 库存操作 P95 | ≤150ms | 28 天 | 同上 | 同上 |
| SLO-6 | 异步任务成功率（可重试后） | ≥99% | 7 天 | `jobs_total` | 低于 97% 生成问题记录并排查 |
| SLO-7 | 备份成功率 | 100% | 每次 | 备份任务结果 | 任一次失败生成问题记录并阻断依赖新备份的操作 |
| SLO-8 | 恢复目标 | RPO ≤24h、RTO ≤4h | 每次演练 | 恢复演练计时 | 不达标 → 修备份/恢复流程 |

- **口径纪律**：延迟 SLI 只统计服务端处理时间，不含网络与客户端渲染；AI/外部供应商失败单独统计，不混入主 SLO；维护窗口（计划内发布，停机 1–5 分钟）从可用性分子中排除，但需记录。
- **错误预算策略**：预算充足时正常发布；50% 预算消耗 → 冻结高风险变更；耗尽 → 只允许修复类发布。

### 4.2 问题检测规则

以下规则生成问题中心记录，不发送邮件、即时消息、Webhook 或其他远程通知。恢复判定由对应监视器完成；恢复后问题移出当前列表，结构化历史保留期见[问题中心](./problem-center.md)。严重级别用于管理台排序，不代表通知已经送达。问题中心的类型、状态机与指纹契约见 [problem-center.md](./problem-center.md)。

| 问题 | 条件 | 级别 | 首要动作 |
|------|------|------|----------|
| 服务不可用 | 外部探测连续 2 次失败（间隔 1 分钟） | critical | `ops status` 与状态快照查看 §9.1 |
| 5xx 比例高 | 5 分钟 >2% 且请求数 >20 | critical | 查看最近发布/DB/磁盘与问题状态，按 §9.2 处置 |
| 就绪失败 | `/readyz` 连续 2 分钟失败 | critical | §9.1 |
| 磁盘将满 | `disk_used_ratio` >85% | warning | §9.4 |
| 磁盘危险 | >92% 或 inode >90% | critical | §9.4 清理允许对象或扩容 |
| 内存压力/OOM | `memory_used_ratio` >90% 或 swap 持续 >50% 或 OOM 事件 | warning | §9.3 |
| DB 连接耗尽 | `pg_connections` >80% 上限持续 5 分钟 | critical | §9.5 |
| 队列积压 | `jobs_oldest_queued_age_seconds` >300s 或 `jobs_queued` >50 | warning（持续 >30 分钟为 critical） | §9.6 |
| 任务失败率 | 15 分钟失败率 >10% | warning | §9.6 |
| 渲染器失败 | renderer 容器重启或渲染失败率 >10% 持续 10 分钟 | warning | §9.11 |
| AI 供应商故障 | 熔断打开或错误率 >50% 持续 5 分钟 | warning | §9.7 |
| 商品目录降级 | 熔断打开持续 >10 分钟 | info | 检查 provider/配置 |
| 扫码外呼异常 | 单次逻辑查询进入第 2 次尝试后仍失败的比例 >20% 持续 15 分钟 | warning | 检查 provider/网络；确认 429/4xx 未被重试 |
| 商品图下载失败 | `catalog_image_fetch_total{result!="ok"}` 比例 >10% 持续 15 分钟 | warning | 检查图片源地址、防护规则与大小/MIME 限制 |
| 模型自动绑定失败 | `item_model_bind_total{result="failed"}` 比例 >10% 持续 15 分钟 | info | 检查模型可见性、当前 revision 与绑定事务 |
| CDN 证书到期 | 剩余 <14 天 | warning（<3 天为 critical） | §9.8 |
| 备份失败 | 任意一次备份任务失败或远端校验失败 | critical | §9.9；阻断依赖新备份的发布 |
| 恢复演练过期 | 距上次成功演练 >100 天 | warning | 安排 `ops drill` |
| 时钟漂移 | 与 NTP 偏差 >5s | info | 按主机 runbook 校时 |

- 问题来源：`ops status`、systemd journal、`ops deploy` 部署步骤、迁移器、健康门禁和安全审计；统一写入问题中心。问题包含指标值、时间窗、可能影响、runbook 链接和 release ID；不得包含请求正文、凭据或完整用户数据；不发送远程通知。

### 4.3 仪表盘

| 观测面 | 内容 | 使用者 | 刷新 |
|--------|------|--------|------|
| 管理台运维中心 | 备份（最近备份/校验/演练 RTO/RPO/保留）、发布版本（current/previous、站点版本目录、最近部署 tag/sha）、CDN 证书（域名/到期/剩余天数）、系统（磁盘/定时器/最近部署）；只读 | 管理员 | 状态 30s 轮询、操作结果轮询 |
| `ops status`（CLI/JSON） | 运维中心同源状态；包含 `warnings`、备份/部署/容量摘要 | 管理员 / 运维 | 手动或 5 分钟 timer |
| 指标报表（可选） | 服务可用性、任务队列、AI 成本、容量周报 | 管理员 | 每周 |

- 观测面以管理台运维中心、状态快照、`ops doctor` 和 `ops status` 为主；问题中心只保留设计契约，当前运行面不新增独立问题页，问题状态不可用时通过 CLI 和 systemd journal 查看。管理台只读状态/任务/存储，发布/回滚/恢复/演练等防护性操作只在 CLI；备份/校验/清理/CDN 证书续期等固定低风险操作经受控队列执行并写审计。需要历史曲线、多人共享仪表盘或 SLO 报表时再评估 Prometheus + Grafana（见 §10）。

## 5. 构建、发布与站点版本

### 5.1 运行拓扑

```text
Internet ── 服务器 ops 的宿主 Caddy（443/80：TLS、安全头、PWA 静态、文档站、/api 反代、/api/v1/jobs/:id/events SSE）
              ├─ api        （容器：HTTP/SSE、业务规则、任务入队；宿主回环 127.0.0.1:3000；无状态；会话与任务在 PG）
              ├─ worker     （容器：单进程消费任务、内置定时器；无状态）
              ├─ renderer   （可选 override：Playwright WebKit；仅内网，内存上限 1G，不与 api/worker 合并）
              └─ postgres   （容器 + 命名卷；仅内网）
            主机目录 /srv/example-prod/{ops,site,data,secrets}
            OSS：每日 + 部署前全量备份；VPS 只保留备份过程目录
```

> 应用栈基线为 `api`、`worker` 与 `postgres`；`renderer` 由可选 override 启用。不设独立 scheduler 进程，定时任务由 Worker 内置定时器触发；不设 outbox/lease，`running` 由 Worker 启动时重置。宿主 Caddy、入口证书与其它宿主站点由服务器 ops 管理，不进入本栈状态与备份。

| 单元 | 说明 | 备份 | 备注 |
|------|------|------|------|
| `api` | HTTP/SSE、业务规则、任务入队；CPU/内存受限 | 无状态 | 单槽替换：旧容器停止后新容器启动 |
| `worker` | 单进程消费任务、执行模型/AI/索引/导出/提醒/清理；CPU/内存受限 | 无状态 | 单槽替换：旧容器停止后新容器启动 |
| `renderer`（可选 override） | 五视图渲染与模型派生资产；Playwright WebKit 隔离 | 无状态 | 内存上限 1G；崩溃只影响渲染任务 |
| `postgres` | 唯一有状态服务 | 每日 + 部署前 OSS 全量备份 | 命名卷；**最低 PG ≥15（NULLS NOT DISTINCT 唯一索引），部署镜像固定 17** |
| 文档站 | VitePress 构建产物，独立目录 `/srv/example-prod/docs` | 由服务器 ops 的宿主 Caddy 读取 | 不随产品站点版本切换，与产品 API 无耦合 |
| `ops` | 宿主脚本入口 `/usr/local/bin/ops`（唯一运维入口） | 随 release 部署 | 11 个核心公开子命令；`ci` 为构建兜底、`agent` 为 systemd 内部入口；CDN、维护态与发布下载由受支持的 `ops cdn` / `ops maintenance` / `ops release fetch` 提供；不管理宿主 Caddy，详见[运维平台](../operations/devops-platform.md) |

- Compose 单机运行；环境变量与密钥由 `/srv/example-prod/secrets` 下 root-only 结构化文件提供，不写入镜像与 git。
- 资源限制：`app` / `renderer` 均设置内存上限与 CPU 份额；`postgres` 设置 `shared_buffers`（约内存 25%）与连接上限（100）。1.7 GiB 内存 + 2 GiB swap 属于硬约束，容量告警优先处理内存与 swap。

### 5.2 配置与密钥

| 类别 | 示例 | 管理方式 |
|------|------|----------|
| 密钥 | `SESSION_SECRET`、`AI_API_KEY`、`CATALOG_API_KEY`、`RENDERER_TOKEN` | `/srv/example-prod/secrets` 下 root-only 结构化文件；不打印、不入库、不进日志 |
| 环境 | `NODE_ENV`、`PUBLIC_ORIGIN`、`DATABASE_URL`、`MEDIA_ROOT`、`TZ` | 环境变量；启动时 Zod 校验，缺失即失败 |
| 调参 | `PG_POOL_SIZE`、`SSE_MAX_CONN`、`UPLOAD_MAX_BYTES`、`LOG_LEVEL` | 环境变量；变更需重启 |
| 功能开关 | `AI_ENABLED`、`CATALOG_ENABLED`、`MODEL_GENERATION_ENABLED` | 部署级开关 + 家庭级设置（家庭受部署级限制） |
| 备份凭据 | OSS AccessKey（`/srv/example-prod/secrets/ossutilconfig`，600） | 只存 root 600 文件；不入仓库/文档/日志；轮换后用 `ops doctor` 验证可达 |

- 密钥轮换：AI/目录 Key 支持多版本并存（新 Key 生效、旧 Key 保留 7 天）；会话为不透明随机令牌且不依赖签名密钥，轮换 AI/目录 Key 不影响已有会话；吊销会话经会话管理端点或恢复流程完成。

### 5.3 构建与发布链

```text
tag vX.Y.Z（master HEAD 且工作树干净）
  → release-light.yml/release-heavy.yml 在 GitHub 托管 Runner 构建：
      app 镜像 tar（API 与 Worker）、renderer 镜像 tar、站点 tar、迁移包、
      SHA256SUMS、build-info.json（commit/tag/构建时间/Node/pnpm 版本）
  → 上传 GitHub Release；保留最近 5 个
VPS: ops deploy --release vX.Y.Z
  → 下载 Release 资产（公开仓库，无需 token）
  → 校验 SHA256SUMS 与 build-info（commit/tag 一致）
  → ops backup --label pre-deploy（OSS）
  → 迁移（expand/contract，前向兼容；咨询锁串行）
  → docker load + compose up -d（单槽替换，停机 1–5 分钟）
  → 健康检查 + 关键旅程冒烟
  → 失败自动回滚到上一 release 的镜像与站点
  → 写部署历史；VPS 保留最近 2 个 release
```

- **信任模型**：公开 GitHub Release + `SHA256SUMS` + `build-info.json` + commit/tag 绑定；不引入密钥签名链或第三方证明，也不设独立发布控制面。
- **单槽替换**：同一服务槽整体替换；`rollback` 回退应用镜像与站点到上一 release，数据库不回退（schema 不随应用回滚，恢复单独走 `ops restore`）。
- **本地发布包**：GitHub Release 链未启用时，在开发/构建机执行 `ops ci` 构建同口径本地包；链启用后仅在 GitHub 不可用时作为兜底。产物与校验语义同发布链，传输与部署由部署链消费，`ops ci` 不是测试入口。
- **静态站点**：不可变版本目录 + `current`/`previous` 指针 + 清单；`ops deploy` 完成版本目录、清单、保留清理与原子切换；`ops rollback --release <release-id> --site-only` 切回上一站点版本；禁止手工复制资源、手改清单或手切符号链接。详见[静态资源版本管理](../operations/static-asset-versioning.md)。

| 场景 | 策略 | 说明 |
|------|------|------|
| 常规发布 | tag/本地 release-id → Release 或 `ops ci` → `ops deploy --release <release-id>` | 部署前自动 OSS 备份；迁移与健康门禁失败自动回滚 |
| 本地发布包 | 开发机 `ops ci` | Release 链未启用时的生产来源，或链启用后 GitHub 不可用时的兜底 |
| 站点回退 | `ops rollback --release <release-id> --site-only` | 只切站点版本目录；不动数据库 |
| 应用回滚 | `ops rollback` | 回退镜像与站点到上一 release；数据库恢复独立走 `ops restore` |
| 回滚判据 | 5xx >2%、P95 翻倍、关键流程失败 | 健康门禁自动触发或人工执行 |
| 发布窗口 | 管理员经受控终端执行并保留审计 | 停机预算 1–5 分钟；无 7×24 值班 |
| 客户端兼容 | 旧 PWA 客户端至少兼容当前 API 一个发布周期；破坏性契约变更提前两版公告 | PWA 更新需用户刷新 |

- 健康检查：`/healthz`（存活）与 `/readyz`（PG、迁移版本、媒体目录可写、任务表可读）；健康门禁通过才完成流量恢复。
- 三端发布：iPhone/iPad/PC 共用同一 Core 与前端构建产物，静态发布一次覆盖三端；发布验收必须包含 iPad 与桌面浏览器的关键旅程（见 [testing-and-quality.md](./testing-and-quality.md)），不存在「只发 iPhone」的独立路径。
- 优雅停机：`api` 收到 SIGTERM 停止接新连接 → 等待在途请求 ≤30s → 关闭 SSE（发结束事件）→ 关连接池；`worker` 停止领取 → 在途任务 ≤60s 完成后退出，超时任务释放回队列。

## 6. 备份与恢复

### 6.1 备份策略

| 对象 | 方式 | 频率 | 保留 |
|------|------|------|------|
| PostgreSQL | `ops backup`：一致性 dump → OSS，远端摘要验证成功后记为有效恢复点 | 每日 1 次 + 部署前 1 次 | 30 天 |
| 媒体目录 `data/files/` | 随同一次备份打包 `media.tgz` → OSS | 与数据库同一次备份 | 30 天 |
| 配置/密钥 | 不入备份；配置随仓库与部署，secrets 由人工保管（600） | 变更即更新 | 受控位置 |
| 审计 | 在数据库中，随数据库备份 | 每日 | ≥90 天在线 + OSS |
| 导出产物 | 不备份（可重生成） | — | 7 天在线 |

- **RPO 依据**：每日全量备份意味着最坏丢失近 24 小时数据，与 NFR-203 一致；家庭数据变更频率低，可接受。**不启用 WAL 归档/PITR**，不保留 basebackup；若未来要求更低 RPO，再评估更高频全量与 OSS 跨区域复制。
- **执行者**：备份由宿主 systemd timer 触发 `ops backup`，不进入应用任务队列；`ops verify` 做远端逐对象大小和摘要对账；`ops drill` 从 OSS 解冻下载后校验并做隔离恢复演练。结果写 `ops/backup.json`，由 `ops status` 聚合为 `status.backup` 并在管理台运维中心只读展示，失败不静默。
- **存储与凭据**：唯一权威存储在 OSS；VPS 无本地全量备份副本，只保留备份过程目录；备份使用私有访问、传输加密、最小权限和 root-only 凭据。
- **监控与演练**：备份失败、超过 24 小时未备份、远端校验失败、演练失败都生成问题记录；季度演练记录 RPO/RTO。

### 6.2 恢复流程

| 场景 | 步骤 | 目标时间 |
|------|------|----------|
| 单表/数据误删 | `ops restore --from-oss --target isolated --yes` 恢复隔离库并核对 → 定向导入/覆盖生产需 Lead 确认并先备份 | ≤2h |
| 数据库损坏 | 停写入 → `ops restore --from-oss --target production --allow-production --yes`（先自动 OSS 安全点，恢复 DB + 媒体，重启并健康检查） | ≤4h |
| 媒体丢失 | 同生产恢复：媒体先保留为 `data/files.pre-restore-<UTC>` 回滚点，再解包 `media.tgz` 并核对文件数 | ≤4h |
| 主机完全丢失 | 新机装 Docker/`ops` → 部署 app + secrets → `ops bootstrap` → `ops restore --from-oss --target production --allow-production --yes` | ≤4h（依赖 OSS 备份可用） |
| 恢复演练 | `ops drill --latest --yes`：解冻 → 下载 → SHA256 校验 → 隔离库恢复与计数对账，记录 RTO | 每季度一次 |

- 冒烟清单固定：登录、打开柜体场景、搜索命中、库存取用/补货、上传一张照片、健康检查；任何一项失败视为恢复未完成。
- 恢复后必须校验：物品总数、库存不变量、结构修订链、媒体引用完整性；生产覆盖恢复必须经 Lead/用户确认并保留回滚点。
- 演练结果写入 `ops/backup.json` 的 `lastDrill`（RTO/thaw/counts），由 `ops status` 聚合为 `status.backup.lastDrill` 并在管理台运维中心只读展示。

## 7. 容量规划

### 7.1 基线估算（单家庭、首年）

| 资源 | 估算 | 依据 |
|------|------|------|
| 主机 | 2 vCPU / 1.7 GiB + 2 GiB swap / 40 GiB | 已定公网 VPS 规格；内存是最紧约束 |
| DB 大小 | 2–5 GB/年 | 1 万物品、5 万物料流水、审计/任务；三年 10–15GB |
| 媒体 | 30–60 GB | 2 万张照片（原图 1–3MB）+ 缩略图 + 模型五视图与派生资产（无 GLB/LOD 模型文件） |
| 日志 | 1–2 GB（含轮转上限） | 容器日志上限 50MB×5×进程数 |
| 备份 | 数据库全量 0.5–2GB + 媒体全量 | 压缩后；OSS 保留 30 天 |
| AI 成本 | ¥50–300/月 | 识别/找物按次 + 模型生成按任务 |
| 磁盘余量 | ≥30% 空余；内存预留 swap | 备份、迁移、日志峰值；swap 不可替代有效内存 |

### 7.2 增长与扩展触发

| 触发条件（持续 2 周以上或明确趋势） | 动作 | 不改变的契约 |
|--------------------------------------|------|--------------|
| 磁盘 >70% 且月度增长 >5% | 扩容数据卷/迁移媒体到对象存储（`MediaStore` S3 适配器） | 文件 ID、公开/私有分发边界、内容寻址键 |
| 内存持续 >80% 或 swap 持续 >50% | 先降并发/优化查询与渲染，再评估升级主机 | 进程模型、容器职责 |
| DB >50GB 或备份窗口使 RTO 逼近 4h | 归档历史流水/审计到冷存储；评估托管 PG 或垂直扩容 | 表结构、查询契约 |
| API CPU 长期 >70% 且 P95 超标 | 先优化查询/缓存；再把 worker 拆到独立主机 | 无状态 API、会话在 PG |
| 渲染排队或 renderer 内存打满 | 提高 renderer 内存上限或独立渲染主机 | 五视图契约、渲染质量口径 |
| 任务积压持续（入队 >10 任务/秒持续 5 分钟，或队列深度 >10000 且下降缓慢） | 引入 Redis 队列（Postgres 任务表保留为审计/慢任务） | 任务输入 schema、SSE 事件 |
| 可用性要求 >99.5% 或需要零停机发布 | 多机 + 托管 PG + 共享媒体存储；此时才评估 K8s | 模块边界、family_id、API 契约 |
| AI 月成本持续增长 | 降配额或缓存比例、换供应商；必要时暂停模型生成 | AI 能力契约与降级路径 |
| 多家庭/SaaS | 启用 RLS、按家庭限流、托管基础设施 | 数据模型与授权矩阵 |

- **什么时候才需要 Redis**：任务吞吐与调度精度成为瓶颈（入队持续 >10 任务/秒、队列深度长期 >10000、需要毫秒级调度或多实例消费/优先级；阈值需压测校准），且 Postgres 任务表已优化（索引、批量领取、`SKIP LOCKED`）仍不足。仅因「缓存/限流/会话」不需要 Redis——进程内缓存、PG 与限流表足够。
- **什么时候才需要 K8s**：多节点、多团队、需要自愈/自动扩缩容/滚动发布编排；单家庭单机自托管不满足任何条件。多机时先 Docker Compose + 反向代理/托管 PG 即可。
- **什么时候才需要独立监控栈**：需要历史曲线、多人共享仪表盘、容量趋势与 SLO 报表时评估 Prometheus + Grafana；单管理员排障阶段用日志、内置 `/ops/metrics`、外部探测与问题状态即可，外部探测不配置通知接收端。

## 8. 数据保留与清理

| 数据 | 在线保留 | 清理方式 | 备注 |
|------|----------|----------|------|
| 运行日志 | 14 天（轮转上限） | 容器日志轮转 | 不含审计 |
| 审计日志 | ≥90 天 | 分区/归档后删除 | 管理员可查 |
| 库存流水 | ≥12 个月在线 | 归档到冷表/导出 | 统计与对账依赖 |
| 任务记录 | 90 天 | 失败可重放窗口内保留 | 死信人工处理后可清 |
| 会话 | 30 天滑动 | 过期清理任务 | 可吊销 |
| 上传暂存文件 | 24h | 清理任务 | 未完成上传 |
| 导出产物 | 7 天 | 过期删除 | 链接短期有效 |
| 回收站数据 | 30 天 | 物理删除任务（事务 + 引用检查） | 用户可恢复期内重建 |
| OSS 备份 | 30 天 | 由 `ops backup` 保留策略清理 | 唯一全量备份存储 |

- 清理任务全部幂等、可重放，并在删除前写审计；物理删除必须有引用检查（媒体被物品/模型引用时跳过）。
- 家庭注销：30 天冷静期 → `ops.cleanup` 的 `family-deletion` 目标删除业务行 + 媒体前缀 + 派生索引 → 备份按保留策略自然过期；操作可审计。该目标受双重开关控制（`FAMILY_DELETION_ENABLED` 与 `FAMILY_DELETION_BACKUP_CONFIRMED`，默认均关闭），开启前置是完成一次 `ops backup` + `ops verify` 的已验证 OSS 备份；未开启时目标在任务结果/进度中显式报告 skipped，不静默失守。

## 9. Runbook

> 通用第一步：确认影响面（单用户/全家庭）、查看最近发布与变更、保留现场（日志/快照），再处置。所有公网环境操作经 `ops` 单一入口；不得手工复制站点、手切符号链接或直接调用内部脚本。

| Runbook | 症状 | 诊断 | 处置与验证 | 升级 |
|---------|------|------|------------|------|
| 9.1 服务不可用 | 外部探测失败、首页或 `/readyz` 不可用 | `ops status --json`、问题详情与 systemd journal | 由 `ops doctor` 执行固定服务检查；发布引起 → `ops rollback`；PG 不可用 → 见 9.10 与 §6.2 | 不直接手工切入口；继续由 CLI 处置 |
| 9.2 5xx 升高 | 5xx 比例 >2% | `ops status --json`、问题详情、最近发布证据和脱敏日志（request ID 串联） | 发布引起 → `ops rollback`；依赖/数据引起 → 按固定 `ops` 子命令处置；验证错误率 <0.5% | 观察窗口内未回落 → 管理员执行回滚并冻结发布 |
| 9.3 内存不足/OOM | 请求失败、进程重启、swap 高 | 容器运行环境、`ops doctor` 与问题详情中的内存水位、重启次数 | 调整并发/资源上限并重新部署；swap 不是长期方案；渲染任务排队时限制并发 | 反复 OOM → 降并发或升级主机后再发布 |
| 9.4 磁盘满 | 上传/写失败、容量问题出现 | `ops status --json`、问题详情 | 经 `ops gc` 清理过期站点版本和运维过程文件；再清理可重生成数据或扩容；禁止删 PG 数据文件 | 连续清理仍满 → 扩容或迁移媒体到 OSS |
| 9.5 DB 连接耗尽 | 请求超时/503 | 受限诊断证据中的连接数、长事务和慢查询；`ops doctor` | 经固定 `ops` 数据库诊断/服务配置入口处置；不得手工终止任意数据库会话 | 反复耗尽 → 修复连接泄漏/慢查询并增加容量门禁 |
| 9.6 队列积压/任务失败 | 任务延迟、失败率上升 | 受限队列诊断、问题详情中的队列长度、最老任务年龄、Worker 状态 | 通过 `ops` 固定任务诊断和恢复入口处置；仅对契约允许的幂等任务重试 | 积压 >30 分钟或最终失败增长 → 限制非关键任务入口并排查 |
| 9.7 AI 供应商故障 | 识别/找物返回明确错误 | 问题详情中的 provider 错误码/超时/限流/配额；熔断状态 | 按 AI 结果契约处理；不自动切换 Provider 或静默降级 | 故障持续 → 检查配置和预算，问题由管理员主动查看 |
| 9.8 CDN 证书到期/失败 | CDN 资源告警或证书异常 | `ops status` 的 `certificate` 段（仅 CDN 证书）、`ops cdn cert-status` | 用固定 `ops cdn cert-renew`/`cert-deploy` 处置；确认 ACME webroot 由服务器 ops 的宿主 Caddy 响应 | <3 天未续期 → 管理员执行 CDN 证书 runbook 并保留审计 |
| 9.8.1 入口 TLS 异常 | 站点安全警告、无法安装 PWA | 不在 guiwei 状态与问题中心；由服务器 ops 入口检查 | 检查宿主 Caddy、DNS 与 80/443（服务器 ops） | 不在本仓库手工替换入口证书 |
| 9.9 备份失败 | `ops status` 或问题记录备份失败/过期 | `ops doctor`、`ops status --json`、问题详情 | 修复 OSS/磁盘/凭据原因后运行 `ops backup` 和 `ops verify`；确认最近有效备份 | RPO 超限或连续失败 → 阻断依赖新备份的发布与恢复操作 |
| 9.10 PG 崩溃/主机重启 | 全家不可用或只读 | `ops doctor`、容器运行环境、问题详情中的 PostgreSQL 状态和脱敏日志 | 等待受控服务恢复；失败则由管理员确认后按 §6.2 执行 `ops restore`；恢复后跑不变量对账与冒烟 | 恢复接近 4h 仍未完成 → 按 OSS 重建 runbook 处置 |
| 9.11 渲染器异常 | 模型预览失败/超时、renderer 重启（仅在启用 renderer override 的部署） | 容器运行环境、`ops doctor` 与问题详情中的 renderer 状态、渲染失败率与内存水位 | 重启 renderer 容器；失败任务按渲染任务契约重试；确认 api 主流程不受影响 | 持续失败 → 限制模型生成/渲染入口并排查资源 |

## 10. 备选与取舍

| 关注点 | 当前选择 | 理由 | 替代方案与代价 | 重访条件 |
|--------|----------|------|----------------|----------|
| 运维入口 | 单一 `ops` CLI（11 个核心公开子命令 + 受支持的 `cdn`/`maintenance`/`release fetch` 子命令）+ 只读管理台 | 入口收敛、状态单一数据源；危险操作仅 CLI | 手工脚本/多入口（易漂移、证据不可追溯）；全 Web 操作（越权与误操作面大） | 多运维人员/多环境需要权限分层 |
| 构建发布 | GitHub Release 或本地 `ops ci` 包 + `ops deploy` 单槽替换；产物 SHA256 + build-info 信任 | 单机场景发布链短、可审计；失败自动回滚 | 独立控制面/签名链/并行旧版本（组件与状态机成本远超收益） | 多机、零停机或合规签名要求 |
| 本地发布包 | 开发机 `ops ci` | Release 链未启用或 GitHub 不可用时仍能产出一致产物 | 在公网主机构建（禁止） | GitHub 可用性长期不可接受 |
| 监控形态 | 日志 + `/ops/metrics` + 外部探测 + 问题状态/`ops status` | 单管理员、单机；最少组件覆盖「是否可用/哪里慢/成本」；无外部通知 | 自建 Prometheus+Grafana（增加组件和内存）；SaaS（月费、数据出境） | 需要历史曲线/多人共享仪表盘/SLO 报表 |
| 日志方案 | stdout JSON + 容器轮转 | 无额外组件、可 `docker logs` 排障 | Loki/ELK（组件与磁盘成本高）；云日志（出网与费用） | 需要跨机聚合/复杂检索/长期留存 |
| 追踪 | 可选 OpenTelemetry，默认关 | 单机调用链短；开启增加开销与依赖 | 常开 + 追踪后端（成本高、收益低） | 出现跨服务/跨异步任务的复杂延迟问题 |
| 备份 | 每日 + 部署前 OSS 全量（`ops backup`）+ 远端校验（`ops verify`）+ 季度隔离恢复演练（`ops drill`） | 满足 RPO 24h/RTO 4h；单一权威存储、可对账可演练 | 增量 WAL 归档/PITR（分钟级 RPO，但需要 WAL 归档与 basebackup 轮转，运维复杂度显著上升）；托管 PG 自动备份（外部依赖与成本） | 备份成本/恢复速度不满足，或 RPO 要求收紧 |
| 站点版本 | 不可变版本目录 + `current`/`previous` + 清单 + 保留清理，全部由 `ops` 执行 | 无手工操作、可原子回退 | 手工复制 assets：不可追溯、易漂移 | 需要多环境站点分发 |
| 编排 | Docker Compose | 单机、声明式、可重放；故障面小 | K8s（控制面成本远超收益）；裸机 systemd（环境漂移） | 多节点/多团队/自动扩缩容 |
| 队列 | PostgreSQL 任务表 | 事务内入队、可 SQL 排查、无需额外持久化组件 | Redis+BullMQ（吞吐高、多一个组件） | 吞吐/延迟/多实例消费成为瓶颈 |
| 会话/缓存 | PG 会话 + 进程内短 TTL | 可吊销、可备份、无额外组件 | Redis（统一缓存/限流，但增加组件与故障面） | 会话/限流查询成为性能瓶颈 |
| 备份存储 | 阿里云 OSS（私有访问、内网 endpoint、30 天） | 单 bucket/region 满足现有 RPO/RTO 与成本；远端逐对象对账 | 仅本地备份（主机故障即丢失）；跨区域复制/第二目标（成本与复杂度上升，属扩展项） | 备份成本/恢复速度不满足，或需跨区域容灾 |

## 11. 边界与扩展点

> 以下为能力边界与扩展触发条件，不进入当前实现依据；重访条件见[架构决策](../decisions.md)。

1. OSS 单 bucket/单 region 是否升级为跨区域复制或第二备份目标（成本上限与恢复收益如何权衡）。
2. 问题中心与集中检索：当前由管理员通过只读视图和 `ops status` 主动查看，不发送远程通知；多主机运行后再评估集中检索。
3. 是否引入 Prometheus + Grafana，还是用管理台运维中心 + 每周静态报表 + 外部探测满足 SLO 观测。
4. 管理台运维中心是否需要对家庭管理员暴露「系统状态页」（维护公告/发布记录/降级状态）。
5. 数据库审计与库存流水超过保留期后的归档目标与检索方式。
6. 恢复演练频率（每次发布前 vs 每周）与隔离程度（同 VPS 隔离库 vs 独立主机）是否足够。
7. 时钟同步（NTP）与家庭时区变更对提醒/日期派生的影响是否需要专门监测。
8. 备份凭据（OSS AccessKey）的轮换周期与丢失后的恢复流程。
10. 多机/对象存储迁移的触发阈值是否需要按家庭数而非数据量定义。

## 12. 交叉引用

- 需求与验收：[requirements-analysis.md](../requirements-analysis.md)（NFR-2xx、C-02/A-01/A-10/OQ-08）；[system-architecture.md](../system-architecture.md)；[decisions.md](../decisions.md)
- 运维平台与操作（ops CLI/构建发布/测试/单槽部署/备份/回滚/站点版本）：[operations/README.md](../operations/README.md) · [operations/devops-platform.md](../operations/devops-platform.md) · [operations/ci-release-design.md](../operations/ci-release-design.md) · [operations/ci-test-strategy.md](../operations/ci-test-strategy.md) · [operations/deployment-design.md](../operations/deployment-design.md) · [operations/release-and-trust.md](../operations/release-and-trust.md) · [operations/backup-restore.md](../operations/backup-restore.md) · [operations/static-asset-versioning.md](../operations/static-asset-versioning.md) · [operations/production-runbook.md](../operations/production-runbook.md) · [operations/recovery-observability-design.md](../operations/recovery-observability-design.md)
- 问题中心设计契约：[problem-center.md](./problem-center.md)
- 进程模型、配置、健康检查、优雅停机：[overview.md](./overview.md)
- 数据保留、迁移、备份范围：[persistence.md](./persistence.md)；任务与调度：[jobs-and-events.md](./jobs-and-events.md)
- 安全与密钥：[auth-and-security.md](./auth-and-security.md)；AI 成本与降级：[search-and-ai.md](./search-and-ai.md)
- 测试与门禁：[testing-and-quality.md](./testing-and-quality.md)；故障模式目录：[edge-cases-and-failures.md](./edge-cases-and-failures.md)
- 交互侧性能目标：[04-interaction-spec.md §6](../../design/04-interaction-spec.md)；3D 预算：[3d-and-pwa.md](../../research/3d-and-pwa.md)；三端 Core 与发布：[platform-architecture.md](../platform-architecture.md)
