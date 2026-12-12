# Function: consumeQuota()

```ts
function consumeQuota(
   executor: SqlExecutor, 
   familyId: string, 
   capability: 
  | "model.review"
  | "add_item"
  | "complete_item"
  | "storage_advice"
  | "find.parse"
  | "find.answer"
  | "web.search"
  | "model.author"
  | "system.memory", 
   period: string, 
   defaultLimit: number
): Promise<QuotaConsumeResult>;
```

消耗一次能力额度（原子；超额返回 allowed=false）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### familyId

`string`

家庭。

### capability

  \| `"model.review"`
  \| `"add_item"`
  \| `"complete_item"`
  \| `"storage_advice"`
  \| `"find.parse"`
  \| `"find.answer"`
  \| `"web.search"`
  \| `"model.author"`
  \| `"system.memory"`

能力。

### period

`string`

周期 `YYYY-MM`。

### defaultLimit

`number`

初始化额度（行不存在时写入）。

## Returns

`Promise`\<[`QuotaConsumeResult`](../interfaces/QuotaConsumeResult.md)\>

消耗结果。
