# Variable: ModelSuggestionRequest

```ts
const ModelSuggestionRequest: ZodObject<{
  category: ZodOptional<ZodNullable<ZodString>>;
  name: ZodString;
  tags: ZodDefault<ZodArray<ZodString>>;
}, $strict>;
```

模型建议请求：合并后的草稿名称、分类与标签（AI 新建路径专用）。
