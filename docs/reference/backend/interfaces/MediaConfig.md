# Interface: MediaConfig

媒体与上传配置分组。

## Properties

### quotaBytes

```ts
readonly quotaBytes: number;
```

家庭媒体配额（字节）。

***

### root

```ts
readonly root: string;
```

MediaStore 根目录；必须可写，`/readyz` 会检查。

***

### uploadMaxBytes

```ts
readonly uploadMaxBytes: number;
```

单文件上传上限（字节）。
