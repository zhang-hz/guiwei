# Function: canonicalReleaseJson()

```ts
function canonicalReleaseJson(value: unknown): string;
```

把任意 JSON 值转为发行物规范化 JSON 文本（对象键按 UTF-16 码元升序、无空白）。

## Parameters

### value

`unknown`

任意 JSON 值。

## Returns

`string`

规范化 JSON 文本。

## Throws

import('./errors.js').ModelLibraryError 含非 JSON 值时 422。
