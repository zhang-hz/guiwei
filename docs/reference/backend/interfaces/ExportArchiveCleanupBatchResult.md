# Interface: ExportArchiveCleanupBatchResult

导出产物清理单批结果。

## Properties

### expired

```ts
readonly expired: number;
```

本批置 `expired` 的导出行数。

***

### hasMore

```ts
readonly hasMore: boolean;
```

是否还有到期行（调用方据此继续循环）。

***

### pruned

```ts
readonly pruned: number;
```

本批删除的过期导出任务历史行数（30 天保留期后、无引用的终态行）。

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

本批释放的 `export_job` owner 引用数。

***

### staleFailed

```ts
readonly staleFailed: number;
```

本批置 `failed` 的长期 processing 行数。
