# Class: ModelLibraryWorkbenchService

工作台命令/查询服务。

## Constructors

### Constructor

```ts
new ModelLibraryWorkbenchService(deps: ModelLibraryServiceDeps): ModelLibraryWorkbenchService;
```

#### Parameters

##### deps

[`ModelLibraryServiceDeps`](../interfaces/ModelLibraryServiceDeps.md)

事务、端口与时钟。

#### Returns

`ModelLibraryWorkbenchService`

## Methods

### addTargetToBatch()

```ts
addTargetToBatch(
   context: CommandContext, 
   batchId: string, 
   input: {
  modelId: string;
  targetId: string;
}
): Promise<{
  createdAt: string;
  createdBy: string | null;
  id: string;
  name: string;
  status: "done" | "running" | "failed" | "cancelled" | "open";
  updatedAt: string;
}>;
```

把 target 加入批次（重复加入 no-op）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### batchId

`string`

批次 id。

##### input

模型与 target。

###### modelId

`string` = `Id`

target 所属模型 id。

###### targetId

`string` = `Id`

target id。

#### Returns

`Promise`\<\{
  `createdAt`: `string`;
  `createdBy`: `string` \| `null`;
  `id`: `string`;
  `name`: `string`;
  `status`: `"done"` \| `"running"` \| `"failed"` \| `"cancelled"` \| `"open"`;
  `updatedAt`: `string`;
\}\>

更新后的批次视图。

***

### cancelBatch()

```ts
cancelBatch(context: CommandContext, batchId: string): Promise<{
  createdAt: string;
  createdBy: string | null;
  id: string;
  name: string;
  status: "done" | "running" | "failed" | "cancelled" | "open";
  updatedAt: string;
}>;
```

取消批次：queued target 置 cancelled、running target 请求取消、批次置 cancelled。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### batchId

`string`

批次 id。

#### Returns

`Promise`\<\{
  `createdAt`: `string`;
  `createdBy`: `string` \| `null`;
  `id`: `string`;
  `name`: `string`;
  `status`: `"done"` \| `"running"` \| `"failed"` \| `"cancelled"` \| `"open"`;
  `updatedAt`: `string`;
\}\>

取消后的批次视图。

***

### cancelRun()

```ts
cancelRun(
   context: CommandContext, 
   runId: string, 
   modelIdHint?: string
): Promise<{
  cancelRequested: boolean;
  createdAt: string;
  errorCode?: string;
  errorSummary?: string;
  evaluation?: Record<string, unknown>;
  finishedAt: string | null;
  id: string;
  modelId: string;
  previewRefs?: string[];
  stage?: string;
  startedAt: string | null;
  status: "queued" | "running" | "failed" | "succeeded" | "cancelled";
  targetId: string;
  waitingReason?: string;
}>;
```

取消 run：queued 直接取消；running 登记取消请求并调内容链端口；终态 409。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### runId

`string`

run id。

##### modelIdHint?

`string`

模型 id（可选；缺省时由 run 反查，供 `POST /models/runs/:runId/cancel` 复用）。

#### Returns

`Promise`\<\{
  `cancelRequested`: `boolean`;
  `createdAt`: `string`;
  `errorCode?`: `string`;
  `errorSummary?`: `string`;
  `evaluation?`: `Record`\<`string`, `unknown`\>;
  `finishedAt`: `string` \| `null`;
  `id`: `string`;
  `modelId`: `string`;
  `previewRefs?`: `string`[];
  `stage?`: `string`;
  `startedAt`: `string` \| `null`;
  `status`: `"queued"` \| `"running"` \| `"failed"` \| `"succeeded"` \| `"cancelled"`;
  `targetId`: `string`;
  `waitingReason?`: `string`;
\}\>

取消后的 run 视图。

***

### cancelTarget()

```ts
cancelTarget(
   context: CommandContext, 
   modelId: string, 
   targetId: string
): Promise<{
  batchId: string | null;
  createdAt: string;
  createdBy: string | null;
  id: string;
  itemId: string | null;
  modelId: string;
  spec: Record<string, unknown>;
  status: "done" | "queued" | "running" | "failed" | "cancelled" | "review_pending";
  updatedAt: string;
}>;
```

取消 queued target（已启动返回 409；重复取消 no-op）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### modelId

