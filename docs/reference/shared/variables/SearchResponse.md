# Variable: SearchResponse

```ts
const SearchResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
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
  mode: ZodEnum<{
     empty: "empty";
     fuzzy: "fuzzy";
     hybrid: "hybrid";
     keyword: "keyword";
  }>;
  nextCursor: ZodNullable<ZodString>;
  suggestions: ZodArray<ZodString>;
  usedAI: ZodBoolean;
}, $strip>;
```

检索响应（含降级 mode 与零结果建议）。
