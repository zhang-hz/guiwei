# Function: deviceKindOfLabel()

```ts
function deviceKindOfLabel(label: string | null | undefined): DeviceKind;
```

根据设备名文案推断设备类型（无 UA 时的兜底，如用户自定义标签「书房的 Windows」）。

## Parameters

### label

`string` \| `null` \| `undefined`

设备名/标签。

## Returns

[`DeviceKind`](../type-aliases/DeviceKind.md)

设备类型；无法判断为 unknown。
