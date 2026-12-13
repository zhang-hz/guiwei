# Variable: AiSearchRequest

```ts
const AiSearchRequest: ZodObject<{
  filters: ZodOptional<ZodObject<{
     cabinetId: ZodOptional<ZodOptional<ZodString>>;
     category: ZodOptional<ZodOptional<ZodString>>;
     containerId: ZodOptional<ZodOptional<ZodString>>;
     favorite: ZodOptional<ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<...>, ZodLiteral<...>, ZodLiteral<...>, ZodLiteral<...>]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>>;
     roomId: ZodOptional<ZodOptional<ZodString>>;
     status: ZodOptional<ZodOptional<ZodEnum<{
        discarded: "discarded";
        donated: "donated";
        lent: "lent";
        lost: "lost";
        stored: "stored";
        wishlist: "wishlist";
     }>>>;
     tag: ZodOptional<ZodOptional<ZodString>>;
  }, $strict>>;
  limit: ZodDefault<ZodNumber>;
  q: ZodString;
}, $strict>;
```

AI 找物请求（自然语言 + 可选结构化过滤）。
