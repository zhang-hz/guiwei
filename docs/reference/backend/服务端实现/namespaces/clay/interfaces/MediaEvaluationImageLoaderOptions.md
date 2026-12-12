# Interface: MediaEvaluationImageLoaderOptions

媒体图片加载器选项。

## Properties

### familyId

```ts
readonly familyId: string;
```

家庭 id。

***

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

***

### pool

```ts
readonly pool: Pool;
```

数据库连接池（解析家庭作用域）。
