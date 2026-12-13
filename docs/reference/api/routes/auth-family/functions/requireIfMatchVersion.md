# Function: requireIfMatchVersion()

```ts
function requireIfMatchVersion(raw: string | string[] | undefined): number;
```

解析版本化写操作的 If-Match（§6.4）：缺失或格式非法 → 428 PRECONDITION_REQUIRED。

## Parameters

### raw

`string` \| `string`[] \| `undefined`

If-Match 头。

## Returns

`number`

家庭当前应匹配的版本号。
