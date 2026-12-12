# Function: newModelId()

```ts
function newModelId(now: Date): string;
```

生成 RFC 9562 UUIDv7（单调时间前缀 + 随机后缀）。

## Parameters

### now

`Date`

当前时间。

## Returns

`string`

UUIDv7 字符串。
