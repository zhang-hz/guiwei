# Function: isClayKitV3NodeKind()

```ts
function isClayKitV3NodeKind(kind: string): kind is "cable" | "strap" | "frame" | "coil";
```

判断节点类型是否仅在 kit 3+ 可用。

## Parameters

### kind

`string`

节点类型字符串。

## Returns

kind is "cable" \| "strap" \| "frame" \| "coil"

命中 `cable/strap/frame/coil` 时为 true。
