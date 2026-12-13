# Variable: FefoSuggestionResponse

```ts
const FefoSuggestionResponse: ZodObject<{
  suggestions: ZodArray<ZodObject<{
     amount: ZodNumber;
     batchNo: ZodNullable<ZodString>;
     expiresAt: ZodNullable<ZodString>;
     lotId: ZodString;
     quantity: ZodNumber;
  }, $strip>>;
}, $strip>;
```

FEFO 建议响应（仅建议，以事务结果为准）。
