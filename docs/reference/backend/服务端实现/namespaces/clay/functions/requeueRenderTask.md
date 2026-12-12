# Function: requeueRenderTask()

```ts
function requeueRenderTask(executor: SqlExecutor, input: {
  error: unknown;
  now: Date;
  taskId: string;
}): Promise<void>;
```

重新排队（客户端释放/上传失败；不改变 attempts）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### error

`unknown`

#### now

`Date`

#### taskId

`string`

## Returns

`Promise`\<`void`\>
