# Function: createItemProjectionReader()

```ts
function createItemProjectionReader(options: ItemProjectionReaderOptions): ItemProjectionReader;
```

创建 Worker 可注入的投影读取器（不依赖 HTTP/Fastify）。

## Parameters

### options

[`ItemProjectionReaderOptions`](../interfaces/ItemProjectionReaderOptions.md)

数据库、位置端口与照片 URL 生成。

## Returns

[`ItemProjectionReader`](../interfaces/ItemProjectionReader.md)

投影读取器。
