# Variable: TransferCodeRequest

```ts
const TransferCodeRequest: ZodObject<{
  entityId: ZodUUID;
  entityType: ZodEnum<{
     container: "container";
     item: "item";
  }>;
}, $strict>;
```

转移请求：标签物理移动到同家庭同类型的另一实体（单动作、无 force）。
