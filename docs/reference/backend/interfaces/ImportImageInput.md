# Interface: ImportImageInput

服务端导入图片的归档入参（已通过来源侧校验的字节）。

## Properties

### bytes

```ts
readonly bytes: Buffer;
```

完整图片字节；调用方负责来源侧大小上限。

***

### fileName

```ts
readonly fileName: string;
```

归档后的原始文件名（仅展示/审计）。

***

### mime

```ts
readonly mime: "image/jpeg" | "image/png" | "image/webp" | "image/avif";
```

由文件头归一出的 MIME；必须在上传白名单内。

***

### requestId

```ts
readonly requestId: string;
```

关联请求 ID（上传审计使用）。
