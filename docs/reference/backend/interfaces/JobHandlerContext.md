# Interface: JobHandlerContext

任务 handler 上下文。

## Remarks

契约见 backend.md §7.4；`tx` 语义以 `withTransaction` 表达：每个副作用一个短事务，
避免跨阶段长事务；`progress` 在同一事务内更新 `jobs` 并追加 `job_events`。

## Properties

### job

```ts
readonly job: ClaimedJob;
```

领取到的任务快照。

***

### logger

```ts
readonly logger: AppLogger;
```

带 jobId 绑定的日志器。

***

### signal

```ts
readonly signal: AbortSignal;
```

超时/取消信号；handler 必须在检查点响应。

## Methods

### progress()

```ts
progress(input: JobProgressInput): Promise<void>;
```

上报进度；若任务已被取消则抛 [JobCanceledSignal](../classes/JobCanceledSignal.md)。

#### Parameters

##### input

[`JobProgressInput`](JobProgressInput.md)

#### Returns

`Promise`\<`void`\>

***

### withFamilyTransaction()

```ts
withFamilyTransaction<T>(familyId: string, work: (tx: Tx) => Promise<T>): Promise<T>;
```

打开家庭作用域短事务执行业务写（媒体派生资产等）。

#### Type Parameters

##### T

`T`

#### Parameters

##### familyId

`string`

##### work

(`tx`: [`Tx`](Tx.md)) => `Promise`\<`T`\>

#### Returns

`Promise`\<`T`\>

#### Remarks

familyId 必须等于任务所属家庭；系统任务（family_id = NULL）不可用，必须改用
[withSystemFamilyTransaction](#withsystemfamilytransaction)（显式声明系统任务需要按家庭 fan-out）。
家庭作用域使用 owner 成员快照（worker 无登录用户上下文）。

#### Throws

[JobExecutionError](../classes/JobExecutionError.md) 跨家庭（JOB_FAMILY_CROSS_ACCESS）或系统任务（JOB_FAMILY_SCOPE_UNAVAILABLE）。

***

### withSystemFamilyTransaction()

```ts
withSystemFamilyTransaction<T>(familyId: string, work: (tx: Tx) => Promise<T>): Promise<T>;
```

系统任务按家庭 fan-out：为指定家庭打开家庭作用域短事务。

#### Type Parameters

##### T

`T`

#### Parameters

##### familyId

`string`

##### work

(`tx`: [`Tx`](Tx.md)) => `Promise`\<`T`\>

#### Returns

`Promise`\<`T`\>

#### Remarks

仅当任务本身是系统任务（`family_id = NULL`）时可用；家庭任务必须使用
[withFamilyTransaction](#withfamilytransaction)，防止系统任务上下文越权写其它家庭。作用域使用该家庭 owner
成员快照（worker 无登录用户上下文），审计可追溯到 owner。允许的 handler 应自行限制家庭集合
（如扫描任务只处理查询到的到期家庭）。

#### Throws

[JobExecutionError](../classes/JobExecutionError.md) 任务已绑定家庭（JOB_FAMILY_SCOPE_INVALID）、家庭不存在/已删除
或无 owner 成员（JOB_FAMILY_SCOPE_UNAVAILABLE）。

***

### withTransaction()

```ts
withTransaction<T>(work: (tx: SystemTx) => Promise<T>): Promise<T>;
```

打开一个系统作用域短事务执行副作用。

#### Type Parameters

##### T

`T`

#### Parameters

##### work

(`tx`: [`SystemTx`](SystemTx.md)) => `Promise`\<`T`\>

#### Returns

`Promise`\<`T`\>
