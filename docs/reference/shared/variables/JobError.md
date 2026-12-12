# Variable: JobError

```ts
const JobError: ZodObject<{
  code: ZodString;
  message: ZodString;
  stage: ZodNullable<ZodString>;
}, $strip>;
```

任务错误体（不含堆栈与供应商原文）。
