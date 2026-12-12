# Variable: LabelLocationField

```ts
const LabelLocationField: ZodObject<{
  align: ZodDefault<ZodEnum<{
     center: "center";
     left: "left";
  }>>;
  enabled: ZodDefault<ZodBoolean>;
  maxLines: ZodDefault<ZodNumber>;
  sizePt: ZodDefault<ZodNumber>;
}, $strict>;
```

位置槽位（默认开；空值隐藏）。
