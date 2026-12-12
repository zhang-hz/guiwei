# Function: markTaskServerFallback()

```ts
function markTaskServerFallback(executor: SqlExecutor, input: {
  error: unknown;
  now: Date;
  reason?: string;
  taskId: string;
}): Promise<boolean>;
```

标记服务端兜底（终态由既有 `clay.render` 任务/作者渲染完成）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### error

`unknown`

#### now

`Date`

#### reason?

`string`

#### taskId

`string`

## Returns

`Promise`\<`boolean`\>
