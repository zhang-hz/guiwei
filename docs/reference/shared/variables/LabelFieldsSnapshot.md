# Variable: LabelFieldsSnapshot

```ts
const LabelFieldsSnapshot: ZodObject<{
  displayWidths: ZodObject<{
     footer: ZodNumber;
     location: ZodNumber;
     meta: ZodNumber;
     name: ZodNumber;
  }, $strip>;
  footer: ZodNullable<ZodString>;
  location: ZodNullable<ZodString>;
  meta: ZodNullable<ZodString>;
  name: ZodString;
  shortCode: ZodString;
}, $strip>;
```

标签字段快照：渲染、预览与“内容有更新”判定共用的唯一派生结构。
