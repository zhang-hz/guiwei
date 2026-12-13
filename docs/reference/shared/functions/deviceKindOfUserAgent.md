# Function: deviceKindOfUserAgent()

```ts
function deviceKindOfUserAgent(userAgent: string | null | undefined): DeviceKind;
```

从 User-Agent 判断设备类型。

## Parameters

### userAgent

`string` \| `null` \| `undefined`

原始 User-Agent（可为空）。

## Returns

[`DeviceKind`](../type-aliases/DeviceKind.md)

设备类型；无法判断为 unknown。
