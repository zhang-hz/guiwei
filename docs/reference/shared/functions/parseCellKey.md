# Function: parseCellKey()

```ts
function parseCellKey(cellKey: string): ParsedCellKey | null;
```

解析 cellKey。

## Parameters

### cellKey

`string`

形如 `cab-0193a1f2-s0:r2:c1` 的格位 key。

## Returns

[`ParsedCellKey`](../interfaces/ParsedCellKey.md) \| `null`

解析结果；前缀缺失（历史序号 key）、分隔符或段格式非法时返回 `null`。

## Remarks

读路径不解析历史 key；历史 key 的映射只在迁移事务内由调用方完成。
