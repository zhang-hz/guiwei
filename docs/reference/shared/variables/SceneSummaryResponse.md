# Variable: SceneSummaryResponse

```ts
const SceneSummaryResponse: ZodObject<{
  cabinet: ZodObject<{
     id: ZodString;
     name: ZodString;
     room: ZodObject<{
        id: ZodString;
        name: ZodString;
     }, $strip>;
     structureRevision: ZodNumber;
     template: ZodEnum<{
        bookshelf: "bookshelf";
        custom: "custom";
        drawer_unit: "drawer_unit";
        shoe_rack: "shoe_rack";
        wall_cabinet: "wall_cabinet";
        wardrobe: "wardrobe";
     }>;
     version: ZodNumber;
  }, $strip>;
  cells: ZodArray<ZodObject<{
     capacity: ZodObject<{
        capacityPoints: ZodNumber;
        displayOnly: ZodLiteral<true>;
        over: ZodNumber;
        usedPoints: ZodNumber;
     }, $strip>;
     containerCount: ZodNumber;
     itemCount: ZodNumber;
     key: ZodString;
     kind: ZodEnum<{
        drawer: "drawer";
        hanging: "hanging";
        shelf: "shelf";
     }>;
  }, $strip>>;
  counts: ZodObject<{
     cells: ZodNumber;
     containers: ZodNumber;
     inboxContainers: ZodNumber;
     inboxItems: ZodNumber;
     items: ZodNumber;
  }, $strip>;
  generatedAt: ZodISODateTime;
}, $strip>;
```

场景摘要响应（列表消费；不含物品与容器明细）。
