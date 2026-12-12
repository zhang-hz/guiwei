# Function: runMigrateCommand()

```ts
function runMigrateCommand(options: GlobalOptions): Promise<number>;
```

`migrate` 命令：串行执行数据库迁移。

## Parameters

### options

[`GlobalOptions`](../../../context/interfaces/GlobalOptions.md)

全局选项（operator、embedding 覆盖、迁移目录）。

## Returns

`Promise`\<`number`\>

进程退出码：0 成功，1 失败。

## Remarks

运行器持有 advisory lock 并逐条事务执行；命令成功/失败都尽力写审计（`ops.migrate`）。
失败时退出码为 1，且 stderr 只输出迁移版本与 SQLSTATE/消息，不输出连接串。
