# Function: createLocalMediaStore()

```ts
function createLocalMediaStore(options: LocalMediaStoreOptions): LocalMediaStore;
```

创建本地磁盘 MediaStore。

## Parameters

### options

[`LocalMediaStoreOptions`](../interfaces/LocalMediaStoreOptions.md)

根目录与可选日志/时钟。

## Returns

[`LocalMediaStore`](../classes/LocalMediaStore.md)

MediaStore 实例（懒创建目录；装配根可调用 `ensureReady()` 做启动自检）。
