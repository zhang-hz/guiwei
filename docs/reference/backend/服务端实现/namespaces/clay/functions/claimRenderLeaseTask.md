# Function: claimRenderLeaseTask()

```ts
function claimRenderLeaseTask(
   deps: ClayRenderLeaseDeps, 
   executor: SqlExecutor, 
   input: {
  clientId: string;
  familyId: string;
  purpose?: "model_render" | "authoring_preview";
  sessionId?: string;
}
): Promise<{
  serverTimeMs: number;
  task:   | {
     deadlineAtMs: number;
     expectedVersions?: {
        compilerVersion: string;
        irVersion: number;
        kitVersion: string;
        presetVersion: string;
        rendererVersion: string;
        threeVersion: string;
        viewSetVersion: string;
     };
     ir: unknown;
     irHash: string;
     kind?: "author-check" | "final-five" | "preview";
     leaseToken: string;
     modelId: string;
     purpose: "model_render" | "authoring_preview";
     renderKey: string | null;
     revision: number | null;
     serverTimeMs: number;
     taskId: string;
     views: ("hero" | "front" | "right" | "back" | "left" | "thumb")[];
     viewSetVersion: string;
   }
     | null;
}>;
```

领取任务（无任务返回 null；单客户端严格串行）。

校验顺序：客户端存在 → 会话绑定 → 灰度/在线 → 版本一致 → 无在途任务（单任务）。
任务 IR 优先取任务行自带快照（authoring 无 revision），否则回落到 revision。

## Parameters

### deps

[`ClayRenderLeaseDeps`](../interfaces/ClayRenderLeaseDeps.md)

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### input

客户端/家庭/用途。

#### clientId

`string`

#### familyId

`string`

#### purpose?

`"model_render"` \| `"authoring_preview"`

#### sessionId?

`string`

## Returns

`Promise`\<\{
  `serverTimeMs`: `number`;
  `task`:   \| \{
     `deadlineAtMs`: `number`;
     `expectedVersions?`: \{
        `compilerVersion`: `string`;
        `irVersion`: `number`;
        `kitVersion`: `string`;
        `presetVersion`: `string`;
        `rendererVersion`: `string`;
        `threeVersion`: `string`;
        `viewSetVersion`: `string`;
     \};
     `ir`: `unknown`;
     `irHash`: `string`;
     `kind?`: `"author-check"` \| `"final-five"` \| `"preview"`;
     `leaseToken`: `string`;
     `modelId`: `string`;
     `purpose`: `"model_render"` \| `"authoring_preview"`;
     `renderKey`: `string` \| `null`;
     `revision`: `number` \| `null`;
     `serverTimeMs`: `number`;
     `taskId`: `string`;
     `views`: (`"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"` \| `"thumb"`)[];
     `viewSetVersion`: `string`;
   \}
     \| `null`;
\}\>

领取响应；无任务时 task=null。

## Throws

客户端不存在/离线/版本不一致。
