# Variable: PatchItemModelRequest

```ts
const PatchItemModelRequest: ZodObject<{
  modelId: ZodNullable<ZodString>;
  overrides: ZodOptional<ZodObject<{
     params: ZodOptional<ZodRecord<ZodString, ZodUnion<readonly [ZodNumber, ZodString, ZodBoolean]>>>;
     primaryColor: ZodOptional<ZodString>;
     rotationY: ZodOptional<ZodNumber>;
     scale: ZodOptional<ZodNumber>;
  }, $strip>>;
  revisionDigest: ZodNullable<ZodString>;
}, $strict>;
```

绑定/替换/清除物品模型请求（`If-Match` 必填）。

- 绑定/换绑：`modelId` 与 `revisionDigest` 均非空，`revisionDigest` 必须是该模型当前发布
  revision（或物品已绑定的 revision，重复提交幂等）；
- 解绑：`modelId` 与 `revisionDigest` 均为 null；保留物品本身与实例覆盖值。

设计无独立解绑端点，清除绑定通过本 PATCH 的空绑定表达（不新增资源）。
