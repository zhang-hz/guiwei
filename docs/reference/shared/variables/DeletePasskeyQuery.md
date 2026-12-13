# Variable: DeletePasskeyQuery

```ts
const DeletePasskeyQuery: ZodObject<{
  recoveryCode: ZodOptional<ZodString>;
}, $strict>;
```

撤销 Passkey 的查询参数。

安全策略：删除后若将无任何可用认证因子（无其它 Passkey 且未设置密码），必须携带有效
`recoveryCode` 做二次验证，否则 422 `VALIDATION_FAILED`；恢复码错误 401 `INVALID_CREDENTIALS`。
