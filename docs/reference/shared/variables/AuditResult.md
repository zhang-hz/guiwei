# Variable: AuditResult

```ts
const AuditResult: ZodEnum<{
  failure: "failure";
  success: "success";
}>;
```

审计结果；`audit_logs.result`。审计只追加，业务请求不可删改。
