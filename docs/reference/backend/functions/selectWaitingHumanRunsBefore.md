# Function: selectWaitingHumanRunsBefore()

```ts
function selectWaitingHumanRunsBefore(
   tx: SqlExecutor, 
   updatedBefore: Date, 
   limit: number
): Promise<RunRow[]>;
```

查询超过 TTL 仍停在 `waiting_human` 的生产 Run（加行锁，跳过已被并发锁定行）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### updatedBefore

`Date`

只取 `updated_at` 早于该时刻的 Run（TTL 截止）。

### limit

`number`

单批上限。

## Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)[]\>

待收尾 Run 行。
