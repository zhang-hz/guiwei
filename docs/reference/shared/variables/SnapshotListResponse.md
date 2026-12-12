# Variable: SnapshotListResponse

```ts
const SnapshotListResponse: ZodObject<{
  items: ZodArray<ZodObject<{
     entryCount: ZodNumber;
     id: ZodString;
     manifestHash: ZodString;
     publishedAt: ZodISODateTime;
     scope: ZodEnum<{
        family: "family";
        system: "system";
     }>;
     version: ZodNumber;
  }, $strip>>;
}, $strip>;
```

目录快照列表响应（P1 边界）。
