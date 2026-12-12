# Variable: JobOrCountResponse

```ts
const JobOrCountResponse: ZodObject<{
  count: ZodNullable<ZodNumber>;
  jobId: ZodNullable<ZodString>;
}, $strip>;
```

导入结果（P1 边界；同步 ≤500 行返回计数，超过则返回任务 id）。
