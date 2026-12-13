# Variable: ContainerDeleteQuery

```ts
const ContainerDeleteQuery: ZodObject<{
  strategy: ZodDefault<ZodEnum<{
     inbox: "inbox";
     move_to_parent: "move_to_parent";
  }>>;
}, $strict>;
```

删除容器查询参数：`move_to_parent`（默认）或 `inbox`，只决定内容物去向。
