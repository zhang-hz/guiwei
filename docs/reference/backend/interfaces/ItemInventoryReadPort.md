# Interface: ItemInventoryReadPort

只读库存端口（inventory 模块实现，BIM-4）。

## Remarks

未注入时 ItemDTO.inventory/lots 保持契约占位（null/[]）；注入后在详情/列表/
StockMutationResponse 中回填库存与批次，数量口径来自 item_inventory/item_lots。

## Methods

### read()

```ts
read(
   familyId: string, 
   itemId: string, 
   tx?: SqlExecutor
): Promise<{
  inventory: Record<string, unknown> | null;
  lots: Record<string, unknown>[];
}>;
```

读取库存与批次。

#### Parameters

##### familyId

`string`

家庭 id。

##### itemId

`string`

物品 id。

##### tx?

[`SqlExecutor`](SqlExecutor.md)

可选事务执行器；创建物品的事务内回填时传入，以读到未提交的初始库存/批次。

#### Returns

`Promise`\<\{
  `inventory`: `Record`\<`string`, `unknown`\> \| `null`;
  `lots`: `Record`\<`string`, `unknown`\>[];
\}\>

库存 DTO 与批次 DTO；非库存型物品返回 null/[]。
