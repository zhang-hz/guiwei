# Function: createInventoryRiskReader()

```ts
function createInventoryRiskReader(options: InventoryRiskReaderOptions): InventoryRiskReader;
```

创建库存风险读模型（home/notify/admin 组合根注入；只读）。

## Parameters

### options

[`InventoryRiskReaderOptions`](../interfaces/InventoryRiskReaderOptions.md)

数据库、物品到期日/家庭设置端口与可选「今天」覆盖。

## Returns

[`InventoryRiskReader`](../interfaces/InventoryRiskReader.md)

风险读模型。
