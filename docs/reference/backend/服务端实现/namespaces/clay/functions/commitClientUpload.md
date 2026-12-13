# Function: commitClientUpload()

```ts
function commitClientUpload(
   deps: ClayRenderLeaseDeps, 
   executor: SqlExecutor, 
   plan: ClientUploadPlan
): Promise<{
  images: {
     fileId: string;
     height: number;
     sha256: string;
     view: "hero" | "front" | "right" | "back" | "left" | "thumb";
     width: number;
  }[];
  replayed: boolean;
  state:   | "queued"
     | "failed"
     | "canceled"
     | "validated"
     | "expired"
     | "server_fallback"
     | "claimed";
  taskId: string;
}>;
```

提交上传：媒体落盘 + revision 资产绑定 + 任务 validated（幂等终态）。

## Parameters

### deps

[`ClayRenderLeaseDeps`](../interfaces/ClayRenderLeaseDeps.md)

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### plan

[`ClientUploadPlan`](../interfaces/ClientUploadPlan.md)

## Returns

`Promise`\<\{
  `images`: \{
     `fileId`: `string`;
     `height`: `number`;
     `sha256`: `string`;
     `view`: `"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"` \| `"thumb"`;
     `width`: `number`;
  \}[];
  `replayed`: `boolean`;
  `state`:   \| `"queued"`
     \| `"failed"`
     \| `"canceled"`
     \| `"validated"`
     \| `"expired"`
     \| `"server_fallback"`
     \| `"claimed"`;
  `taskId`: `string`;
\}\>
