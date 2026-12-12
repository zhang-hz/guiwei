# Function: canonicalJson()

```ts
function canonicalJson(value: unknown): string;
```

递归排序对象键后序列化，得到稳定的请求哈希输入。

## Parameters

### value

`unknown`

任意 JSON 值。

## Returns

`string`

规范化 JSON 字符串。
