# Function: beginClientUpload()

```ts
function beginClientUpload(
   deps: ClayRenderLeaseDeps, 
   executor: SqlExecutor, 
   input: {
  clientId: string;
  familyId: string;
  frameBytes: Uint8Array;
  taskId: string;
}
): Promise<
  | {
  replayed: {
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
  };
}
  | {
  plan: ClientUploadPlan;
}>;
```

开始上传：校验租约/回执/图片（不落盘）。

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

#### frameBytes

`Uint8Array`

#### taskId

`string`

## Returns

`Promise`\<
  \| \{
  `replayed`: \{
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
  \};
\}
  \| \{
  `plan`: [`ClientUploadPlan`](../interfaces/ClientUploadPlan.md);
\}\>

落盘计划；任务已 validated 时返回既有结果（幂等重放）。
