# Function: attachFallbackJob()

```ts
function attachFallbackJob(executor: SqlExecutor, input: {
  jobId: string;
  now: Date;
  taskId: string;
}): Promise<void>;
```

回填兜底 job（worker 入队 clay.render 后调用）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### jobId

`string`

#### now

`Date`

#### taskId

`string`

## Returns

`Promise`\<`void`\>
