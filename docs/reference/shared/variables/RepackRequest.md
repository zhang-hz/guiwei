# Variable: RepackRequest

```ts
const RepackRequest: ZodObject<{
  count: ZodNumber;
  from: ZodEnum<{
     base: "base";
     inner: "inner";
     outer: "outer";
  }>;
  to: ZodEnum<{
     base: "base";
     inner: "inner";
     outer: "outer";
  }>;
}, $strict>;
```

拆包请求（P1 边界保留：单位下切 + 整数换算 + adjust 流水）。
