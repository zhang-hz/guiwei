# Function: readRenderTaskResult()

```ts
function readRenderTaskResult(executor: SqlExecutor, taskId: string): Promise<{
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

读取任务结果（worker authoring 等待/诊断）。

客户端完成时从结果 manifest 回传 `rendererVersion`/`viewSetVersion`/`renderMs`，
调用方据此构造完整图像身份；服务端兜底任务没有 manifest 时这些字段缺省。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

SQL 执行器。

### taskId

`string`

渲染任务 id。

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

任务状态、资产与客户端回执版本；任务不存在时抛 `CLAY_RENDER_TASK_NOT_FOUND`。
