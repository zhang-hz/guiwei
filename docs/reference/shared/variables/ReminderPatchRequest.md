# Variable: ReminderPatchRequest

```ts
const ReminderPatchRequest: ZodObject<{
  enabled: ZodOptional<ZodBoolean>;
}, $strict>;
```

修改提醒规则请求（管理权限；只切开关，不改阈值/窗口）。
