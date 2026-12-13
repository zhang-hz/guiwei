# Function: isBlockedCatalogImageAddress()

```ts
function isBlockedCatalogImageAddress(address: string): boolean;
```

判断解析地址是否落在禁止访问的网段。

## Parameters

### address

`string`

IPv4 或 IPv6 字面量。

## Returns

`boolean`

命中私网/回环/链路本地/元数据/保留网段或无法解析时为 true。
