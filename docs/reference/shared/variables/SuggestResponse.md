# Variable: SuggestResponse

```ts
const SuggestResponse: ZodObject<{
  suggestions: ZodArray<ZodObject<{
     text: ZodString;
     type: ZodEnum<{
        alias: "alias";
        category: "category";
        history: "history";
        item: "item";
     }>;
  }, $strip>>;
}, $strip>;
```

搜索建议响应。
