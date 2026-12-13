# Function: formatLabelCode()

```ts
function formatLabelCode(
   namespace: string, 
   type: LabelCodeType, 
   serial: number
): string;
```

格式化码串。

## Parameters

### namespace

`string`

家庭短标识：4 位十进制字符串（`1000`–`9999`）。

### type

[`LabelCodeType`](../type-aliases/LabelCodeType.md)

类型数字：1=物品、2=收纳盒。

### serial

`number`

序列号：1–999999 的整数（拒绝 0，不做回绕）。

## Returns

`string`

canonical 码串，例如 `GW-0123-1000123-0`。

## Throws

RangeError `namespace`/`type`/`serial` 越界时不生成错误码串，直接抛错（编程错误）。
