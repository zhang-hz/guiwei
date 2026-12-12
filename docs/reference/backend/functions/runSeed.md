# Function: runSeed()

```ts
function runSeed(pool: Pool, options: SeedRunOptions): Promise<SeedRunResult>;
```

执行种子档位。

## Parameters

### pool

`Pool`

连接池。

### options

[`SeedRunOptions`](../interfaces/SeedRunOptions.md)

档位、embedding 开关与进度回调。

## Returns

`Promise`\<[`SeedRunResult`](../interfaces/SeedRunResult.md)\>

各贡献者结果与总写入数。

## Throws

[SeedError](../classes/SeedError.md) 档位未定义数据源、迁移未就绪或写入失败时抛出。
