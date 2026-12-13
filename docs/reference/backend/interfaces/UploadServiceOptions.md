# Interface: UploadServiceOptions

上传服务构造选项。

## Properties

### codec

```ts
readonly codec: ImageCodec;
```

图片编解码端口（完成校验）。

***

### jobs

```ts
readonly jobs: MediaJobPort;
```

任务入队端口。

***

### logger?

```ts
readonly logger?: AppLogger;
```

日志器。

***

### now?

```ts
readonly now?: () => Date;
```

时钟注入（测试确定性）。

#### Returns

`Date`

***

### quota

```ts
readonly quota: QuotaService;
```

配额服务。

***

### sessionTtlMs?

```ts
readonly sessionTtlMs?: number;
```

会话有效期（毫秒）；默认 [UPLOAD\_SESSION\_TTL\_MS](../variables/UPLOAD_SESSION_TTL_MS.md)。

***

### store

```ts
readonly store: MediaStore;
```

存储端口。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界。

***

### uploadMaxBytes

```ts
readonly uploadMaxBytes: number;
```

单文件上限（部署配置 `UPLOAD_MAX_BYTES`）。
