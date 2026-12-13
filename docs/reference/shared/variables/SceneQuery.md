# Variable: SceneQuery

```ts
const SceneQuery: ZodObject<{
  detail: ZodDefault<ZodEnum<{
     full: "full";
     summary: "summary";
  }>>;
}, $strict>;
```

场景查询参数（`summary` 供列表消费，`full` 供 3D 场景消费）。
