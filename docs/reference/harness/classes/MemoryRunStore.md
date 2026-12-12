# Class: MemoryRunStore

内存 Run 存储；同时暴露只读查询供断言。

## Implements

- [`RunStore`](../interfaces/RunStore.md)

## Constructors

### Constructor

```ts
new MemoryRunStore(): MemoryRunStore;
```

#### Returns

`MemoryRunStore`

## Methods

### appendStep()

```ts
appendStep(step: RunStepRecord): Promise<void>;
```

追加步骤。

#### Parameters

##### step

[`RunStepRecord`](../interfaces/RunStepRecord.md)

#### Returns

`Promise`\<`void`\>

#### Implementation of

[`RunStore`](../interfaces/RunStore.md).[`appendStep`](../interfaces/RunStore.md#appendstep)

***

### createRun()

```ts
createRun(record: RunRecordInput): Promise<void>;
```

创建 Run 记录。

#### Parameters

##### record

[`RunRecordInput`](../interfaces/RunRecordInput.md)

#### Returns

`Promise`\<`void`\>

#### Implementation of

[`RunStore`](../interfaces/RunStore.md).[`createRun`](../interfaces/RunStore.md#createrun)

***

### getPatchHistory()

```ts
getPatchHistory(runId: string): readonly RunRecordPatch[];
```

读取 Run 状态补丁历史。

#### Parameters

##### runId

`string`

#### Returns

readonly [`RunRecordPatch`](../interfaces/RunRecordPatch.md)[]

***

### getRun()

```ts
getRun(runId: string): RunRecordInput | undefined;
```

读取 Run 创建记录；未创建返回 `undefined`。

#### Parameters

##### runId

`string`

#### Returns

[`RunRecordInput`](../interfaces/RunRecordInput.md) \| `undefined`

***

### getSteps()

```ts
getSteps(runId: string): readonly RunStepRecord[];
```

读取 Run 步骤。

#### Parameters

##### runId

`string`

#### Returns

readonly [`RunStepRecord`](../interfaces/RunStepRecord.md)[]

***

### loadCheckpoint()

```ts
loadCheckpoint(runId: string): Promise<RunCheckpoint | null>;
```

读取检查点。

#### Parameters

##### runId

`string`

#### Returns

`Promise`\<[`RunCheckpoint`](../interfaces/RunCheckpoint.md) \| `null`\>

#### Implementation of

[`RunStore`](../interfaces/RunStore.md).[`loadCheckpoint`](../interfaces/RunStore.md#loadcheckpoint)

***

### loadRun()

```ts
loadRun(runId: string): Promise<RunStatusSnapshot | null>;
```

读取 Run 状态快照。

#### Parameters

##### runId

`string`

#### Returns

`Promise`\<[`RunStatusSnapshot`](../interfaces/RunStatusSnapshot.md) \| `null`\>

#### Implementation of

[`RunStore`](../interfaces/RunStore.md).[`loadRun`](../interfaces/RunStore.md#loadrun)

***

### peekCheckpoint()

```ts
peekCheckpoint(runId: string): RunCheckpoint | undefined;
```

读取检查点（同步版本，便于测试断言）。

#### Parameters

##### runId

`string`

#### Returns

[`RunCheckpoint`](../interfaces/RunCheckpoint.md) \| `undefined`

***

### saveCheckpoint()

```ts
saveCheckpoint(checkpoint: RunCheckpoint): Promise<void>;
```

保存检查点。

#### Parameters

##### checkpoint

[`RunCheckpoint`](../interfaces/RunCheckpoint.md)

#### Returns

`Promise`\<`void`\>

#### Implementation of

[`RunStore`](../interfaces/RunStore.md).[`saveCheckpoint`](../interfaces/RunStore.md#savecheckpoint)

***

### updateRun()

```ts
updateRun(runId: string, patch: RunRecordPatch): Promise<void>;
```

更新 Run 记录；保留补丁历史供断言。

#### Parameters

##### runId

`string`

##### patch

[`RunRecordPatch`](../interfaces/RunRecordPatch.md)

#### Returns

`Promise`\<`void`\>

#### Implementation of

[`RunStore`](../interfaces/RunStore.md).[`updateRun`](../interfaces/RunStore.md#updaterun)
