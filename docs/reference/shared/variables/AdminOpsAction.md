# Variable: AdminOpsAction

```ts
const AdminOpsAction: ZodObject<{
  action: ZodEnum<{
     backup: "backup";
     "cert-renew": "cert-renew";
     gc: "gc";
     verify: "verify";
  }>;
  exitCode: ZodNullable<ZodNumber>;
  finishedAt: ZodNullable<ZodISODateTime>;
  message: ZodNullable<ZodString>;
  requestedAt: ZodISODateTime;
  requestId: ZodUUID;
  startedAt: ZodNullable<ZodISODateTime>;
  status: ZodEnum<{
     failed: "failed";
     queued: "queued";
     running: "running";
     succeeded: "succeeded";
  }>;
}, $strip>;
```

运维中心一键操作状态（管理台轮询）。

端点引用：`POST /admin/ops/actions`（202 返回）与 `GET /admin/ops/actions/{requestId}`（owner/admin）。
状态由 host agent 串行消费队列后写入 results 目录；`exitCode`/`message` 为执行结果摘要，
不包含主机路径、命令全文或凭据。
