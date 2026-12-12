# Function: heartbeatRenderClient()

```ts
function heartbeatRenderClient(
   deps: ClayRenderLeaseDeps, 
   executor: SqlExecutor, 
   input: {
  clientId: string;
  familyId: string;
  request: {
     currentTaskId?: string;
     state?: "idle" | "busy";
     visible?: boolean;
  };
  sessionId?: string;
}
): Promise<{
  canceledTaskIds?: string[];
  clientRenderEnabled: boolean;
  leaseTtlMs: number;
  needReload?: boolean;
  revoke: boolean;
  serverTimeMs: number;
}>;
```

心跳：刷新客户端租约；返回是否要求下线。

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

#### request

\{
  `currentTaskId?`: `string`;
  `state?`: `"idle"` \| `"busy"`;
  `visible?`: `boolean`;
\}

#### request.currentTaskId?

`string` = `...`

#### request.state?

`"idle"` \| `"busy"` = `...`

#### request.visible?

`boolean` = `...`

页面是否前台可见（后台页面不领取新任务）。

#### sessionId?

`string`

## Returns

`Promise`\<\{
  `canceledTaskIds?`: `string`[];
  `clientRenderEnabled`: `boolean`;
  `leaseTtlMs`: `number`;
  `needReload?`: `boolean`;
  `revoke`: `boolean`;
  `serverTimeMs`: `number`;
\}\>
