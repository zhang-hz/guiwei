# Function: historyRetentionCutoff()

```ts
function historyRetentionCutoff(
   now: Date, 
   table: "item_moves" | "stock_logs" | "borrow_records" | "ai_usage" | "files", 
   days?: number
): Date;
```

计算某历史表的清理截止时刻。

## Parameters

### now

`Date`

判定基准时刻（活库清理传当前时间）。

### table

`"item_moves"` \| `"stock_logs"` \| `"borrow_records"` \| `"ai_usage"` \| `"files"`

历史保留表名（必须来自白名单）。

### days?

`number`

保留期覆盖（天）；缺省取 [HISTORY\_RETENTION\_DAYS](../variables/HISTORY_RETENTION_DAYS.md)。

## Returns

`Date`

早于该时刻的行才删除。

## Throws

`table` 不在白名单时抛出（调用方缺陷，不静默跳过）。
