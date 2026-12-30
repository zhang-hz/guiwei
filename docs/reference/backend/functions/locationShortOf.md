# Function: locationShortOf()

```ts
function locationShortOf(row: LabelEntityRow): string | null;
```

生成位置短路径文本。

## Parameters

### row

[`LabelEntityRow`](../interfaces/LabelEntityRow.md)

实体投影。

## Returns

`string` \| `null`

「房间 · 柜体 · 可读位置」；没有有效放置（待归位）返回 null。

## Remarks

物品在盒内时以盒名作为位置片段，物品/容器直接位于格位时使用 `cellLabel`；
盒内物品仍要求其收纳盒锚定在格位上，否则按待归位处理。任何分支都不拼接 raw cellKey。
