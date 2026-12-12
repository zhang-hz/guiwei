# Function: releaseRenderLeaseTask()

```ts
function releaseRenderLeaseTask(
   deps: ClayRenderLeaseDeps, 
   executor: SqlExecutor, 
   input: {
  clientId: string;
  familyId: string;
  reason?: string;
  sessionId?: string;
  taskId: string;
}
): Promise<void>;
```

客户端释放任务（回到队列；不增加 attempts）。

## Parameters

### deps

[`ClayRenderLeaseDeps`](../interfaces/ClayRenderLeaseDeps.md)

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### clientId

`string`

#### familyId

`string`

#### reason?

`string`

#### sessionId?

`string`

#### taskId

`string`

## Returns

`Promise`\<`void`\>
