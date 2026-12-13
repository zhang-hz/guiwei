# Function: taskResultImages()

```ts
function taskResultImages(result: {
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
}): readonly {
  fileId: string;
  height: number;
  sha256: string;
  view: "hero" | "front" | "right" | "back" | "left" | "thumb";
  width: number;
}[];
```

从任务结果收窄客户端产物（调用方需保证 state=validated）。

## Parameters

### result

#### error?

  \| \{
  `code`: `string`;
  `message`: `string`;
\}
  \| `null` = `...`

#### fallbackReason?

`string` \| `null` = `...`

服务端兜底原因（renderedBy=server 时）。

#### images?

\{
  `fileId`: `string`;
  `height`: `number`;
  `sha256`: `string`;
  `view`: `"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"` \| `"thumb"`;
  `width`: `number`;
\}[] = `...`

#### renderedBy?

`"client"` \| `"server"` = `...`

实际渲染来源（客户端优先；服务端兜底）。

#### rendererVersion?

`string` = `...`

客户端渲染器版本（来自 complete 回执并写入结果 manifest；服务端兜底或无结果时缺省）。

#### renderMs?

`number` = `...`

渲染耗时（客户端回执/服务端回执；毫秒）。

#### state

  \| `"queued"`
  \| `"failed"`
  \| `"canceled"`
  \| `"validated"`
  \| `"expired"`
  \| `"server_fallback"`
  \| `"claimed"` = `ClayRenderTaskState`

#### taskId

`string` = `Uuid`

#### updatedAtMs

`number` = `...`

#### viewSetVersion?

`string` = `...`

客户端视图集版本（来自 complete 回执并写入结果 manifest；服务端兜底或无结果时缺省）。

## Returns

readonly \{
  `fileId`: `string`;
  `height`: `number`;
  `sha256`: `string`;
  `view`: `"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"` \| `"thumb"`;
  `width`: `number`;
\}[]
