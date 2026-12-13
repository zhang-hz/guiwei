# Class: JobsAdminService

任务管理服务。

## Constructors

### Constructor

```ts
new JobsAdminService(options: JobsAdminServiceOptions): JobsAdminService;
```

#### Parameters

##### options

[`JobsAdminServiceOptions`](../interfaces/JobsAdminServiceOptions.md)

事务与任务服务。

#### Returns

`JobsAdminService`

## Methods

### cancel()

```ts
cancel(familyId: string, jobId: string): Promise<{
  attempts: number;
  cancelRequestedAt: string | null;
  createdAt: string;
  error:   | {
     code: string;
     message: string;
     stage: string | null;
   }
     | null;
  finishedAt: string | null;
  id: string;
  maxAttempts: number;
  message: string | null;
  progress: number;
  result: Record<string, unknown> | null;
  runId: string | null;
  runStatus:   | "done"
     | "queued"
     | "running"
     | "waiting_human"
     | "failed"
     | "canceled"
     | null;
  stage: string | null;
  status: "done" | "dead" | "queued" | "running" | "canceled";
  type:   | "media.thumbnail"
     | "media.gc"
     | "model.generate"
     | "model.render"
     | "model.review"
     | "model.publish"
     | "model.continue"
     | "model.batch"
     | "clay.generate"
     | "clay.render"
     | "clay.review"
     | "clay.publish"
     | "clay.continue"
     | "clay.recompile"
     | "clay.batch"
     | "search.index.item"
     | "search.reindex.family"
     | "ai.storage_advice"
     | "ai.memory.aggregate"
     | "export.family"
     | "notify.reminder.scan"
     | "ops.cleanup";
  updatedAt: string;
  waitingHuman: boolean;
  waitingReason:   | "family_preview"
     | "human_approval"
     | "sampling_review"
     | "model_action"
     | null;
}>;
```

取消任务（委托既有取消语义：queued 立即、running 登记请求、waiting_human 可在检查点取消）。

#### Parameters

##### familyId

`string`

家庭 id。

##### jobId

`string`

任务 id。

#### Returns

`Promise`\<\{
  `attempts`: `number`;
  `cancelRequestedAt`: `string` \| `null`;
  `createdAt`: `string`;
  `error`:   \| \{
     `code`: `string`;
     `message`: `string`;
     `stage`: `string` \| `null`;
   \}
     \| `null`;
  `finishedAt`: `string` \| `null`;
  `id`: `string`;
  `maxAttempts`: `number`;
  `message`: `string` \| `null`;
  `progress`: `number`;
  `result`: `Record`\<`string`, `unknown`\> \| `null`;
  `runId`: `string` \| `null`;
  `runStatus`:   \| `"done"`
     \| `"queued"`
     \| `"running"`
     \| `"waiting_human"`
     \| `"failed"`
     \| `"canceled"`
     \| `null`;
  `stage`: `string` \| `null`;
  `status`: `"done"` \| `"dead"` \| `"queued"` \| `"running"` \| `"canceled"`;
  `type`:   \| `"media.thumbnail"`
     \| `"media.gc"`
     \| `"model.generate"`
     \| `"model.render"`
     \| `"model.review"`
     \| `"model.publish"`
     \| `"model.continue"`
     \| `"model.batch"`
     \| `"clay.generate"`
     \| `"clay.render"`
     \| `"clay.review"`
     \| `"clay.publish"`
     \| `"clay.continue"`
     \| `"clay.recompile"`
     \| `"clay.batch"`
     \| `"search.index.item"`
     \| `"search.reindex.family"`
     \| `"ai.storage_advice"`
     \| `"ai.memory.aggregate"`
     \| `"export.family"`
     \| `"notify.reminder.scan"`
     \| `"ops.cleanup"`;
  `updatedAt`: `string`;
  `waitingHuman`: `boolean`;
  `waitingReason`:   \| `"family_preview"`
     \| `"human_approval"`
     \| `"sampling_review"`
     \| `"model_action"`
     \| `null`;
\}\>

