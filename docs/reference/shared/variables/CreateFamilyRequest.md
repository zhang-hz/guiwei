# Variable: CreateFamilyRequest

```ts
const CreateFamilyRequest: ZodObject<{
  name: ZodString;
  timezone: ZodOptional<ZodString>;
}, $strict>;
```

创建家庭请求（注册后首个成员创建家庭并成为 owner）。
