# Variable: LabelFields

```ts
const LabelFields: ZodObject<{
  footer: ZodDefault<ZodObject<{
     enabled: ZodDefault<ZodBoolean>;
     sizePt: ZodDefault<ZodNumber>;
     text: ZodDefault<ZodString>;
  }, $strict>>;
  location: ZodDefault<ZodObject<{
     align: ZodDefault<ZodEnum<{
        center: "center";
        left: "left";
     }>>;
     enabled: ZodDefault<ZodBoolean>;
     maxLines: ZodDefault<ZodNumber>;
     sizePt: ZodDefault<ZodNumber>;
  }, $strict>>;
  meta: ZodDefault<ZodObject<{
     enabled: ZodDefault<ZodBoolean>;
     sizePt: ZodDefault<ZodNumber>;
  }, $strict>>;
  name: ZodDefault<ZodObject<{
     align: ZodDefault<ZodEnum<{
        center: "center";
        left: "left";
     }>>;
     enabled: ZodDefault<ZodLiteral<true>>;
     maxLines: ZodDefault<ZodNumber>;
     sizePt: ZodDefault<ZodNumber>;
  }, $strict>>;
  separator: ZodDefault<ZodBoolean>;
}, $strict>;
```

模板字段槽位集合；`spec` 不存任意 x/y，坐标由服务端布局函数按尺寸计算。