任务 DTO（取消后状态）。

***

### get()

```ts
get(familyId: string, jobId: string): Promise<{
  attempts: number;
  cancelRequestedAt: string | null;
  createdAt: string;
  error:   | {
     code: string;
     message: string;
     stage: string | null;
   }
     | null;
  finishedAt: string | null;
  id: string;
  maxAttempts: number;
  message: string | null;
  progress: number;
  result: Record<string, unknown> | null;
  runId: string | null;
  runStatus:   | "done"
     | "queued"
     | "running"
     | "waiting_human"
     | "failed"
     | "canceled"
     | null;
  stage: string | null;
  status: "done" | "dead" | "queued" | "running" | "canceled";
  type:   | "media.thumbnail"
     | "media.gc"
     | "model.generate"
     | "model.render"
     | "model.review"
     | "model.publish"
     | "model.continue"
     | "model.batch"
     | "clay.generate"
     | "clay.render"
     | "clay.review"
     | "clay.publish"
     | "clay.continue"
     | "clay.recompile"
     | "clay.batch"
     | "search.index.item"
     | "search.reindex.family"
     | "ai.storage_advice"
     | "ai.memory.aggregate"
     | "export.family"
     | "notify.reminder.scan"
     | "ops.cleanup";
  updatedAt: string;
  waitingHuman: boolean;
  waitingReason:   | "family_preview"
     | "human_approval"
     | "sampling_review"
     | "model_action"
     | null;
}>;
```

任务详情（家庭内）。

#### Parameters

##### familyId

`string`

家庭 id。

##### jobId

`string`

任务 id。

#### Returns

`Promise`\<\{
  `attempts`: `number`;
  `cancelRequestedAt`: `string` \| `null`;
  `createdAt`: `string`;
  `error`:   \| \{
     `code`: `string`;
     `message`: `string`;
     `stage`: `string` \| `null`;
   \}
     \| `null`;
  `finishedAt`: `string` \| `null`;
  `id`: `string`;
  `maxAttempts`: `number`;
  `message`: `string` \| `null`;
  `progress`: `number`;
  `result`: `Record`\<`string`, `unknown`\> \| `null`;
  `runId`: `string` \| `null`;
  `runStatus`:   \| `"done"`
     \| `"queued"`
     \| `"running"`
     \| `"waiting_human"`
     \| `"failed"`
     \| `"canceled"`
     \| `null`;
  `stage`: `string` \| `null`;
  `status`: `"done"` \| `"dead"` \| `"queued"` \| `"running"` \| `"canceled"`;
  `type`:   \| `"media.thumbnail"`
     \| `"media.gc"`
     \| `"model.generate"`
     \| `"model.render"`
     \| `"model.review"`
     \| `"model.publish"`
     \| `"model.continue"`
     \| `"model.batch"`
     \| `"clay.generate"`
     \| `"clay.render"`
     \| `"clay.review"`
     \| `"clay.publish"`
     \| `"clay.continue"`
     \| `"clay.recompile"`
     \| `"clay.batch"`
     \| `"search.index.item"`
     \| `"search.reindex.family"`
     \| `"ai.storage_advice"`
     \| `"ai.memory.aggregate"`
     \| `"export.family"`
     \| `"notify.reminder.scan"`
     \| `"ops.cleanup"`;
  `updatedAt`: `string`;
  `waitingHuman`: `boolean`;
  `waitingReason`:   \| `"family_preview"`
     \| `"human_approval"`
     \| `"sampling_review"`
     \| `"model_action"`
     \| `null`;
\}\>

共享 `Job` DTO。

#### Throws

import('./errors.js').AdminDomainError 不存在/跨家庭（404）。

***

### list()

