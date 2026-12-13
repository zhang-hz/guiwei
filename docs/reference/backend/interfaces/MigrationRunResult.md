# Interface: MigrationRunResult

迁移执行结果。

## Properties

### alreadyApplied

```ts
readonly alreadyApplied: string[];
```

已存在、无需重复执行的版本。

***

### applied

```ts
readonly applied: string[];
```

实际执行的版本。

***

### skipped

```ts
readonly skipped: string[];
```

因能力开关关闭而跳过的条件迁移版本。
