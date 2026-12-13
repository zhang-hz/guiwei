# 性能观测与外部监控边界

本文回答当前系统如何观测运行状态、开发期性能计数器与生产观测面有什么区别，以及 Prometheus/Grafana、OpenTelemetry、SaaS 监控为什么只是外部选项。它位于可观测性研究层，向上承接[可观测性与运维](../architecture/backend/observability-and-ops.md)的当前设计，向下说明性能验证与降级边界。相邻文档：[渲染性能](./rendering-performance.md)、[3D 与 PWA 平台能力](./3d-and-pwa.md)、[运维平台](../architecture/operations/devops-platform.md)。

## 1. 当前观测面

当前运行面的观测由以下事实来源组成：

| 来源 | 内容 | 使用方式 |
|---|---|---|
| 状态快照 | `ops status` 原子写入的版本、容器、证书、磁盘、备份新鲜度、部署与问题摘要 | 管理台只读运维中心读取投影；快照过期或不可用时显示“不可用/过期” |
| `ops status` / `ops doctor` | 与状态快照同源的 CLI/JSON 输出 | 管理员主动查看、排障、发布后核对 |
| 结构化日志 | stdout 的请求/任务/模型调用元数据；容器日志轮转 | `journalctl`、日志文件与问题记录 |
| `/ops/metrics` | 内部 OpenMetrics/JSON 指标，不公网暴露 | 本机或 SSH 端口转发读取 |
| 外部探测 | 首页/API 可用性探测 | 失败时生成问题记录，不发送远程通知 |
| 问题状态 | 设计契约中的结构化问题摘要（来源、指纹、状态与保留期） | 当前由状态快照与日志承载只读能力；独立问题页/API/数据表属于扩展项 |

当前**不部署**独立监控栈、日志系统、追踪后端或远程告警通道。当前观测面以状态快照 / `ops status` / 日志为主；问题中心保留设计契约，但当前运行面不新增其独立数据库/API/页面；异常由管理员主动查看，而不是依赖通知送达保证。

## 2. 开发期性能计数器

前端性能计数器 `PerformanceHud` 是开发构建中的验证工具，不是生产观测设施：

- 只在开发环境通过动态导入挂载；生产构建不会生成该 chunk。
- 采集浏览器 rAF FPS、平均帧、p95、最差帧；3D 实际绘制帧数；首帧耗时；draw call、mesh 数、triangle 数、DPR、MSAA、阴影与渲染器类型；输入延迟、CLS、路由与 UI 动作。
- `?perf=0` 关闭采集；`?still=1` 用于截图，不显示计数器也不上报。
- 样本每 5 秒批量发送到 Vite 开发中间件 `/api/perf`，页面隐藏或离开时用 `sendBeacon` 补发；该中间件只在开发服务器中追加本地 `perf-logs/*.jsonl`，不进入生产链路。
- 计数器回传的是开发/验证样本，不构成生产 SLO、容量趋势或告警依据；生产指标以 `/ops/metrics`、状态快照与日志为准。

## 3. 质量不变量

性能优化必须保持标准画质：

- DPR 上限 2，不因性能静默降到 1；
- MSAA 开启；
- 实时阴影开启；
- 不削减几何/材质细节换帧率；
- 不用软件渲染器的帧率作为降低画质的依据。

`ops test --profile e2e` 中的性能检查强制检查 DPR、MSAA、阴影、draw call 与 pageerror；软件渲染器或隔离 WebKit 上只跳过硬件帧时间，不跳过画质检查。

## 4. Safari 合成边界

Sheet 覆盖在实时 WebGL canvas 上时，WebKit 可能读回 canvas 像素用于合成，造成 200–500ms 卡顿。当前处理方式：

- Sheet 可见时把 `frameloop` 切到 `"never"`，停止 3D demand 渲染；
- 用最近一帧的静态快照代替 live canvas 显示在 Sheet 背后；
- Sheet 关闭后恢复 canvas 并显式 `invalidate()` 一次；
- 不降低 3D 分辨率或抗锯齿，只避免 Sheet 动画期间对 live canvas 的合成读回。

## 5. 动态合批

静态柜体、关闭状态的收纳盒和物品按原始材质桶合批；合并只改变提交批次，不改变几何、材质、DPR、MSAA 或阴影。打开状态的收纳盒保留独立动画，不参与全局合批；透明对象不参与合批。

## 6. 外部监控栈（背景，不采用）

以下能力属于外部选项，当前部署不包含：

| 选项 | 能提供什么 | 当前不采用的原因 |
|---|---|---|
| Prometheus + Grafana | 历史曲线、多人共享仪表盘、SLO 报表 | 单管理员、单机；增加组件、内存与维护面；当前状态快照+日志+`/ops/metrics` 已覆盖“是否可用、哪里慢、成本” |
| OpenTelemetry + 追踪后端 | 跨服务/跨异步调用链 | 单机调用链短；默认关闭，排查时可手动导出，不常驻追踪后端 |
| SaaS 监控/日志 | 托管采集、告警、长期检索 | 月费、数据出境与凭据边界；当前不发送远程告警 |
| 独立日志系统 | 集中检索与长期归档 | 容器日志轮转+审计表已满足当前保留需求；长期检索可导出压缩文件 |

触发重新评估的条件是真实的观测需求，而不是“组件更完整”：需要历史曲线、多人共享仪表盘、容量趋势或 SLO 报表时，才评估独立监控栈；引入前必须定义数据边界、凭据、保留期与故障降级。

## 7. 边界与相关文档

- 当前可观测性与运维设计：[可观测性与运维](../architecture/backend/observability-and-ops.md)
- 运维入口与状态快照：[DevOps 平台](../architecture/operations/devops-platform.md)、[控制面设计](../architecture/operations/control-plane-design.md)
- 发布与回滚证据：[发布与信任](../architecture/operations/release-and-trust.md)
- 渲染质量与性能验收：[rendering-performance.md](./rendering-performance.md)
- 测试入口：[CI 测试体系](../architecture/operations/ci-test-strategy.md)
