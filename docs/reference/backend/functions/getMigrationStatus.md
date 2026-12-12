# Function: getMigrationStatus()

```ts
function getMigrationStatus(pool: Pool, options?: Pick<MigrationRunOptions, "directory" | "embeddingEnabled">): Promise<MigrationStatus>;
```

读取迁移状态（不执行迁移）。

## Parameters

### pool

`Pool`

连接池。

### options?

`Pick`\<[`MigrationRunOptions`](../interfaces/MigrationRunOptions.md), `"directory"` \| `"embeddingEnabled"`\> = `{}`

目录与条件迁移开关。

## Returns

`Promise`\<[`MigrationStatus`](../interfaces/MigrationStatus.md)\>

状态快照；不抛异常（读取失败以 issues 报告）。
