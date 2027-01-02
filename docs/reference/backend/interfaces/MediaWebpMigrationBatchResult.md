# Interface: MediaWebpMigrationBatchResult

单批 apply 结果。

## Properties

### applied

```ts
readonly applied: number;
```

本批成功写入 applied 的数量。

***

### failed

```ts
readonly failed: number;
```

本批失败并写入 failed 的数量。

***

### processed

```ts
readonly processed: number;
```

本批读取并处理的候选数。

***

### skipped

```ts
readonly skipped: number;
```

本批跳过（含重试时已无需迁移）的数量。
