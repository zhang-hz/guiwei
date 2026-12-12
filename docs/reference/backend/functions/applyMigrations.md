# Function: applyMigrations()

```ts
function applyMigrations(pool: Pool, options?: MigrationRunOptions): Promise<MigrationRunResult>;
```

执行未应用的迁移。

## Parameters

### pool

`Pool`

连接池。

### options?

[`MigrationRunOptions`](../interfaces/MigrationRunOptions.md) = `{}`

目录、条件迁移开关与进度回调。

## Returns

`Promise`\<[`MigrationRunResult`](../interfaces/MigrationRunResult.md)\>

执行结果。

## Remarks

整个运行过程持有 `guiwei:migrate` 会话级 advisory lock；每条迁移在独立事务中执行，
成功后写入版本表。条件迁移在能力关闭时跳过（不写版本表，开关开启后仍可补执行）。

## Throws

[MigrationError](../classes/MigrationError.md) 任一迁移失败、可重入校验失败或版本漂移时抛出。
