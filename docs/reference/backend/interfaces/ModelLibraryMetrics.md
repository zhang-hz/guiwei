# Interface: ModelLibraryMetrics

模型库指标（管理台「模型覆盖」KPI 的来源）。

口径：模型 = `models`（系统模型 + 本家庭模型，无软删/状态枚举），修订 = `model_revisions`；
模型状态由 `current_revision_digest` 派生（published/draft），修订状态取审核当前值
（pending/approved/rejected），系统模型数 = scope=system 且已发布（当前指针非空）。

## Properties

### modelsByScopeStatus

```ts
readonly modelsByScopeStatus: Readonly<Record<string, number>>;
```

按 `scope:published|draft` 统计的模型数（key 形如 `system:published`）。

***

### revisionsByStatus

```ts
readonly revisionsByStatus: Readonly<Record<string, number>>;
```

按审核当前状态统计的 revision 数（`pending`/`approved`/`rejected`）。

***

### systemModels

```ts
readonly systemModels: number;
```

已发布系统模型数（scope=system 且当前指针非空）。
