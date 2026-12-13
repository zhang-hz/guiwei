# Variable: AdminOpsActionRequest

```ts
const AdminOpsActionRequest: ZodObject<{
  action: ZodEnum<{
     backup: "backup";
     "cert-renew": "cert-renew";
     gc: "gc";
     verify: "verify";
  }>;
  replayOf: ZodOptional<ZodUUID>;
}, $strict>;
```

运维中心一键操作请求（owner）。

端点引用：`POST /admin/ops/actions`。请求只声明动作类型，不接受任意命令/参数，也不接受主机路径；
同 action 已有排队或运行中的请求时返回 409 `CONFLICT`。可选 `replayOf` 只用于重放已失败且
动作一致的原请求：新请求独立入队、独立审计，不复用原 requestId。