```ts
list(familyId: string, query: AdminJobsQueryInput): Promise<{
  hasMore: boolean;
  items: {
     attempts: number;
     cancelRequestedAt: string | null;
     createdAt: string;
     error:   | {
        code: string;
        message: string;
        stage: string | null;
      }
        | null;
     finishedAt: string | null;
     id: string;
     maxAttempts: number;
     message: string | null;
     progress: number;
     result: Record<string, unknown> | null;
     runId: string | null;
     runStatus:   | "done"
        | "queued"
        | "running"
        | "waiting_human"
        | "failed"
        | "canceled"
        | null;
     stage: string | null;
     status: "done" | "dead" | "queued" | "running" | "canceled";
     type:   | "media.thumbnail"
        | "media.gc"
        | "model.generate"
        | "model.render"
        | "model.review"
        | "model.publish"
        | "model.continue"
        | "model.batch"
        | "clay.generate"
        | "clay.render"
        | "clay.review"
        | "clay.publish"
        | "clay.continue"
        | "clay.recompile"
        | "clay.batch"
        | "search.index.item"
        | "search.reindex.family"
        | "ai.storage_advice"
        | "ai.memory.aggregate"
        | "export.family"
        | "notify.reminder.scan"
        | "ops.cleanup";
     updatedAt: string;
     waitingHuman: boolean;
     waitingReason:   | "family_preview"
        | "human_approval"
        | "sampling_review"
        | "model_action"
        | null;
  }[];
  nextCursor: string | null;
  total?: number;
}>;
```

任务列表（家庭内、游标分页）。

#### Parameters

##### familyId

`string`

家庭 id。

##### query

[`AdminJobsQueryInput`](../interfaces/AdminJobsQueryInput.md)

状态/类型/前缀筛选与游标。

#### Returns

`Promise`\<\{
  `hasMore`: `boolean`;
  `items`: \{
     `attempts`: `number`;
     `cancelRequestedAt`: `string` \| `null`;
     `createdAt`: `string`;
     `error`:   \| \{
        `code`: `string`;
        `message`: `string`;
        `stage`: `string` \| `null`;
      \}
        \| `null`;
     `finishedAt`: `string` \| `null`;
     `id`: `string`;
     `maxAttempts`: `number`;
     `message`: `string` \| `null`;
     `progress`: `number`;
     `result`: `Record`\<`string`, `unknown`\> \| `null`;
     `runId`: `string` \| `null`;
     `runStatus`:   \| `"done"`
        \| `"queued"`
        \| `"running"`
        \| `"waiting_human"`
        \| `"failed"`
        \| `"canceled"`
        \| `null`;
     `stage`: `string` \| `null`;
     `status`: `"done"` \| `"dead"` \| `"queued"` \| `"running"` \| `"canceled"`;
     `type`:   \| `"media.thumbnail"`
        \| `"media.gc"`
        \| `"model.generate"`
        \| `"model.render"`
        \| `"model.review"`
        \| `"model.publish"`
        \| `"model.continue"`
        \| `"model.batch"`
        \| `"clay.generate"`
        \| `"clay.render"`
        \| `"clay.review"`
        \| `"clay.publish"`
        \| `"clay.continue"`
        \| `"clay.recompile"`
        \| `"clay.batch"`
        \| `"search.index.item"`
        \| `"search.reindex.family"`
        \| `"ai.storage_advice"`
        \| `"ai.memory.aggregate"`
        \| `"export.family"`
        \| `"notify.reminder.scan"`
        \| `"ops.cleanup"`;
     `updatedAt`: `string`;
     `waitingHuman`: `boolean`;
     `waitingReason`:   \| `"family_preview"`
        \| `"human_approval"`
        \| `"sampling_review"`
        \| `"model_action"`
        \| `null`;
  \}[];
  `nextCursor`: `string` \| `null`;
  `total?`: `number`;
\}\>

契约 `AdminJobsResponse`。

#### Throws

import('./errors.js').AdminDomainError 游标非法（400）。

