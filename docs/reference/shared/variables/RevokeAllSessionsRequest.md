# Variable: RevokeAllSessionsRequest

```ts
const RevokeAllSessionsRequest: ZodObject<{
  keepCurrent: ZodDefault<ZodBoolean>;
}, $strict>;
```

登出全部设备请求；保留当前设备（默认）以避免把调用者一并登出。
