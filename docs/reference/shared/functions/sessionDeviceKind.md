# Function: sessionDeviceKind()

```ts
function sessionDeviceKind(input: SessionDeviceInput): DeviceKind;
```

计算会话设备类型（优先 UA；无 UA 时从展示名推断）。

## Parameters

### input

[`SessionDeviceInput`](../interfaces/SessionDeviceInput.md)

会话设备字段。

## Returns

[`DeviceKind`](../type-aliases/DeviceKind.md)

设备类型。
