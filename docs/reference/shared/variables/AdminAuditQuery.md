# Variable: AdminAuditQuery

```ts
const AdminAuditQuery: ZodObject<{
  action: ZodOptional<ZodString>;
  actionPrefix: ZodOptional<ZodString>;
  actorId: ZodOptional<ZodString>;
  createdFrom: ZodOptional<ZodISODateTime>;
  createdTo: ZodOptional<ZodISODateTime>;
  cursor: ZodOptional<ZodString>;
  entityId: ZodOptional<ZodString>;
  entityType: ZodOptional<ZodString>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  result: ZodOptional<ZodEnum<{
     failure: "failure";
     success: "success";
  }>>;
}, $strict>;
```

审计查询参数（P1 边界；只读筛选：动作/操作者/实体/结果/时间窗口）。
