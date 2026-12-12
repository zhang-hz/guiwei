# Function: listIndexedItemIdsByFamily()

```ts
function listIndexedItemIdsByFamily(executor: SqlExecutor): Promise<readonly {
  familyId: string;
  itemIds: readonly string[];
}[]>;
```

列出索引中已有条目的家庭与物品 id（定时对账/重建骨架；只读 `item_search_index`）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/连接执行器。

## Returns

`Promise`\<readonly \{
  `familyId`: `string`;
  `itemIds`: readonly `string`[];
\}[]\>

按家庭分组的索引条目 id。

## Remarks

从未进入索引的物品无法由此发现；完整枚举依赖 items 投影枚举端口（后续任务）。
