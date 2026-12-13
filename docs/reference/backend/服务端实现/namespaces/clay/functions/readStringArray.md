# Function: readStringArray()

```ts
function readStringArray(value: unknown): string[];
```

把 jsonb 列收窄为字符串数组（alias/tag 等）。

## Parameters

### value

`unknown`

数据库 jsonb 值。

## Returns

`string`[]

字符串数组（非法输入返回空数组）。
