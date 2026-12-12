# Interface: ImportUploadCleanupBatchResult

导入上传清理单批结果。

## Properties

### expired

```ts
readonly expired: number;
```

本批置 `expired` 的会话数（open 过期 + completed 未消费）。

***

### hasMore

```ts
readonly hasMore: boolean;
```

是否还有到期行（调用方据此继续循环）。

***

### releasedFiles

```ts
readonly releasedFiles: number;
```

本批因引用归零而软删的文件数。

***

### releasedRefs

```ts
readonly releasedRefs: number;
```

本批释放的 `import_upload` owner 引用数。
