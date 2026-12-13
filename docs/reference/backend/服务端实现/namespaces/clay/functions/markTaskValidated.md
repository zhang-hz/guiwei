# Function: markTaskValidated()

```ts
function markTaskValidated(executor: SqlExecutor, input: {
  now: Date;
  renderedBy?: "client" | "server";
  result: unknown;
  taskId: string;
}): Promise<boolean>;
```

标记任务校验通过（唯一终态；result 为资产 manifest）。

只允许从 claimed 迁移；重复提交返回 false（调用方按幂等重放处理，不再落盘）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### now

`Date`

#### renderedBy?

`"client"` \| `"server"`

#### result

`unknown`

#### taskId

`string`

## Returns

`Promise`\<`boolean`\>

是否由本次调用完成终态迁移。
