# Variable: LocationTreeResponse

```ts
const LocationTreeResponse: ZodObject<{
  inbox: ZodObject<{
     containerCount: ZodNumber;
     itemCount: ZodNumber;
  }, $strip>;
  rooms: ZodArray<ZodObject<{
     cabinets: ZodArray<ZodObject<{
        cells: ZodArray<ZodObject<{
           capacity: ...;
           containerCount: ...;
           containers: ...;
           h: ...;
           itemCount: ...;
           key: ...;
           kind: ...;
           label: ...;
           structureRevision: ...;
           w: ...;
           x: ...;
           y: ...;
        }, $strip>>;
        id: ZodString;
        name: ZodString;
        structureRevision: ZodNumber;
        template: ZodEnum<{
           bookshelf: "bookshelf";
           custom: "custom";
           drawer_unit: "drawer_unit";
           shoe_rack: "shoe_rack";
           wall_cabinet: "wall_cabinet";
           wardrobe: "wardrobe";
        }>;
     }, $strip>>;
     id: ZodString;
     name: ZodString;
     sortOrder: ZodNumber;
  }, $strip>>;
}, $strip>;
```

位置树响应（房间 → 柜体 → 格位 → 容器；含待归位计数；容量只含展示值）。
