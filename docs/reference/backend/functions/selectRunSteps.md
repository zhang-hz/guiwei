# Function: selectRunSteps()

```ts
function selectRunSteps(executor: SqlExecutor, runId: string): Promise<RunStepRow[]>;
```

读取 Run 的全部步骤（按 seq 升序）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

执行器。

### runId

`string`

Run ID。

## Returns

`Promise`\<[`RunStepRow`](../interfaces/RunStepRow.md)[]\>

步骤列表。
