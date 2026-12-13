# Function: createLabelQrMatrix()

```ts
function createLabelQrMatrix(payload: string): LabelQrMatrix;
```

生成固定 profile 的二维码矩阵。

## Parameters

### payload

`string`

二维码载荷（`https://{origin}/s/{CODE}`）。

## Returns

[`LabelQrMatrix`](../interfaces/LabelQrMatrix.md)

固定 v5-M 矩阵（37×37）与载荷字节数。

## Throws

LabelRenderError('render') 载荷超 84 字节、含非 ASCII 或 QR 几何漂移时抛出。
