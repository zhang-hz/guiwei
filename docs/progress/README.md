# 进度记录（progress）

本目录保留一条**压缩后的交付索引**（里程碑、当前状态与证据口径），以及 `component-proposals/` 下的组件准入提案与独立评审文档（供 `ui-framework` 的 `REG-08` 校验 `reviewRef`）。逐轮实现细节、审计数据与截图不进入仓库；需要追溯时查私有仓 Git 历史，或对应 Release 的 `build-info.json`、`SHA256SUMS` 与 Actions 运行记录。

产品、设计、架构规格以知识型文档为准：`docs/design/`、`docs/architecture/`、`docs/research/`。本目录不参与产品命名，也不作为规格引用。

## 里程碑

| 阶段 | 结果 |
|------|------|
| 基础能力闭环 | 房间/柜体/格位/收纳盒/物品/库存模型与三端共享 Core、扫码与标签打印、模型库、管理台与运维只读页；迁移与对账 SQL 收敛到 `packages/backend/migrations` 与 `scripts/db` |
| 发布链 | 语义化 tag 触发 `release-light`/`release-heavy`：门禁、构建 bundle、草稿校验、GitHub Release、GHCR 镜像分发；部署侧只经 `ops deploy --release <tag>` 消费 Release |
| 公开基线 | `v0.9.1` 为当前公开 Released 版本；含公开仓保护规则、Release 资产校验与 GHCR 三个公共镜像 |
| 当前候选 | 条码 ShowAPI 接入、AI 新建物品与模型绑定、CDN 全量缓存公开媒体与模型资产（迁移 0040）；门禁口径见 `AGENTS.md` 与 `docs/architecture/operations/` |

## 验证口径

- 测试唯一入口 `ops test --profile <fast|ci|preview|db|render|e2e|docs|release>`；报告与 `release-summary` 写入 `.artifacts/ci/<runId>/`（本地产物，不入库）。
- 发布单元由 tag、commit、`SHA256SUMS`、`build-info.json` 与 `release.json` 绑定；已发布 tag 不移动、不覆盖。
- 公网环境为生产级测试环境，操作前按 `docs/architecture/operations/production-runbook.md` 备份并确认回滚点。

## 证据

历史轮次的执行日志、截图与审计数据仅保留在私有仓 Git 历史中；组件准入提案/评审文档是 UI 治理门禁的输入，随仓库保留。仓库工作树不保存主机、路径与运维证据，避免把内部身份带入任何公开面。
