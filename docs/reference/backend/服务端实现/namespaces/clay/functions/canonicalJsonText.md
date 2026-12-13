# Function: canonicalJsonText()

```ts
function canonicalJsonText(value: unknown): string;
```

把任意 JSON 值转为规范化 JSON 文本。

## Parameters

### value

`unknown`

任意 JSON 值。

## Returns

`string`

无空白、对象键按 jsonb 顺序、数字最短往返表示的 JSON 文本。

## Throws

import('./errors.js').ModelLibraryError 含非 JSON 值时 422。
