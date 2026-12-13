# Function: cellCapacity()

```ts
function cellCapacity(kind: "shelf" | "drawer" | "hanging", capacityOverride?: number | null): number;
```

格位展示容量（件位）。

## Parameters

### kind

`"shelf"` \| `"drawer"` \| `"hanging"`

格位类型。

### capacityOverride?

`number` \| `null`

行级覆盖值；合法正数时优先。

## Returns

`number`

展示容量：`capacityOverride ?? 类型默认值`。
