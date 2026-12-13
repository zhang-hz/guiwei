# Variable: DeleteCabinetQuery

```ts
const DeleteCabinetQuery: ZodObject<{
  strategy: ZodLiteral<"inbox">;
}, $strict>;
```

删除柜体查询参数；只接受 `strategy=inbox`（物品/容器进待归位，绝不级联删除）。
