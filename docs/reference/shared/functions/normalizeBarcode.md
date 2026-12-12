# Function: normalizeBarcode()

```ts
function normalizeBarcode(raw: string): string;
```

规范化条码文本。

## Parameters

### raw

`string`

用户输入或扫码结果。

## Returns

`string`

去空格/短横线并全角转半角后的字符串；不校验长度与校验位。
