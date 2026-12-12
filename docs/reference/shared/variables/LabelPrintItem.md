# Variable: LabelPrintItem

```ts
const LabelPrintItem: ZodObject<{
  codeId: ZodUUID;
  renderKey: ZodOptional<ZodString>;
}, $strict>;
```

待记录的单件/照片批量条目：逐码 renderKey 来自对应渲染响应头。
