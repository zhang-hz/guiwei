# Variable: PreviewConfirmModelRequest

```ts
const PreviewConfirmModelRequest: ZodObject<{
  contentDigest: ZodString;
  instance: ZodOptional<ZodRecord<ZodString, ZodUnknown>>;
}, $strict>;
```

家庭预览确认请求（`If-Match` 携带模型版本）。

同一事务完成：审核置 approved、移动当前指针、绑定 target 关联物品（可选实例参数）、target 置 done。
