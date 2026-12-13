# Interface: CreateMediaServicesOptions

组合根选项。

## Properties

### cdnBaseUrl?

```ts
readonly cdnBaseUrl?: string;
```

公开 CDN 基址（部署配置 `CDN_BASE_URL`）。

#### Remarks

只影响 `FileAccessService.fileUrl` 生成的地址；未配置时保持同源私有路径。

***

### codec?

```ts
readonly codec?: ImageCodec;
```

编解码覆盖（测试注入确定性假实现）。

***

### config

```ts
readonly config: MediaConfig;
```

媒体配置（根目录/单文件上限/家庭配额）。

***

### jobs

```ts
readonly jobs: JobsService;
```

任务服务（缩略图入队）。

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

### store?

```ts
readonly store?: MediaStore;
```

存储覆盖（测试注入内存/临时目录实现）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界。
