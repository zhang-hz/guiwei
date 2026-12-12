# Function: parseCsv()

```ts
function parseCsv(text: string): ParsedCsv;
```

解析 CSV 文本（支持引号内逗号/换行/双引号转义；要求每行列数一致）。

## Parameters

### text

`string`

CSV 文本。

## Returns

[`ParsedCsv`](../interfaces/ParsedCsv.md)

表头与数据行。

## Throws

Error 引号未闭合、行列数不一致或超过最大行数时抛出。
