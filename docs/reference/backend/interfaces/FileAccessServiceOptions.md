# Interface: FileAccessServiceOptions

文件访问服务构造选项。

## Properties

### cdnBaseUrl?

```ts
readonly cdnBaseUrl?: string;
```

公开 CDN 基址（部署配置 `CDN_BASE_URL`）；未配置时 `fileUrl` 保持同源相对路径。

#### Remarks

基址尾部斜杠会被归一化；服务只负责 URL 生成，不改变鉴权与文件可见性。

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
