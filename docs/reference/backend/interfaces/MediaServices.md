# Interface: MediaServices

媒体服务集合。

## Properties

### access

```ts
readonly access: FileAccessService;
```

文件访问与引用服务。

***

### codec

```ts
readonly codec: ImageCodec;
```

图片编解码端口（sharp 实现）。

***

### gc

```ts
readonly gc: MediaGcService;
```

GC 服务。

***

### media

```ts
readonly media: MediaService;
```

backend.md §4.5 门面服务（上传 + 访问 + 引用）。

***

### quota

```ts
readonly quota: QuotaService;
```

配额服务。

***

### store

```ts
readonly store: MediaStore;
```

存储端口（本地磁盘实现）。

***

### thumbnail

```ts
readonly thumbnail: ThumbnailService;
```

缩略图派生服务。

***

### upload

```ts
readonly upload: UploadService;
```

上传服务。