`string`

模型 id。

##### targetId

`string`

target id。

#### Returns

`Promise`\<\{
  `batchId`: `string` \| `null`;
  `createdAt`: `string`;
  `createdBy`: `string` \| `null`;
  `id`: `string`;
  `itemId`: `string` \| `null`;
  `modelId`: `string`;
  `spec`: `Record`\<`string`, `unknown`\>;
  `status`: `"done"` \| `"queued"` \| `"running"` \| `"failed"` \| `"cancelled"` \| `"review_pending"`;
  `updatedAt`: `string`;
\}\>

取消后的 target 视图。

***

### continueRun()

```ts
continueRun(
   context: CommandContext, 
   runId: string, 
   feedback: string
): Promise<void>;
```

继续执行中的 run（仅内容链端口报告等待补充要求时可用）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### runId

`string`

run id。

##### feedback

`string`

用户补充反馈。

#### Returns

`Promise`\<`void`\>

***

### createBatch()

```ts
createBatch(context: CommandContext, input: {
  name: string;
}): Promise<{
  createdAt: string;
  createdBy: string | null;
  id: string;
  name: string;
  status: "done" | "running" | "failed" | "cancelled" | "open";
  updatedAt: string;
}>;
```

创建批次（`open`；管理员或家庭写成员）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### input

创建请求。

###### name

`string` = `...`

批次名（1–80 字符）。

#### Returns

`Promise`\<\{
  `createdAt`: `string`;
  `createdBy`: `string` \| `null`;
  `id`: `string`;
  `name`: `string`;
  `status`: `"done"` \| `"running"` \| `"failed"` \| `"cancelled"` \| `"open"`;
  `updatedAt`: `string`;
\}\>

批次视图。

***

### createTarget()

```ts
createTarget(
   context: CommandContext, 
   modelId: string, 
   input: {
  batchId?: string;
  itemId?: string;
  spec: Record<string, unknown>;
}
): Promise<{
  batchId: string | null;
  createdAt: string;
  createdBy: string | null;
  id: string;
  itemId: string | null;
  modelId: string;
  spec: Record<string, unknown>;
  status: "done" | "queued" | "running" | "failed" | "cancelled" | "review_pending";
  updatedAt: string;
}>;
```

创建 target（`queued`；同一模型已有未终结 target 时 409）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### modelId

`string`

模型 id。

##### input

创建请求。

###### batchId?

`string` = `...`

所属批次（可选；加入批次要求可管理该批次内全部模型）。

###### itemId?

`string` = `...`

生成上下文物品（可选；不是绑定）。

###### spec

`Record`\<`string`, `unknown`\> = `...`

生产规格对象（内容链定义）。

#### Returns

`Promise`\<\{
  `batchId`: `string` \| `null`;
  `createdAt`: `string`;
  `createdBy`: `string` \| `null`;
  `id`: `string`;
  `itemId`: `string` \| `null`;
  `modelId`: `string`;
  `spec`: `Record`\<`string`, `unknown`\>;
  `status`: `"done"` \| `"queued"` \| `"running"` \| `"failed"` \| `"cancelled"` \| `"review_pending"`;
  `updatedAt`: `string`;
\}\>

target 视图。

***

### getBatch()

```ts
getBatch(context: CommandContext, batchId: string): Promise<{
  createdAt: string;
  createdBy: string | null;
  id: string;
  name: string;
  status: "done" | "running" | "failed" | "cancelled" | "open";
  targets: {
     batchId: string | null;
     createdAt: string;
     createdBy: string | null;
     id: string;
     itemId: string | null;
     modelId: string;
     spec: Record<string, unknown>;
     status: "done" | "queued" | "running" | "failed" | "cancelled" | "review_pending";
     updatedAt: string;
  }[];
  updatedAt: string;
}>;
```

批次详情（含批次内全部模型的可管理校验）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### batchId

`string`

批次 id。

#### Returns

