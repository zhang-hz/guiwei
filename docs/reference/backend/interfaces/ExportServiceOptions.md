# Interface: ExportServiceOptions

导出服务构造选项。

## Properties

### access

```ts
readonly access: FileAccessService;
```

文件访问服务（下载 URL）。

***

### archive?

```ts
readonly archive?: MediaArchivePort;
```

媒体归档端口（缺省由 store 构造；测试可注入替身）。

***

### clock?

```ts
readonly clock?: () => Date;
```

时钟注入（测试确定性）。

#### Returns

`Date`

***

### jobs

```ts
readonly jobs: JobsService;
```

任务服务（入队 `export.family`）。

***

### media

```ts
readonly media: MediaService;
```

媒体门面（文件引用登记）。

***

### pool

```ts
readonly pool: Pool;
```

连接池（Worker handler 无请求上下文时读取导出任务归属）。

***

### store

```ts
readonly store: MediaStore;
```

媒体存储端口（内容寻址写入）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界（创建/状态推进）。
