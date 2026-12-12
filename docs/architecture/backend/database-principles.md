# 数据库架构原则（Database Principles）

本文是 PostgreSQL 数据层的共同前提：数据库在系统中承担什么、约束放在哪一层、何时允许自动修复，以及结构变更与检查的执行面。逐列 DDL 不在本文展开：DDL 的唯一来源是 `packages/backend/migrations/NNNN_<slug>.sql`，运行库结构快照见[生成字典](./schema.generated.md)。

相关文档：[持久化](./persistence.md)（表清单、不变量语义、生命周期）、[数据库不变量](./database-invariants.md)（7 条不变量与只读检查）、[迁移检查单](./migration-checklist.md)（每次结构变更的 8 项自查）、[数据与接口契约](../implementation/data-and-api.md)（枚举、状态机、端点）、[模型库实现级详细设计](../implementation/model-library.md)（模型库存储契约）。

## 1. 数据库的定位

- 数据库是系统记录（`system of record`）：业务实体、任务队列、Run、会话、审计与检索索引同库；应用进程只持有事务内的短生命周期状态。
- 数据库约束是最后防线：可判定的规则尽量由 `NOT NULL`、`UNIQUE`、`FOREIGN KEY`、`CHECK` 表达；应用层负责跨行/跨表校验、状态迁移编排与错误语义，不在应用里复制数据库已能表达的规则。
- 派生数据（检索索引、缩略图、目录版本计数、库存汇总）允许重建；事实数据（业务实体、流水、审计、模型 revision 与当前发布指针）不自动改写。
- 事务边界、锁顺序与超时见[后端实现](../implementation/backend.md) §6；本文只约定数据层原则。

## 2. 五条原则

1. **能进数据库的默认进数据库**。取值域用 `text + CHECK`（与 `packages/shared` 的 Zod 枚举一一对应）；引用用外键；唯一性用唯一约束或 partial unique；跨行一致性用复合外键或事务内校验。数据库能拒绝的写入不应只靠代码评审拦截。
2. **一条不变量一个检查文件**。数据库无法表达、或需要跨表聚合才能判定的规则，落到 `scripts/db/reconcile/NN_*.sql`：文件即清单，不另建编号目录、保证等级与 owner 字段。不变量与检查文件的映射固定在[数据库不变量](./database-invariants.md)。
3. **只自动检测、重建、清理，不自动改事实数据**。自动动作只允许：派生数据重建（检索索引、缓存、派生计数）、到期数据清理（`ops.cleanup` 按保留期分批删除）、文件 GC。事实数据与约束缺陷走“迁移或人工受控修复”：一次一条、先备份、写审计。
4. **迁移只前进**。先加后删（expand → contract 跨至少一个发布）；已发布迁移文件不再修改，运行器用校验和拒绝改动；不提供 down 迁移，应用回滚不随数据库回退，只保证前向兼容。数据库损坏时从 OSS 备份恢复。
5. **证据只留一处**。提交信息、`ops` 输出与 `.artifacts/`（gitignored）即证据；不另建变更台账、对账报告或工单。差异只报计数，修复单独立项。

## 3. 结构、约束与迁移

- 迁移文件：`packages/backend/migrations/NNNN_<slug>.sql`，一条迁移一个意图；编号即执行顺序，已应用记录的唯一来源是 `schema_migrations` 表，历史由 git 提供，不维护手写迁移清单。
- 初始建库把跨表外键集中到 `0009_foreign_keys.sql`；此后每个新迁移必须能单独在空库顺序执行。约束显式命名（`ix_/uq_/ck_/fk_` 前缀），不依赖 PostgreSQL 自动命名。
- 迁移由运行器在单事务内执行并持有 advisory lock；`CREATE INDEX CONCURRENTLY` 等不能在事务内执行的语句不得混入迁移，需要时先扩展运行器的非事务模式并单独立项。
- 加约束用 `CHECK ... NOT VALID` 先覆盖新写入，再在后续迁移 `VALIDATE`；`NOT VALID` 状态在[生成字典](./schema.generated.md)中可见，收口属于结构变更。
- 破坏性变更（删表/删列/改类型/rename/`SET NOT NULL`/无 `WHERE` 改数）按[迁移检查单](./migration-checklist.md)执行，并在部署前完成备份与校验。
- 逐列 DDL 与索引定义以迁移文件和[生成字典](./schema.generated.md)为准；需要完整 DDL 文本时用 `pg_dump --schema-only` 只读现查，不复制进文档。

## 4. 不变量、对账与自愈边界

| 关注点 | 保证方式 | 执行面 |
|---|---|---|
| 取值合法、引用完整、自然键唯一 | 数据库约束（`CHECK`/`FK`/`UNIQUE`） | 迁移与写路径 |
| 跨表联动、派生一致、到期堆积、时间/精度 | 6 条只读检查 SQL | `ops test --profile db`（空库必须全 0）、`ops doctor`（活库差异只报 WARN） |
| 结构演进 | 迁移检查单 + 空库预演 + 生成快照校验 | `ops test --profile db`、部署前备份/校验 |
| 派生重建与到期清理 | 现有 `ops.cleanup` 与 CLI 重建命令 | worker 每日 timer、按需操作 |

- 对账输出只有 `check<TAB>计数`，不返回 PII、不自动开单、不回写数据库；差异由人判断，事实修复单独立项。
- `ops doctor` 把差异报为 WARN 而非 FAIL：已知基线不阻断每日自检，计数增长由人发现；SQL 执行失败才 FAIL。
- 自愈边界：派生重建与到期清理可自动；业务事实、约束缺陷与索引增删必须经迁移或受控修复，禁止用脚本批量改事实数据。

## 5. 文档与生成物的维护

| 资产 | 角色 | 维护方式 |
|---|---|---|
| [database-principles.md](./database-principles.md) | 本文：原则、迁移规则、自愈边界 | 原则变化时修改 |
| [database-invariants.md](./database-invariants.md) | 7 条不变量、检查文件映射、输出约定 | 新增不变量或检查文件时修改 |
| [migration-checklist.md](./migration-checklist.md) | 每次结构变更的 8 项检查单 | 流程变化时修改 |
| [schema.generated.md](./schema.generated.md) | 运行库结构快照（表/列/键/约束/索引） | `node scripts/db/schema-export.mjs --write` 生成，禁止手写 |
| `scripts/db/reconcile/NN_*.sql` | 不变量检查 SQL | 新增时间列/自然键/派生列时在对应文件追加一行 |

生成字典的漂移由 `node scripts/db/schema-export.mjs --check` 检出，并作为 `ops test --profile db` 的一步执行；迁移检查提示由 `node scripts/db/migration-check.mjs` 输出，不另立自动静态门禁。
