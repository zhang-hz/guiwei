# Variable: FallbackHint

```ts
const FallbackHint: ZodEnum<{
  basic_stats: "basic_stats";
  keyword: "keyword";
  manual: "manual";
}>;
```

降级提示；`Problem.fallback` 与 AI/检索响应的降级出口，前端据此给出手动入口。
