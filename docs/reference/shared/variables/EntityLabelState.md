# Variable: EntityLabelState

```ts
const EntityLabelState: ZodEnum<{
  exported: "exported";
  noCode: "noCode";
  retired: "retired";
  stuck: "stuck";
  unprinted: "unprinted";
}>;
```

实体标签展示状态（互斥，优先级 `retired > stuck > exported > unprinted > noCode`）。
