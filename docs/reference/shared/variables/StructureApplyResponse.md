# Variable: StructureApplyResponse

```ts
const StructureApplyResponse: ZodObject<{
  cabinet: ZodObject<{
     id: ZodString;
     structureRevision: ZodNumber;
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
     h: ZodNumber;
     itemCount: ZodNumber;
     key: ZodString;
     kind: ZodEnum<{
        drawer: "drawer";
        hanging: "hanging";
        shelf: "shelf";
     }>;
     structureRevision: ZodNumber;
     w: ZodNumber;
     x: ZodNumber;
     y: ZodNumber;
  }, $strip>>;
  migration: ZodObject<{
     added: ZodNumber;
     containersMovedToInbox: ZodNumber;
     kept: ZodNumber;
     movedToInbox: ZodNumber;
     removed: ZodNumber;
     reportRevision: ZodNumber;
     warnings: ZodArray<ZodObject<{
        cellKey: ZodNullable<ZodString>;
        code: ZodEnum<{
           CAPACITY_CHANGE: "CAPACITY_CHANGE";
           READABILITY: "READABILITY";
           STACK_STABILITY: "STACK_STABILITY";
        }>;
        message: ZodString;
     }, $strip>>;
  }, $strip>;
}, $strip>;
```

结构应用响应（新柜体版本、格位集合与迁移报告）。
