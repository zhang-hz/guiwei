# Interface: RunStore

Run 存储端口。

## Remarks

运行时 Run 只调用 `createRun` 与 `updateRun`；生产 Run 额外调用 `saveCheckpoint`、
`loadCheckpoint` 与 `appendStep`。Host 可用 UoW 事务包裹多个调用。

## Methods

### appendStep()

```ts
appendStep(step: RunStepRecord): Promise<void>;
```

追加生产 Run 步骤；运行时 Run 不得调用。

#### Parameters

##### step

[`RunStepRecord`](RunStepRecord.md)

#### Returns

`Promise`\<`void`\>

***

### createRun()

```ts
createRun(record: RunRecordInput): Promise<void>;
```

创建 Run 记录；生产 Run 由 Host 与 `jobs` 同事务调用。

#### Parameters

##### record

[`RunRecordInput`](RunRecordInput.md)

#### Returns

`Promise`\<`void`\>

***

### loadCheckpoint()

```ts
loadCheckpoint(runId: string): Promise<RunCheckpoint | null>;
```

读取生产 Run 检查点；不存在返回 `null`。

#### Parameters

##### runId

`string`

#### Returns

`Promise`\<[`RunCheckpoint`](RunCheckpoint.md) \| `null`\>

***

### loadRun()

```ts
loadRun(runId: string): Promise<RunStatusSnapshot | null>;
```

读取 Run 当前状态；不存在返回 `null`。

#### Parameters

##### runId

`string`

#### Returns

`Promise`\<[`RunStatusSnapshot`](RunStatusSnapshot.md) \| `null`\>

***

### saveCheckpoint()

```ts
saveCheckpoint(checkpoint: RunCheckpoint): Promise<void>;
```

保存生产 Run 检查点（覆盖写；同一 Run 只有一个当前检查点）。

#### Parameters

##### checkpoint

[`RunCheckpoint`](RunCheckpoint.md)

#### Returns

`Promise`\<`void`\>

***

### updateRun()

```ts
updateRun(runId: string, patch: RunRecordPatch): Promise<void>;
```

更新 Run 状态与摘要；终态必须带 `finishedAt`。

#### Parameters

##### runId

`string`

##### patch

[`RunRecordPatch`](RunRecordPatch.md)

#### Returns

`Promise`\<`void`\>