`Promise`\<\{
  `createdAt`: `string`;
  `createdBy`: `string` \| `null`;
  `id`: `string`;
  `name`: `string`;
  `status`: `"done"` \| `"running"` \| `"failed"` \| `"cancelled"` \| `"open"`;
  `targets`: \{
     `batchId`: `string` \| `null`;
     `createdAt`: `string`;
     `createdBy`: `string` \| `null`;
     `id`: `string`;
     `itemId`: `string` \| `null`;
     `modelId`: `string`;
     `spec`: `Record`\<`string`, `unknown`\>;
     `status`: `"done"` \| `"queued"` \| `"running"` \| `"failed"` \| `"cancelled"` \| `"review_pending"`;
     `updatedAt`: `string`;
  \}[];
  `updatedAt`: `string`;
\}\>

批次视图。

***

### getRun()

```ts
getRun(context: CommandContext, runId: string): Promise<{
  cancelRequested: boolean;
  createdAt: string;
  errorCode?: string;
  errorSummary?: string;
  evaluation?: Record<string, unknown>;
  finishedAt: string | null;
  id: string;
  modelId: string;
  previewRefs?: string[];
  stage?: string;
  startedAt: string | null;
  status: "queued" | "running" | "failed" | "succeeded" | "cancelled";
  targetId: string;
  waitingReason?: string;
}>;
```

读取 run 视图（管理者；合并内容链只读执行视图，端口不可用时不阻塞状态字段）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### runId

`string`

run id。

#### Returns

`Promise`\<\{
  `cancelRequested`: `boolean`;
  `createdAt`: `string`;
  `errorCode?`: `string`;
  `errorSummary?`: `string`;
  `evaluation?`: `Record`\<`string`, `unknown`\>;
  `finishedAt`: `string` \| `null`;
  `id`: `string`;
  `modelId`: `string`;
  `previewRefs?`: `string`[];
  `stage?`: `string`;
  `startedAt`: `string` \| `null`;
  `status`: `"queued"` \| `"running"` \| `"failed"` \| `"succeeded"` \| `"cancelled"`;
  `targetId`: `string`;
  `waitingReason?`: `string`;
\}\>

run 视图。

***

### listBatches()

```ts
listBatches(context: CommandContext, query: {
  cursor:   | {
     id: string;
     updatedAt: Date;
   }
     | null;
  limit: number;
  modelId: string | null;
}): Promise<{
  hasMore: boolean;
  items: {
     createdAt: string;
     createdBy: string | null;
     id: string;
     name: string;
     status: "done" | "running" | "failed" | "cancelled" | "open";
     updatedAt: string;
  }[];
  nextCursor: string | null;
  total?: number;
}>;
```

批次列表（仅返回执行者可管理模型相关的批次）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### query

查询参数。

###### cursor

  \| \{
  `id`: `string`;
  `updatedAt`: `Date`;
\}
  \| `null`

###### limit

`number`

###### modelId

`string` \| `null`

#### Returns

`Promise`\<\{
  `hasMore`: `boolean`;
  `items`: \{
     `createdAt`: `string`;
     `createdBy`: `string` \| `null`;
     `id`: `string`;
     `name`: `string`;
     `status`: `"done"` \| `"running"` \| `"failed"` \| `"cancelled"` \| `"open"`;
     `updatedAt`: `string`;
  \}[];
  `nextCursor`: `string` \| `null`;
  `total?`: `number`;
\}\>

批次分页响应。

***

### listModelTargets()

```ts
listModelTargets(
   context: CommandContext, 
   modelId: string, 
   query: {
  cursor:   | {
     createdAt: Date;
     id: string;
   }
     | null;
  limit: number;
  status:   | "done"
     | "queued"
     | "running"
     | "failed"
     | "cancelled"
     | "review_pending"
     | null;
}
): Promise<{
  hasMore: boolean;
  items: {
     batchId: string | null;
     createdAt: string;
     createdBy: string | null;
     id: string;
     itemId: string | null;
     modelId: string;
     spec: Record<string, unknown>;
     status: "done" | "queued" | "running" | "failed" | "cancelled" | "review_pending";
     updatedAt: string;
  }[];
  nextCursor: string | null;
  total?: number;
}>;
```

读取模型 target 列表（仅管理者）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### modelId

`string`

模型 id。

##### query

查询参数。

###### cursor

  \| \{
  `createdAt`: `Date`;
  `id`: `string`;
\}
  \| `null`

###### limit

`number`

