# Function: createZip()

```ts
function createZip(entries: readonly ZipEntry[]): Buffer;
```

生成 deterministic store-only ZIP。

## Parameters

### entries

readonly [`ZipEntry`](../interfaces/ZipEntry.md)[]

条目列表（至少 1 个）。

## Returns

`Buffer`

ZIP 字节。

## Throws

Error 条目为空、重名、名过大或数量超限时抛出。
