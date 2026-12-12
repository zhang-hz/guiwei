# Interface: SystemMediaEvaluationImageLoaderOptions

系统资产评价图片加载器选项。

## Properties

### maxImageBytes?

```ts
readonly maxImageBytes?: number;
```

单张最大字节（默认 4MB）。

***

### media

```ts
readonly media: MediaServices;
```

媒体服务集合（Worker 组合根注入）。
