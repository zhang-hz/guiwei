# Variable: AiContextPrunePolicySchema

```ts
const AiContextPrunePolicySchema: ZodObject<{
  midChars: ZodNumber;
  midCount: ZodNumber;
  oldChars: ZodNumber;
  recentChars: ZodNumber;
  recentCount: ZodNumber;
}, $strict>;
```

会话级陈旧工具结果剪枝策略 schema（Host 覆盖默认值时校验）。
