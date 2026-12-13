# Function: releaseRenderClient()

```ts
function releaseRenderClient(
   deps: ClayRenderLeaseDeps, 
   executor: SqlExecutor, 
   input: {
  clientId: string;
  familyId: string;
  sessionId?: string;
}
): Promise<void>;
```

客户端主动下线（尽力释放其租约；仍以租约超时为最终兜底）。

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

#### sessionId?

`string`

## Returns

`Promise`\<`void`\>
