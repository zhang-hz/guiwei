# Function: readPngInfo()

```ts
function readPngInfo(buffer: Buffer): PngInfo;
```

解析 PNG 关键元数据（尺寸/位深/颜色类型/pHYs/块序列）。

## Parameters

### buffer

`Buffer`

PNG 字节。

## Returns

[`PngInfo`](../interfaces/PngInfo.md)

元数据；非法 PNG 抛 Error。
