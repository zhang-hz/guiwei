# Variable: RetireCodeRequest

```ts
const RetireCodeRequest: ZodObject<{
  reason: ZodEnum<{
     label_damaged: "label_damaged";
     label_lost: "label_lost";
     manual: "manual";
  }>;
}, $strict>;
```

退役请求：API 只接受三个原因；已退役重复调用返回 200 幂等。
