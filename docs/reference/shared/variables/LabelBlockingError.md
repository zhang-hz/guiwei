# Variable: LabelBlockingError

```ts
const LabelBlockingError: ZodObject<{
  code: ZodEnum<{
     CODE_RETIRED: "CODE_RETIRED";
     CODE_TYPE_MISMATCH: "CODE_TYPE_MISMATCH";
     LABEL_FIELD_MISSING: "LABEL_FIELD_MISSING";
     LABEL_FONT_MISSING_GLYPH: "LABEL_FONT_MISSING_GLYPH";
     LABEL_RENDER_FAILED: "LABEL_RENDER_FAILED";
     LABEL_SIZE_UNSUPPORTED: "LABEL_SIZE_UNSUPPORTED";
     LABEL_TEMPLATE_INVALID: "LABEL_TEMPLATE_INVALID";
  }>;
  field: ZodOptional<ZodString>;
  message: ZodString;
}, $strip>;
```

批量预检阻断错误（可聚合多条；与错误码注册表一致）。