***

### retry()

```ts
retry(input: {
  actorUserId: string | null;
  familyId: string;
  jobId: string;
  requestId: string | null;
}): Promise<{
  attempts: number;
  cancelRequestedAt: string | null;
  createdAt: string;
  error:   | {
     code: string;
     message: string;
     stage: string | null;
   }
     | null;
  finishedAt: string | null;
  id: string;
  maxAttempts: number;
  message: string | null;
  progress: number;
  result: Record<string, unknown> | null;
  runId: string | null;
  runStatus:   | "done"
     | "queued"
     | "running"
     | "waiting_human"
     | "failed"
     | "canceled"
     | null;
  stage: string | null;
  status: "done" | "dead" | "queued" | "running" | "canceled";
  type:   | "media.thumbnail"
     | "media.gc"
     | "model.generate"
     | "model.render"
     | "model.review"
     | "model.publish"
     | "model.continue"
     | "model.batch"
     | "clay.generate"
     | "clay.render"
     | "clay.review"
     | "clay.publish"
     | "clay.continue"
     | "clay.recompile"
     | "clay.batch"
     | "search.index.item"
     | "search.reindex.family"
     | "ai.storage_advice"
     | "ai.memory.aggregate"
     | "export.family"
     | "notify.reminder.scan"
     | "ops.cleanup";
  updatedAt: string;
  waitingHuman: boolean;
  waitingReason:   | "family_preview"
     | "human_approval"
     | "sampling_review"
     | "model_action"
     | null;
}>;
```

重试死信任务（`dead → queued`，幂等：重复重试已非 dead 返回 409）。

#### Parameters

##### input

家庭、任务、操作者与请求 id。

###### actorUserId

`string` \| `null`

###### familyId

`string`

###### jobId

`string`

###### requestId

`string` \| `null`

#### Returns

`Promise`\<\{
  `attempts`: `number`;
  `cancelRequestedAt`: `string` \| `null`;
  `createdAt`: `string`;
  `error`:   \| \{
     `code`: `string`;
     `message`: `string`;
     `stage`: `string` \| `null`;
   \}
     \| `null`;
  `finishedAt`: `string` \| `null`;
  `id`: `string`;
  `maxAttempts`: `number`;
  `message`: `string` \| `null`;
  `progress`: `number`;
  `result`: `Record`\<`string`, `unknown`\> \| `null`;
  `runId`: `string` \| `null`;
  `runStatus`:   \| `"done"`
     \| `"queued"`
     \| `"running"`
     \| `"waiting_human"`
     \| `"failed"`
     \| `"canceled"`
     \| `null`;
  `stage`: `string` \| `null`;
  `status`: `"done"` \| `"dead"` \| `"queued"` \| `"running"` \| `"canceled"`;
  `type`:   \| `"media.thumbnail"`
     \| `"media.gc"`
     \| `"model.generate"`
     \| `"model.render"`
     \| `"model.review"`
     \| `"model.publish"`
     \| `"model.continue"`
     \| `"model.batch"`
     \| `"clay.generate"`
     \| `"clay.render"`
     \| `"clay.review"`
     \| `"clay.publish"`
     \| `"clay.continue"`
     \| `"clay.recompile"`
     \| `"clay.batch"`
     \| `"search.index.item"`
     \| `"search.reindex.family"`
     \| `"ai.storage_advice"`
     \| `"ai.memory.aggregate"`
     \| `"export.family"`
     \| `"notify.reminder.scan"`
     \| `"ops.cleanup"`;
  `updatedAt`: `string`;
  `waitingHuman`: `boolean`;
  `waitingReason`:   \| `"family_preview"`
     \| `"human_approval"`
     \| `"sampling_review"`
     \| `"model_action"`
     \| `null`;
\}\>

重试后的任务 DTO。

#### Throws

import('./errors.js').AdminDomainError 不存在（404）或状态不允许（409）。
