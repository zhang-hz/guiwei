# Variable: MoveContainerRequest

```ts
const MoveContainerRequest: ZodObject<{
  to: ZodUnion<readonly [ZodObject<{
     cellKey: ZodString;
   }, $strip>, ZodObject<{
     inbox: ZodLiteral<true>;
  }, $strip>]>;
}, $strict>;
```

整体移动容器请求（`If-Match` + `Idempotency-Key` 必填；子容器与内部物品随之迁移）。
