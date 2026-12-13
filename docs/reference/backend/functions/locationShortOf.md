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

「房间 · 柜体 · 格位/收纳盒」；无任何位置片段返回 null。

## Remarks

物品在盒内时用盒名替代格位键；收纳盒自身用所在格位键。
