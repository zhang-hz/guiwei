# Function: insertRunStep()

```ts
function insertRunStep(
   tx: SqlExecutor, 
   runId: string, 
   type: "model" | "tool" | "human" | "stage", 
   data: Readonly<Record<string, unknown>>
): Promise<number>;
```

追加运行步骤（seq 在同一 Run 内严格递增）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### runId

`string`

Run ID。

### type

`"model"` \| `"tool"` \| `"human"` \| `"stage"`

步骤类型。

### data

`Readonly`\<`Record`\<`string`, `unknown`\>\>

步骤数据。

## Returns

`Promise`\<`number`\>

新步骤序号。
