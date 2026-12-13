# Function: releaseTasksOfClient()

```ts
function releaseTasksOfClient(executor: SqlExecutor, input: {
  clientId: string;
  now: Date;
}): Promise<number>;
```

客户端退出时释放其全部持有任务（尽力而为；仍以租约超时为最终兜底）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### clientId

`string`

#### now

`Date`

## Returns

`Promise`\<`number`\>
