# Class: AdminOwnerLifecycleCleanup

管理台 owner 文件引用生命周期清理器（`admin-import` / `export-retention` 目标）。

## Constructors

### Constructor

```ts
new AdminOwnerLifecycleCleanup(options: AdminOwnerLifecycleCleanupOptions): AdminOwnerLifecycleCleanup;
```

#### Parameters

##### options

[`AdminOwnerLifecycleCleanupOptions`](../interfaces/AdminOwnerLifecycleCleanupOptions.md)

事务边界/时钟/单批上限。

#### Returns

`AdminOwnerLifecycleCleanup`

## Methods

### expireExportArchives()

```ts
expireExportArchives(limit?: number): Promise<ExportArchiveCleanupBatchResult>;
```

清理一批导出产物 owner（到期 ready 行释放文件并置 expired；长期 processing 置 failed）。

#### Parameters

##### limit?

`number` = `...`

单批上限（缺省构造时批量）。

#### Returns

`Promise`\<[`ExportArchiveCleanupBatchResult`](../interfaces/ExportArchiveCleanupBatchResult.md)\>

本批计数与是否还有后续批次。

***

### expireImportUploads()

```ts
expireImportUploads(limit?: number): Promise<ImportUploadCleanupBatchResult>;
```

清理一批导入上传 owner（过期 open 会话置 expired；完成未消费/历史未释放引用释放）。

#### Parameters

##### limit?

`number` = `...`

单批上限（缺省构造时批量）。

#### Returns

`Promise`\<[`ImportUploadCleanupBatchResult`](../interfaces/ImportUploadCleanupBatchResult.md)\>

本批计数与是否还有后续批次。
