# Variable: RevisionListResponse

```ts
const RevisionListResponse: ZodObject<{
  items: ZodArray<ZodObject<{
     createdAt: ZodISODateTime;
     createdBy: ZodNullable<ZodObject<{
        displayName: ZodString;
        id: ZodString;
     }, $strip>>;
     migrationReport: ZodRecord<ZodString, ZodUnknown>;
     revision: ZodNumber;
  }, $strip>>;
}, $strip>;
```

结构修订列表响应。
