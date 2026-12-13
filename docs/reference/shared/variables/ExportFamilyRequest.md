# Variable: ExportFamilyRequest

```ts
const ExportFamilyRequest: ZodObject<{
  format: ZodDefault<ZodEnum<{
     csv: "csv";
     json_zip: "json_zip";
  }>>;
  includePhotos: ZodDefault<ZodBoolean>;
}, $strict>;
```

家庭导出请求（异步任务，进度经 `GET /jobs/:id/events`）。
