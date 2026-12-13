# Function: decodeNotifyCursor()

```ts
function decodeNotifyCursor(cursor: string | undefined): NotifyCursor | null;
```

解析通知游标。

## Parameters

### cursor

`string` \| `undefined`

客户端回传值。

## Returns

`NotifyCursor` \| `null`

解析结果；非法返回 null（service 映射 400）。
