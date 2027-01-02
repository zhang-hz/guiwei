# Interface: MediaWebpMigrationServiceOptions

迁移服务构造选项。

## Properties

### codec

```ts
readonly codec: ImageCodec;
```

图片编解码（sharp）。

***

### jobs?

```ts
readonly jobs?: MediaJobPort;
```

缩略图任务入队端口；缺省不排队派生（测试可注入）。

***

### logger?

```ts
readonly logger?: AppLogger;
```

日志器。

***

### store

```ts
readonly store: MediaStore;
```

媒体存储。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界。
