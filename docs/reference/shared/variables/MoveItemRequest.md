# Variable: MoveItemRequest

```ts
const MoveItemRequest: ZodObject<{
  placement: ZodOptional<ZodObject<{
     column: ZodNumber;
     layer: ZodNumber;
     units: ZodNumber;
  }, $strip>>;
  to: ZodUnion<readonly [ZodObject<{
     cellKey: ZodString;
   }, $strip>, ZodObject<{
     containerId: ZodString;
   }, $strip>, ZodObject<{
     inbox: ZodLiteral<true>;
  }, $strip>]>;
}, $strict>;
```

移动物品请求（`If-Match` + `Idempotency-Key` 必填；`{to:{inbox:true}}` 清空位置进入待归位）。
