# Variable: IssueCodeRequest

```ts
const IssueCodeRequest: ZodObject<{
  entityId: ZodUUID;
  entityType: ZodEnum<{
     container: "container";
     item: "item";
  }>;
}, $strict>;
```

发码请求：为无码实体补发并绑定（唯一单点出口；非幂等）。
