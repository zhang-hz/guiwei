# Variable: LabelWarning

```ts
const LabelWarning: ZodObject<{
  code: ZodEnum<{
     LABEL_FAMILY_NAME_VISIBLE: "LABEL_FAMILY_NAME_VISIBLE";
     LABEL_FONT_TOO_SMALL: "LABEL_FONT_TOO_SMALL";
     LABEL_TEXT_HIDDEN: "LABEL_TEXT_HIDDEN";
     LABEL_TEXT_TRUNCATED: "LABEL_TEXT_TRUNCATED";
  }>;
  field: ZodOptional<ZodString>;
  message: ZodString;
}, $strip>;
```

标签警告码（不阻断）：截断 / 隐藏 / 字号过小 / 家庭名可见。
