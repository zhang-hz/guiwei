# Variable: LabelPreviewResponse

```ts
const LabelPreviewResponse: ZodObject<{
  heightDots: ZodNumber;
  previewDataUrl: ZodString;
  previewKey: ZodString;
  qrBoxDots: ZodNumber;
  warnings: ZodArray<ZodObject<{
     code: ZodEnum<{
        LABEL_FAMILY_NAME_VISIBLE: "LABEL_FAMILY_NAME_VISIBLE";
        LABEL_FONT_TOO_SMALL: "LABEL_FONT_TOO_SMALL";
        LABEL_TEXT_HIDDEN: "LABEL_TEXT_HIDDEN";
        LABEL_TEXT_TRUNCATED: "LABEL_TEXT_TRUNCATED";
     }>;
     field: ZodOptional<ZodString>;
     message: ZodString;
  }, $strip>>;
  widthDots: ZodNumber;
}, $strip>;
```

预览响应：`previewKey` 是缓存键（不含 media）。
