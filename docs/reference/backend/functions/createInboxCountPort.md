# Function: createInboxCountPort()

```ts
function createInboxCountPort(items: ItemService): NotifyInboxPort;
```

把 items 服务适配为待归位计数端口（组合根使用）。

## Parameters

### items

[`ItemService`](../classes/ItemService.md)

物品服务（只调用只读计数方法）。

## Returns

[`NotifyInboxPort`](../interfaces/NotifyInboxPort.md)

待归位计数端口。

## Remarks

计数只按 `familyId` 过滤；`ItemScope` 的其他字段不参与计数，用固定占位值保持端口形状。
