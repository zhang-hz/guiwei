# Variable: SearchHit

```ts
const SearchHit: ZodObject<{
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
}, $strip>;
```

检索命中项（含完整位置路径、深链与匹配原因）。
