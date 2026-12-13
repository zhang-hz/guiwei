# Variable: PatchLotRequest

```ts
const PatchLotRequest: ZodObject<{
  batchNo: ZodOptional<ZodNullable<ZodString>>;
  expiresAt: ZodOptional<ZodNullable<ZodString>>;
  note: ZodOptional<ZodNullable<ZodString>>;
  quantity: ZodOptional<ZodNumber>;
}, $strict>;
```

修改批次请求（`quantity=0` 等价于删除该批次并写 adjust 流水）。
