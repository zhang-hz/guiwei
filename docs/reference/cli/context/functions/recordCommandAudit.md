# Function: recordCommandAudit()

```ts
function recordCommandAudit(
   context: CliContext, 
   action: string, 
   result: OpsAuditResult, 
   summary: Readonly<Record<string, unknown>>, 
   failureCode?: string
): Promise<void>;
```

写一条命令级审计记录。

## Parameters

### context

[`CliContext`](../interfaces/CliContext.md)

CLI 上下文（提供连接池与操作者）。

### action

`string`

动作名，如 `ops.migrate`。

### result

`OpsAuditResult`

成功/失败。

### summary

`Readonly`\<`Record`\<`string`, `unknown`\>\>

结构化摘要（不得含敏感信息）。

### failureCode?

`string`

失败原因（不含敏感信息）。

## Returns

`Promise`\<`void`\>

## Remarks

审计写入失败不改变命令退出码（由调用方决定是否额外告警）：迁移/种子已提交的副作用
不应因审计失败被回滚，但调用方必须把失败打印到 stderr 以便追查。
