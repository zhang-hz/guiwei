# Function: selectExpiredQueuedTasks()

```ts
function selectExpiredQueuedTasks(executor: SqlExecutor, input: {
  limit: number;
  now: Date;
}): Promise<readonly ClayRenderTaskRow[]>;
```

读取已过截止时间的排队任务（authoring 不得阻塞生成 → 直接兜底）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### limit

`number`

#### now

`Date`

## Returns

`Promise`\<readonly [`ClayRenderTaskRow`](../interfaces/ClayRenderTaskRow.md)[]\>
