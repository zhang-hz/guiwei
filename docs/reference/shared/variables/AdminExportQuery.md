# Variable: AdminExportQuery

```ts
const AdminExportQuery: ZodObject<{
  filters: ZodDefault<ZodRecord<ZodString, ZodUnknown>>;
  format: ZodDefault<ZodEnum<{
     csv: "csv";
     json_zip: "json_zip";
  }>>;
}, $strict>;
```

管理台导出查询（异步任务；进度经 `/jobs/:id/events`）。
