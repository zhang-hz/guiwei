# Variable: RecoveryPasskeyBeginRequest

```ts
const RecoveryPasskeyBeginRequest: ZodObject<{
  loginId: ZodString;
  recoveryCode: ZodString;
}, $strict>;
```

恢复码换新 Passkey 开始请求；恢复码只校验不消费，真正消费在 change 事务内完成。
