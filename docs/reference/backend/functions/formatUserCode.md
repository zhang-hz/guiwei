# Function: formatUserCode()

```ts
function formatUserCode(code: string): string;
```

用户码展示格式：8 位规范码插入连字符（`ABCD-EFGH`）。

## Parameters

### code

`string`

已规范化或带分隔符的用户码。

## Returns

`string`

4-4 分组；长度不为 8 时原样返回规范化结果，交由 schema 拒绝。
