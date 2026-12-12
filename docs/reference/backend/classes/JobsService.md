# Class: JobsService

任务服务实现。

## Constructors

### Constructor

```ts
new JobsService(options: JobsServiceOptions): JobsService;
```

#### Parameters

##### options

[`JobsServiceOptions`](../interfaces/JobsServiceOptions.md)

连接池、UoW、日志、时钟/随机源与终态观察者。

#### Returns

`JobsService`

## Methods

### cancel()

```ts
cancel(jobId: string, familyId: string): Promise<CancelJobResult>;
```

取消任务（API 入口）。

#### Parameters

##### jobId

`string`

任务 ID。

##### familyId

`string`

当前家庭（跨家庭按不存在处理）。

#### Returns

`Promise`\<[`CancelJobResult`](../interfaces/CancelJobResult.md)\>

取消结果与最新 DTO。

#### Throws

JobDomainError 任务不存在/不可取消。

***

### claim()

```ts
claim(): Promise<ClaimedJob | null>;
```

领取下一个可执行任务。

#### Returns

`Promise`\<[`ClaimedJob`](../interfaces/ClaimedJob.md) \| `null`\>

任务快照；队列为空时 null。

***

### complete()

```ts
complete(jobId: string, result: void | JobHandlerResult): Promise<JobRow | null>;
```

任务完成结算。

#### Parameters

##### jobId

`string`

任务 ID。

##### result

`void` \| [`JobHandlerResult`](../interfaces/JobHandlerResult.md)

handler 返回结果。

#### Returns

`Promise`\<[`JobRow`](../interfaces/JobRow.md) \| `null`\>

更新后的任务行；任务不在 running 时 null。

***

### enqueue()

```ts
enqueue(tx: SystemTx, input: EnqueueJobInput): Promise<JobRow>;
```

入队任务（必须在调用方事务内）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统作用域事务；与业务写/生产 Run 同事务提交。

##### input

[`EnqueueJobInput`](../interfaces/EnqueueJobInput.md)

入队参数。

#### Returns

`Promise`\<[`JobRow`](../interfaces/JobRow.md)\>

新建或已存在的活跃任务行。

***

### fail()

```ts
fail(jobId: string, error: JobErrorInfo): Promise<FailJobResult | null>;
```

任务失败结算（重试或死信）。

#### Parameters

##### jobId

`string`

任务 ID。

##### error

[`JobErrorInfo`](../interfaces/JobErrorInfo.md)

结构化错误。

#### Returns

`Promise`\<[`FailJobResult`](../interfaces/FailJobResult.md) \| `null`\>

结算结果；任务不在 running 时 null。

***

### getJobDetail()

```ts
getJobDetail(jobId: string, familyId: string | null): Promise<JobDetailRow | null>;
```

读取任务详情（带家庭可见性过滤）。

#### Parameters

##### jobId

`string`

任务 ID。

##### familyId

`string` \| `null`

当前家庭；null 表示系统上下文（不过滤家庭，仅离线运维使用）。

#### Returns

`Promise`\<[`JobDetailRow`](../interfaces/JobDetailRow.md) \| `null`\>

详情行；不存在或跨家庭时 null（API 映射 404）。

***

### getJobDto()

```ts
getJobDto(jobId: string, familyId: string | null): Promise<JobDto | null>;
```

读取任务 DTO（API 使用）。

#### Parameters

##### jobId

`string`

任务 ID。

##### familyId

`string` \| `null`

当前家庭。

#### Returns

`Promise`\<[`JobDto`](../interfaces/JobDto.md) \| `null`\>

DTO；不存在或跨家庭时 null。

***

### getRow()

```ts
getRow(jobId: string): Promise<JobRow | null>;
```

读取任务行（内部/运维使用，不含家庭过滤）。

#### Parameters

##### jobId

`string`

任务 ID。

#### Returns

`Promise`\<[`JobRow`](../interfaces/JobRow.md) \| `null`\>

任务行；不存在时 null。

***

### isCancelRequested()

```ts
isCancelRequested(jobId: string): Promise<boolean>;
```

查询任务是否已登记取消请求（Worker 完成前检查点）。

#### Parameters

##### jobId

`string`

任务 ID。

#### Returns

`Promise`\<`boolean`\>

已请求取消返回 true。

***

### listEvents()

```ts
listEvents(jobId: string, afterSeq: number): Promise<JobEventRow[]>;
```

读取任务事件（SSE 续传）。

#### Parameters

##### jobId

`string`

任务 ID。

##### afterSeq

`number`

只返回大于该序号的事件。

#### Returns

`Promise`\<[`JobEventRow`](../interfaces/JobEventRow.md)[]\>

事件列表。

***

### progress()

```ts
progress(jobId: string, input: JobProgressInput): Promise<number>;
```

上报任务进度（同时执行取消检查点）。

#### Parameters

##### jobId

`string`

任务 ID。

##### input

[`JobProgressInput`](../interfaces/JobProgressInput.md)

阶段/进度/文案。

#### Returns

`Promise`\<`number`\>

新事件序号。

#### Throws

[JobCanceledSignal](JobCanceledSignal.md) 检测到取消请求时抛出，由 Worker 结算为 canceled。

***

### recover()

```ts
recover(): Promise<number>;
```

启动恢复：把遗留 running 任务放回 queued。

#### Returns

`Promise`\<`number`\>

恢复的任务数量。

***

### release()

```ts
release(jobId: string): Promise<boolean>;
```

释放运行中任务回队列（优雅停机/超时），attempts 不增加。

#### Parameters

##### jobId

`string`

任务 ID。

#### Returns

`Promise`\<`boolean`\>

是否释放成功。

***

### settleCanceled()

```ts
settleCanceled(jobId: string): Promise<boolean>;
```

Worker 检查点检测到取消后结算任务。

#### Parameters

##### jobId

`string`

任务 ID。

#### Returns

`Promise`\<`boolean`\>

是否成功置 canceled。
