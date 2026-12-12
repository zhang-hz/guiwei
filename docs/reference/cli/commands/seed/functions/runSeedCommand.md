# Function: runSeedCommand()

```ts
function runSeedCommand(options: GlobalOptions, rawLevel: string | undefined): Promise<number>;
```

`seed` 命令：写入系统种子数据（幂等）。

## Parameters

### options

[`GlobalOptions`](../../../context/interfaces/GlobalOptions.md)

全局选项。

### rawLevel

`string` \| `undefined`

命令行的档位参数。

## Returns

`Promise`\<`number`\>

进程退出码：0 成功，1 失败。

## Remarks

先校验迁移版本再写入；档位未定义数据集时显式失败（退出码 1），不静默空跑。
成功/失败均尽力写审计（`ops.seed`）。
