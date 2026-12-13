# Interface: AdminItemsServiceOptions

物品管理服务选项。

## Properties

### importFile

```ts
readonly importFile: AdminImportFilePort;
```

导入文件读取端口。

***

### importOwner?

```ts
readonly importOwner?: AdminImportOwnerPort;
```

导入文件 owner 释放端口（media `FileAccessService.releaseRef`）。

#### Remarks

导入应用成功后必须释放 `file_refs(owner_type='import_upload')`，否则媒体 GC 会
永久保护该 CSV（G-05：owner 生命周期不闭合）；省略时仅标记 consumed，不释放引用。

***

### inventory?

```ts
readonly inventory?: AdminInventorySummaryPort;
```

库存风险摘要端口（inventory 只读；省略时 low/expiring 筛选保持空占位）。

***

### items

```ts
readonly items: ItemService;
```

物品服务（唯一写入口）。

***

### taxonomy?

```ts
readonly taxonomy?: TaxonomyService;
```

分类/标签目录服务（导入时按名称解析并自动创建；省略时导入仅支持无分类/标签行）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界（批量逐项事务）。
