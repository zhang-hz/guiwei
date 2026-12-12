# Function: cabinetShortId()

```ts
function cabinetShortId(cabinetId: string): string;
```

取柜体短 id：柜体 UUID 前 8 位小写十六进制，去掉连字符。

## Parameters

### cabinetId

`string`

柜体 UUID（服务端生成的 UUIDv7）；调用前应确保是合法 UUID。

## Returns

`string`

8 位小写十六进制短 id。
