# Function: createMediaModelAssetPort()

```ts
function createMediaModelAssetPort(store?: MediaStore): MediaModelAssetPort;
```

创建模型库资产端口（生产实现）。

## Parameters

### store?

[`MediaStore`](../interfaces/MediaStore.md)

媒体存储端口；导入暂存需要写入字节，缺省时暂存方法 fail-closed（Worker 仅用读端口）。

## Returns

[`MediaModelAssetPort`](../interfaces/MediaModelAssetPort.md)

资产端口实现。
