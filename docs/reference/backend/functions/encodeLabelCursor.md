# Function: encodeLabelCursor()

```ts
function encodeLabelCursor(createdAt: string | Date, id: string): string;
```

编码游标。

## Parameters

### createdAt

`string` \| `Date`

上一页最后一条的 created_at。

### id

`string`

上一页最后一条的 id。

## Returns

`string`

base64url 游标。
