# Function: createMediaEvaluationImageLoader()

```ts
function createMediaEvaluationImageLoader(options: MediaEvaluationImageLoaderOptions): ClayEvaluationImageLoader;
```

创建 media 服务图片加载器（data URL 来源）。

## Parameters

### options

[`MediaEvaluationImageLoaderOptions`](../interfaces/MediaEvaluationImageLoaderOptions.md)

媒体/连接池/家庭作用域。

## Returns

[`ClayEvaluationImageLoader`](../interfaces/ClayEvaluationImageLoader.md)

评价图片加载器；读取失败返回 null（由评价降级为不可用）。
