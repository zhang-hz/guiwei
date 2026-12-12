# Function: waitRenderLeaseTask()

```ts
function waitRenderLeaseTask(
   deps: ClayRenderLeaseDeps, 
   executor: SqlExecutor, 
   input: {
  pollMs?: number;
  taskId: string;
  timeoutMs: number;
}
): Promise<{
  error?:   | {
     code: string;
     message: string;
   }
     | null;
  fallbackReason?: string | null;
  images?: {
     fileId: string;
     height: number;
     sha256: string;
     view: "hero" | "front" | "right" | "back" | "left" | "thumb";
     width: number;
  }[];
  renderedBy?: "client" | "server";
  rendererVersion?: string;
  renderMs?: number;
  state:   | "queued"
     | "failed"
     | "canceled"
     | "validated"
     | "expired"
     | "server_fallback"
     | "claimed";
  taskId: string;
  updatedAtMs: number;
  viewSetVersion?: string;
}>;
```

等待客户端完成（authoring 生成链路用；超时返回当前状态，由调用方服务端兜底）。

## Parameters

### deps

[`ClayRenderLeaseDeps`](../interfaces/ClayRenderLeaseDeps.md)

依赖注入（`now`/`sleep`；缺省使用真实时钟与定时器）。

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

SQL 执行器。

### input

等待参数：`taskId` 任务标识；`timeoutMs` 最长等待（应等于/略小于任务 deadline）；
  `pollMs` 轮询间隔（默认 100ms）。

#### pollMs?

`number`

#### taskId

`string`

#### timeoutMs

`number`

## Returns

`Promise`\<\{
  `error?`:   \| \{
     `code`: `string`;
     `message`: `string`;
   \}
     \| `null`;
  `fallbackReason?`: `string` \| `null`;
  `images?`: \{
     `fileId`: `string`;
     `height`: `number`;
     `sha256`: `string`;
     `view`: `"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"` \| `"thumb"`;
     `width`: `number`;
  \}[];
  `renderedBy?`: `"client"` \| `"server"`;
  `rendererVersion?`: `string`;
  `renderMs?`: `number`;
  `state`:   \| `"queued"`
     \| `"failed"`
     \| `"canceled"`
     \| `"validated"`
     \| `"expired"`
     \| `"server_fallback"`
     \| `"claimed"`;
  `taskId`: `string`;
  `updatedAtMs`: `number`;
  `viewSetVersion?`: `string`;
\}\>

任务结果（可能仍是 queued/claimed/server_fallback）。
