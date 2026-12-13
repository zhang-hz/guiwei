# Variable: CreateModelTargetRequest

```ts
const CreateModelTargetRequest: ZodObject<{
  batchId: ZodOptional<ZodUUID>;
  itemId: ZodOptional<ZodUUID>;
  spec: ZodRecord<ZodString, ZodUnknown>;
}, $strict>;
```

target 创建请求；`spec` 由内容生产链 schema 校验形状（模型库不解释内部字段）。
