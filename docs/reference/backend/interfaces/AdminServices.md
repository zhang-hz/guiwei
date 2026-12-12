# Interface: AdminServices

管理域完整服务集合（API 组合根）。

## Properties

### admin

```ts
readonly admin: AdminService;
```

管理台统计/审计/存储。

***

### exports

```ts
readonly exports: ExportService;
```

导出任务（创建/状态/归档生成）。

***

### importUploads

```ts
readonly importUploads: ImportUploadService;
```

管理台 CSV 导入上传（会话/流式写入/sha256 校验/取消）。

***

### items

```ts
readonly items: AdminItemsService;
```

物品管理（列表/批量/导入）。

***

### jobsAdmin

```ts
readonly jobsAdmin: JobsAdminService;
```

任务管理（列表/详情/重试/取消）。

***

### opsCenter

```ts
readonly opsCenter: OpsService;
```

运维中心（只读状态聚合 + 有限一键操作队列）。
