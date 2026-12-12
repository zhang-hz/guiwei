# Function: sessionDeviceName()

```ts
function sessionDeviceName(input: SessionDeviceInput): string;
```

计算会话的展示设备名（回退链：服务端友好名 → 非 UA 标签 → UA 摘要 → 无法识别）。

## Parameters

### input

[`SessionDeviceInput`](../interfaces/SessionDeviceInput.md)

会话设备字段。

## Returns

`string`

可直接展示的设备名，绝不返回原始 UA。