###### status

  \| `"done"`
  \| `"queued"`
  \| `"running"`
  \| `"failed"`
  \| `"cancelled"`
  \| `"review_pending"`
  \| `null`

#### Returns

`Promise`\<\{
  `hasMore`: `boolean`;
  `items`: \{
     `batchId`: `string` \| `null`;
     `createdAt`: `string`;
     `createdBy`: `string` \| `null`;
     `id`: `string`;
     `itemId`: `string` \| `null`;
     `modelId`: `string`;
     `spec`: `Record`\<`string`, `unknown`\>;
     `status`: `"done"` \| `"queued"` \| `"running"` \| `"failed"` \| `"cancelled"` \| `"review_pending"`;
     `updatedAt`: `string`;
  \}[];
  `nextCursor`: `string` \| `null`;
  `total?`: `number`;
\}\>

target 分页响应。

***

### listWorkbench()

```ts
listWorkbench(context: CommandContext, query: {
  cursor:   | {
     id: string;
     updatedAt: Date;
   }
     | null;
  limit: number;
  scope: "family" | "system" | null;
  status: "draft" | "published" | null;
}): Promise<{
  hasMore: boolean;
  items: {
     activeRun:   | {
        cancelRequested: boolean;
        id: string;
        status: "queued" | "running";
      }
        | null;
     category: string | null;
     currentRevision:   | {
        contentDigest: string;
        publishedAt: string;
        runtimeProfile: string;
      }
        | null;
     id: string;
     latestTarget:   | {
        id: string;
        status: "done" | "queued" | "running" | "failed" | "cancelled" | "review_pending";
        updatedAt: string;
      }
        | null;
     manageable: boolean;
     name: string;
     pendingReviewCount: number;
     scope: "family" | "system";
     status: "draft" | "published";
     tags: string[];
     updatedAt: string;
     version: number;
  }[];
  nextCursor: string | null;
  total?: number;
}>;
```

工作台模型列表（管理员 system + 本家庭；家庭写成员本家庭；viewer 403）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### query

查询参数。

###### cursor

  \| \{
  `id`: `string`;
  `updatedAt`: `Date`;
\}
  \| `null`

###### limit

`number`

###### scope

`"family"` \| `"system"` \| `null`

###### status

`"draft"` \| `"published"` \| `null`

#### Returns

`Promise`\<\{
  `hasMore`: `boolean`;
  `items`: \{
     `activeRun`:   \| \{
        `cancelRequested`: `boolean`;
        `id`: `string`;
        `status`: `"queued"` \| `"running"`;
      \}
        \| `null`;
     `category`: `string` \| `null`;
     `currentRevision`:   \| \{
        `contentDigest`: `string`;
        `publishedAt`: `string`;
        `runtimeProfile`: `string`;
      \}
        \| `null`;
     `id`: `string`;
     `latestTarget`:   \| \{
        `id`: `string`;
        `status`: `"done"` \| `"queued"` \| `"running"` \| `"failed"` \| `"cancelled"` \| `"review_pending"`;
        `updatedAt`: `string`;
      \}
        \| `null`;
     `manageable`: `boolean`;
     `name`: `string`;
     `pendingReviewCount`: `number`;
     `scope`: `"family"` \| `"system"`;
     `status`: `"draft"` \| `"published"`;
     `tags`: `string`[];
     `updatedAt`: `string`;
     `version`: `number`;
  \}[];
  `nextCursor`: `string` \| `null`;
  `total?`: `number`;
\}\>

工作台分页响应。

#### Throws

import('./errors.js').ModelLibraryError 403。

***

### retryCheck()

```ts
retryCheck(context: CommandContext, runId: string): Promise<void>;
```

重试 run 内缺失的检查（仅内容链端口报告检查未完成时可用）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### runId

`string`

run id。

#### Returns

`Promise`\<`void`\>

***

### startRun()

```ts
startRun(
   context: CommandContext, 
   modelId: string, 
   targetId: string
): Promise<{
  runId: string;
}>;
```

启动 run（插入 `queued` run → target `running` → 内容链端口入队；同事务）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### modelId

`string`

模型 id。

##### targetId

`string`

target id。

#### Returns

`Promise`\<\{
  `runId`: `string`;
\}\>

新建 run id。

#### Throws

import('./errors.js').ModelLibraryError 404/409/503。
