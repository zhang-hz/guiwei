# Function: toCsv()

```ts
function toCsv(header: readonly string[], rows: readonly (readonly (string | number | null | undefined)[])[]): string;
```

生成 CSV 文本（RFC 4180 转义，LF 行结束）。

## Parameters

### header

readonly `string`[]

表头。

### rows

readonly (readonly (`string` \| `number` \| `null` \| `undefined`)[])[]

数据行。

## Returns

`string`

CSV 文本（不含 BOM）。
