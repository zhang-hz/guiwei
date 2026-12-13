# Function: assertMigrationsCurrent()

```ts
function assertMigrationsCurrent(pool: Pool, options?: Pick<MigrationRunOptions, "directory" | "embeddingEnabled">): Promise<MigrationStatus>;
```

校验数据库 schema 已达到当前代码期望的迁移版本。

## Parameters

### pool

`Pool`

连接池。

### options?

`Pick`\<[`MigrationRunOptions`](../interfaces/MigrationRunOptions.md), `"directory"` \| `"embeddingEnabled"`\> = `{}`

目录与条件迁移开关。

## Returns

`Promise`\<[`MigrationStatus`](../interfaces/MigrationStatus.md)\>

## Remarks

API/Worker 启动与 `/readyz` 使用：存在待执行迁移、版本漂移或读取失败时抛错，
由调用方决定拒绝启动/返回 503。

## Throws

[MigrationError](../classes/MigrationError.md) 状态不健康时抛出，消息列出待执行/漂移项。
