# Variable: LabelMediaProfile

```ts
const LabelMediaProfile: ZodObject<{
  calibratedAt: ZodDefault<ZodNullable<ZodISODateTime>>;
  material: ZodDefault<ZodEnum<{
     synthetic: "synthetic";
     thermal: "thermal";
  }>>;
  note: ZodDefault<ZodString>;
  offsetDots: ZodDefault<ZodObject<{
     x: ZodDefault<ZodNumber>;
     y: ZodDefault<ZodNumber>;
  }, $strict>>;
  paper: ZodDefault<ZodEnum<{
     continuous: "continuous";
     gap: "gap";
  }>>;
  presetId: ZodEnum<{
     custom: "custom";
     "media-30x40-gap": "media-30x40-gap";
     "media-40x30-gap": "media-40x30-gap";
     "media-45x30-gap": "media-45x30-gap";
     "media-48x30-gap": "media-48x30-gap";
     "media-48x40-gap": "media-48x40-gap";
  }>;
  print: ZodObject<{
     heightCorrectionPermille: ZodDefault<ZodNumber>;
     heightMm: ZodNumber;
     widthCorrectionPermille: ZodDefault<ZodNumber>;
     widthMm: ZodNumber;
  }, $strict>;
}, $strict>;
```

介质档案：模板 `spec.media` 内嵌子对象（**不建表、不设端点**）。

## Remarks

介质/校准不进 `renderKey`、不改变渲染字节；`offsetDots` 仅记录/排障。
