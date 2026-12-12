# Variable: LabelNameField

```ts
const LabelNameField: ZodObject<{
  align: ZodDefault<ZodEnum<{
     center: "center";
     left: "left";
  }>>;
  enabled: ZodDefault<ZodLiteral<true>>;
  maxLines: ZodDefault<ZodNumber>;
  sizePt: ZodDefault<ZodNumber>;
}, $strict>;
```

名称槽位（必开，50% 以上容量只给名称）。
