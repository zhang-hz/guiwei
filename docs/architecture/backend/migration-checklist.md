# 迁移检查单（Migration Checklist）

本文是每次数据库结构变更（新增/修改表、列、约束、索引、回填、清理）执行的 8 项检查单。原则见[数据库架构原则](./database-principles.md)，不变量检查见[数据库不变量](./database-invariants.md)，逐列结构见[生成字典](./schema.generated.md)。

## 1. 适用与边界

- 适用：`packages/backend/migrations/` 下新增迁移；修改约束/索引/回填；破坏性结构变更。
- 不适用：纯数据修复。数据修复单独立项：一次一条、先备份、经确认后执行，并写审计，不混入迁移。
- 迁移只前进：已发布迁移文件不得修改（运行器校验和拒绝改动）；不提供 down 迁移，应用回滚不随数据库回退。

## 2. 8 项检查单

| # | 检查 | 通过标准 / 证据 |
|---|---|---|
| 1 | 一个迁移一个意图、只前进 | 文件名 `NNNN_<slug>.sql`，编号连续、无重复；已应用文件零改动；约束显式命名（`ix_/uq_/ck_/fk_`），不依赖 PostgreSQL 自动命名。`node scripts/db/migration-check.mjs` 可先扫命名、顺序与运行器兼容性 |
| 2 | 空库预演 | `ops test --profile db` 通过：一次性 PostgreSQL 上 `0001→latest`、幂等复跑、结构快照校验、7 条不变量全 0、后端集成测试通过 |
| 3 | 升级预演 | 用上一发布 tag 的迁移文件建旧库，再按当前顺序执行当前迁移；回填/破坏性变更使用一次性库。升级路径必须在旧镜像仍可运行的窗口内完成 |
| 4 | 备份与恢复点 | 部署前备份已执行并通过 `ops verify`；破坏性变更额外确认最近一次 `ops drill` 结果（RPO ≤24h / RTO ≤4h 不变） |
| 5 | 破坏性变更 | `DROP`/`TRUNCATE`/改类型/`RENAME`/`SET NOT NULL`/无 `WHERE` 改数：expand → contract 跨至少一个发布；旧镜像兼容；先清理引用（`file_refs`、派生数据、文件 GC）；无 down；在低峰窗口执行 |
| 6 | 锁与时长 | 单事务 + advisory lock 由运行器保证；`lock_timeout` 短；大表 DDL 先在恢复库预演锁时长；`CREATE INDEX CONCURRENTLY` 不得混入事务迁移，需要时单独立项并扩展运行器非事务模式 |
| 7 | 索引 | 一查询一索引；新增/删除索引有 `EXPLAIN` 或 `pg_stat_*` 证据；热表索引预算不增加（存量例外需说明）；重复/前缀冗余索引与迁移同批清理 |
| 8 | 契约同批 | 同提交更新[持久化](./persistence.md)语义、`packages/shared` 枚举唯一源、[生成字典](./schema.generated.md)（`node scripts/db/schema-export.mjs --write`）与 OpenAPI 校验；迁移清单不手写（目录排序 + `schema_migrations` + git 即登记） |

8 项全部满足即完成；检查结果写入提交信息，不另建评审流程、状态机或变更台账。

## 3. 破坏性变更附加项

- expand → contract 跨至少一个发布：先加新列/新表并双写，下一发布再删除旧结构。
- 旧镜像必须能在新 schema 上启动（新增列可空或有默认；不重命名既有列；不改既有列语义）。
- 删除表/列前清理全部引用：外键、`file_refs` 多态引用、派生数据与文件引用；清理逻辑与迁移同批评审。
- 无 down 迁移：失败时前向修复（再写一个迁移）或从 OSS 备份恢复；禁止手工改生产库。
- 大表回填分批（每批 ≤5k 行），可中断、可重入；`CHECK` 先 `NOT VALID` 覆盖新写入，再在后续迁移 `VALIDATE`。
- 执行窗口与停机语义按部署设计：单槽替换、失败保留旧版本；schema 成功应用后不因应用回滚而回退。

## 4. 执行面与命令

| 检查项 | 执行命令 | 结果判读 |
|---|---|---|
| 命名/顺序/运行器兼容性 | `node scripts/db/migration-check.mjs` | 硬错误退出 1；破坏性语句告警由人按第 5 项确认 |
| 已应用迁移校验和 | `node scripts/db/migration-check.mjs --database-url <目标库只读连接>` | 已应用文件被修改或仓库缺失已应用迁移即硬错误 |
| 空库预演与集成 | `ops test --profile db` | 迁移、幂等复跑、结构快照、7 条不变量与集成测试任一步失败即不通过 |
| 结构快照漂移 | `node scripts/db/schema-export.mjs --check` | 与提交的[生成字典](./schema.generated.md)逐字节不一致即失败；在 `db` profile 内自动执行 |
| 活库不变量 | `ops doctor` 的 `db.invariants` | 差异 WARN；SQL 执行失败 FAIL；已知基线由人工判断、修复单独立项 |
| 备份/校验/演练 | `ops backup`、`ops verify`、`ops drill` | 部署前备份与远端校验记录；季度恢复演练结果 |

命令属性：`ops test` 是唯一测试入口（本检查单不新增 profile）；`migration-check.mjs` 与 `schema-export.mjs` 是只读辅助脚本，不执行迁移、不改数据；`ops` 迁移执行由运行器（advisory lock、单迁移单事务、校验和）完成。

## 5. 证据与文档同步

- 证据只留一处：提交信息记录 8 项结论与命令结果；`ops` 输出与 `.artifacts/`（gitignored）保留原始日志；不另建迁移台账。
- 结构变更同批更新：`packages/backend/migrations/`、[生成字典](./schema.generated.md)、[持久化](./persistence.md)语义、`packages/shared` 枚举与 OpenAPI 生成物。
- 新增时间列、自然键或派生列时，在[数据库不变量](./database-invariants.md)映射的检查文件追加一行，保证 `ops test --profile db` 仍全 0。
- 迁移执行顺序 = 迁移目录排序；已应用 = `schema_migrations`；历史 = git。不维护第二份手写迁移清单。
