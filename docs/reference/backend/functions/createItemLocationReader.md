# Function: createItemLocationReader()

```ts
function createItemLocationReader(options: ItemLocationReaderOptions): ItemLocationReader;
```

创建 spaces 位置读取器。

## Parameters

### options

[`ItemLocationReaderOptions`](../interfaces/ItemLocationReaderOptions.md)

事务边界（只读连接池）。

## Returns

[`ItemLocationReader`](../interfaces/ItemLocationReader.md)

`ItemLocationReader` 实现；无位置（inbox）时 pathText 为「待归位」。
