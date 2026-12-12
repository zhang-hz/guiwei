# Variable: BulkItemsRequest

```ts
const BulkItemsRequest: ZodObject<{
  action: ZodEnum<{
     delete: "delete";
     move: "move";
     restore: "restore";
     status: "status";
  }>;
  itemIds: ZodArray<ZodString>;
  payload: ZodUnion<readonly [ZodObject<{
     to: ZodUnion<readonly [ZodObject<{
        cellKey: ZodString;
      }, $strip>, ZodObject<{
        containerId: ZodString;
      }, $strip>, ZodObject<{
        inbox: ZodLiteral<...>;
     }, $strip>]>;
   }, $strip>, ZodObject<{
     status: ZodEnum<{
        discarded: "discarded";
        donated: "donated";
        lost: "lost";
        stored: "stored";
        wishlist: "wishlist";
     }>;
   }, $strip>, ZodObject<{
  }, $strip>]>;
}, $strict>;
```

批量物品操作请求（幂等键必填；逐行独立事务，部分成功显式列出）。
