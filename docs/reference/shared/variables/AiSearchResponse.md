# Variable: AiSearchResponse

```ts
const AiSearchResponse: ZodObject<{
  answer: ZodNullable<ZodString>;
  fallback: ZodNullable<ZodEnum<{
     keyword: "keyword";
  }>>;
  mode: ZodEnum<{
     empty: "empty";
     fuzzy: "fuzzy";
     hybrid: "hybrid";
     keyword: "keyword";
  }>;
  query: ZodObject<{
     confidence: ZodNumber;
     filters: ZodRecord<ZodString, ZodUnknown>;
     intent: ZodString;
     keywords: ZodArray<ZodString>;
     usedAI: ZodBoolean;
  }, $strip>;
  results: ZodArray<ZodObject<{
     category: ZodNullable<ZodString>;
     deepLink: ZodString;
     itemId: ZodString;
     location: ZodObject<{
        cabinetId: ZodNullable<ZodString>;
        cabinetName: ZodNullable<ZodString>;
        cellKey: ZodNullable<ZodString>;
        containerId: ZodNullable<ZodString>;
        pathText: ZodString;
        roomId: ZodNullable<ZodString>;
        roomName: ZodNullable<ZodString>;
     }, $strip>;
     matchedTerms: ZodArray<ZodString>;
     matchReason: ZodNullable<ZodEnum<{
        alias: "alias";
        fuzzy: "fuzzy";
        name: "name";
        pinyin: "pinyin";
        semantic: "semantic";
     }>>;
     name: ZodString;
     score: ZodNumber;
     status: ZodEnum<{
        discarded: "discarded";
        donated: "donated";
        lent: "lent";
        lost: "lost";
        stored: "stored";
        wishlist: "wishlist";
     }>;
     thumbUrl: ZodNullable<ZodString>;
  }, $strip>>;
  suggestions: ZodArray<ZodString>;
}, $strip>;
```

AI 找物响应（运行时 200 必须 `query.usedAI=true` 且 `fallback=null`；失败返回 Problem+JSON）。
