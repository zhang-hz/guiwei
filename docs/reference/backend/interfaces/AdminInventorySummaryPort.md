# Interface: AdminInventorySummaryPort

管理台库存风险摘要端口（admin service 消费）。

## Methods

### overview()

```ts
overview(scope: ItemScope): Promise<AdminInventoryOverview>;
```

管理台概览（统计卡 Top20）。

#### Parameters

##### scope

[`ItemScope`](ItemScope.md)

家庭作用域。

#### Returns

`Promise`\<[`AdminInventoryOverview`](AdminInventoryOverview.md)\>

计数与 Top 列表。

***

### page()

```ts
page(
   scope: ItemScope, 
   filter: InventoryRiskKind, 
   limit: number, 
   cursor: string | undefined
): Promise<AdminInventoryRiskPage>;
```

风险筛选分页（`/admin/items?filter=low|expiring`）。

#### Parameters

##### scope

[`ItemScope`](ItemScope.md)

家庭作用域。

##### filter

[`InventoryRiskKind`](../type-aliases/InventoryRiskKind.md)

风险类型。

##### limit

`number`

每页条数。

##### cursor

`string` \| `undefined`

offset 游标（可空）。

#### Returns

`Promise`\<[`AdminInventoryRiskPage`](AdminInventoryRiskPage.md)\>

分页结果。
