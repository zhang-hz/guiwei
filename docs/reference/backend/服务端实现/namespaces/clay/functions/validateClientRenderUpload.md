# Function: validateClientRenderUpload()

```ts
function validateClientRenderUpload(input: {
  buffers: readonly Uint8Array<ArrayBufferLike>[];
  receipt: {
     images: {
        height: number;
        length: number;
        mime: "image/webp";
        offset: number;
        sha256: string;
        view: "hero" | "front" | "right" | "back" | "left" | "thumb";
        width: number;
     }[];
     irHash: string;
     leaseToken: string;
     purpose: "model_render" | "authoring_preview";
     rendererVersion: string;
     renderKey: string | null;
     renderMs?: number;
     taskId: string;
     viewSetVersion: string;
  };
  task: ClayRenderTaskRow;
}): readonly ClientUploadAssetPlan[];
```

校验客户端上传（不落盘；纯函数便于单测）。

## Parameters

### input

回执、图片字节与任务行。

#### buffers

readonly `Uint8Array`\<`ArrayBufferLike`\>[]

#### receipt

\{
  `images`: \{
     `height`: `number`;
     `length`: `number`;
     `mime`: `"image/webp"`;
     `offset`: `number`;
     `sha256`: `string`;
     `view`: `"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"` \| `"thumb"`;
     `width`: `number`;
  \}[];
  `irHash`: `string`;
  `leaseToken`: `string`;
  `purpose`: `"model_render"` \| `"authoring_preview"`;
  `rendererVersion`: `string`;
  `renderKey`: `string` \| `null`;
  `renderMs?`: `number`;
  `taskId`: `string`;
  `viewSetVersion`: `string`;
\}

#### receipt.images

\{
  `height`: `number`;
  `length`: `number`;
  `mime`: `"image/webp"`;
  `offset`: `number`;
  `sha256`: `string`;
  `view`: `"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"` \| `"thumb"`;
  `width`: `number`;
\}[] = `...`

#### receipt.irHash

`string` = `Sha256Hex`

#### receipt.leaseToken

`string` = `...`

#### receipt.purpose

`"model_render"` \| `"authoring_preview"` = `ClayRenderClientPurpose`

#### receipt.rendererVersion

`string` = `...`

#### receipt.renderKey

`string` \| `null` = `...`

#### receipt.renderMs?

`number` = `...`

客户端渲染+编码耗时（毫秒；审计/指标，不参与内容哈希）。

#### receipt.taskId

`string` = `Uuid`

#### receipt.viewSetVersion

`string` = `...`

#### task

[`ClayRenderTaskRow`](../interfaces/ClayRenderTaskRow.md)

## Returns

readonly [`ClientUploadAssetPlan`](../interfaces/ClientUploadAssetPlan.md)[]

通过时按回执顺序的落盘清单。

## Throws

`CLAY_RENDER_UPLOAD_INVALID`（含具体失败项）。
