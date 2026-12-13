# Variable: SearchMode

```ts
const SearchMode: ZodEnum<{
  empty: "empty";
  fuzzy: "fuzzy";
  hybrid: "hybrid";
  keyword: "keyword";
}>;
```

检索降级模式；响应 `mode`。`empty` 表示零结果，不伪造匹配。
