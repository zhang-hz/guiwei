# Variable: CreateUploadRequest

```ts
const CreateUploadRequest: ZodObject<{
  fileName: ZodString;
  kind: ZodEnum<{
     avatar: "avatar";
     cabinet_photo: "cabinet_photo";
     item_photo: "item_photo";
     reference_source: "reference_source";
     room_cover: "room_cover";
  }>;
  mime: ZodEnum<{
     "image/avif": "image/avif";
     "image/jpeg": "image/jpeg";
     "image/png": "image/png";
     "image/webp": "image/webp";
  }>;
  referenceContext: ZodOptional<ZodEnum<{
     model_generation: "model_generation";
  }>>;
  sha256: ZodOptional<ZodString>;
  sizeBytes: ZodNumber;
}, $strict>;
```

上传会话创建请求（幂等键必填；`reference_source` 需携带 `referenceContext='model_generation'`）。
