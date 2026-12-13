# Class: RenderTaskService

渲染任务服务。

## Constructors

### Constructor

```ts
new RenderTaskService(deps: RenderTaskServiceDeps): RenderTaskService;
```

#### Parameters

##### deps

[`RenderTaskServiceDeps`](../interfaces/RenderTaskServiceDeps.md)

租约依赖（配置/仓储/媒体）。

#### Returns

`RenderTaskService`

## Methods

### cancelForFallback()

```ts
cancelForFallback(executor: SqlExecutor, input: {
  reason: string;
  taskId: string;
}): Promise<boolean>;
```

服务端兜底前取消客户端在途任务（避免重复渲染/提交）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

##### input

任务 id 与原因。

###### reason

`string`

###### taskId

`string`

#### Returns

`Promise`\<`boolean`\>

是否已进入兜底终态。

***

### create()

```ts
create(executor: SqlExecutor, input: CreateRenderTaskInput): Promise<CreatedRenderTask>;
```

创建任务（无在线客户端/灰度关闭时 taskId=null，由调用方走服务端）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

##### input

[`CreateRenderTaskInput`](../interfaces/CreateRenderTaskInput.md)

家庭/模型/revision/IR/种类/截止时间。

#### Returns

`Promise`\<[`CreatedRenderTask`](../interfaces/CreatedRenderTask.md)\>

任务 id 与是否幂等复用。

***

### read()

```ts
read(executor: SqlExecutor, taskId: string): Promise<{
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

读取任务结果（诊断/幂等）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

##### taskId

`string`

#### Returns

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

***

### wait()

```ts
wait(executor: SqlExecutor, input: {
  pollMs?: number;
  taskId: string;
  timeoutMs: number;
}): Promise<{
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

等待任务终态（作者工具 30s / 最终五视图 120s；超时返回当前状态）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

##### input

任务 id 与等待上限。

###### pollMs?

`number`

###### taskId

`string`

###### timeoutMs

`number`

#### Returns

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

任务结果（可能仍为 queued/claimed/server_fallback）。

***

### waitOrFallback()

```ts
waitOrFallback(executor: SqlExecutor, input: {
  pollMs?: number;
  reason: string;
  taskId: string;
  timeoutMs: number;
}): Promise<{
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

等待超时后取消并返回结果（一个调用完成「等待 → 取消 → 读终态」）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

##### input

任务 id/等待上限/兜底原因。

###### pollMs?

`number`

###### reason

`string`

###### taskId

`string`

###### timeoutMs

`number`

#### Returns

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

终态结果；超时且无法取消时返回当前结果。
