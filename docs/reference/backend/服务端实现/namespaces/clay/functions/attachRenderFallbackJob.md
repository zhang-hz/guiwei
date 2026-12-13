# Function: attachRenderFallbackJob()

```ts
function attachRenderFallbackJob(
   deps: ClayRenderLeaseDeps, 
   executor: SqlExecutor, 
   input: {
  jobId: string;
  taskId: string;
}
): Promise<void>;
```

回填兜底 job id。

## Parameters

### deps

[`ClayRenderLeaseDeps`](../interfaces/ClayRenderLeaseDeps.md)

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### jobId

`string`

#### taskId

`string`

## Returns

`Promise`\<`void`\>
