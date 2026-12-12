# Function: createSystemMediaEvaluationImageLoader()

```ts
function createSystemMediaEvaluationImageLoader(options: SystemMediaEvaluationImageLoaderOptions): ClayEvaluationImageLoader;
```

创建系统资产图片加载器（系统库 Run 评价使用，不解析家庭作用域）。

## Parameters

### options

[`SystemMediaEvaluationImageLoaderOptions`](../interfaces/SystemMediaEvaluationImageLoaderOptions.md)

媒体服务与单张上限。

## Returns

[`ClayEvaluationImageLoader`](../interfaces/ClayEvaluationImageLoader.md)

评价图片加载器；非系统资产/读取失败返回 null（由评价降级为不可用）。
