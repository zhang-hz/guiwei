# Variable: PairPendingResponse

```ts
const PairPendingResponse: ZodObject<{
  expiresAt: ZodISODateTime;
  intervalSeconds: ZodNumber;
  status: ZodLiteral<"pending">;
}, $strip>;
```

PC 轮询：待批准状态（202）。
