# Function: createNotifyInventoryPort()

```ts
function createNotifyInventoryPort(risk: InventoryRiskReader): NotifyInventoryPort;
```

把库存风险读模型适配为提醒扫描库存端口（与 home/admin 共用同一读模型口径）。

## Parameters

### risk

[`InventoryRiskReader`](../interfaces/InventoryRiskReader.md)

inventory 模块提供的只读读模型。

## Returns

[`NotifyInventoryPort`](../interfaces/NotifyInventoryPort.md)

提醒扫描库存端口。
