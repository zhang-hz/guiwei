# Function: containerCapacity()

```ts
function containerCapacity(kind: "box" | "basket" | "divider" | "stack", capacityOverride?: number | null): number;
```

容器展示容量（件位）。

## Parameters

### kind

`"box"` \| `"basket"` \| `"divider"` \| `"stack"`

容器类型。

### capacityOverride?

`number` \| `null`

`capacity_points` 覆盖值；合法正数时优先。

## Returns

`number`

展示容量：`capacityOverride ?? 类型默认值`。
