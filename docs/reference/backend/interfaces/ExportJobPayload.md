# Interface: ExportJobPayload

导出任务载荷（`jobs.payload`）。

## Properties

### exportJobId

```ts
readonly exportJobId: string;
```

`export_jobs.id`。

***

### format

```ts
readonly format: "json_zip" | "csv";
```

导出格式（与 `export_jobs.format` 一致，用于幂等校验）。

***

### source

```ts
readonly source: "family" | "admin_items";
```

导出来源：家庭归档或管理台物品导出。
