# Variable: ReorderRequest

```ts
const ReorderRequest: ZodObject<{
  ids: ZodArray<ZodString>;
}, $strict>;
```

整组重排请求（房间排序使用；`ids` 必须与当前家庭房间集合完全一致）。

## Remarks

`ids` 是「全量顺序」而非增量补丁：缺失元素、重复 id 或非本家庭 id 均无法仅靠 schema 判定，
由服务端与当前家庭房间集合比对；不一致返回 409 `CONFLICT`（不泄露其他家庭资源信息）。
schema 只做形状校验（数组 1–64、元素为字符串），语义冲突不降级为 422。
