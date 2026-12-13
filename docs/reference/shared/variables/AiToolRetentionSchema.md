# Variable: AiToolRetentionSchema

```ts
const AiToolRetentionSchema: ZodDiscriminatedUnion<[ZodObject<{
  mode: ZodLiteral<"none">;
}, $strict>, ZodObject<{
  maxChars: ZodNumber;
  mode: ZodLiteral<"head">;
}, $strict>, ZodObject<{
  maxChars: ZodNumber;
  mode: ZodLiteral<"tail">;
}, $strict>, ZodObject<{
  headChars: ZodNumber;
  mode: ZodLiteral<"headTail">;
  tailChars: ZodNumber;
}, $strict>], "mode">;
```

工具结果保留策略（仅影响模型上下文，不改变 canonical value）。
