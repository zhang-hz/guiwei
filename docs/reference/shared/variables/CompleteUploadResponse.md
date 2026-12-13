# Variable: CompleteUploadResponse

```ts
const CompleteUploadResponse: ZodObject<{
  derivativeJobId: ZodNullable<ZodString>;
  derivatives: ZodObject<{
     displayFileId: ZodNullable<ZodString>;
     status: ZodEnum<{
        failed: "failed";
        queued: "queued";
        ready: "ready";
     }>;
     thumbFileId: ZodNullable<ZodString>;
  }, $strip>;
  fileId: ZodString;
  kind: ZodEnum<{
     avatar: "avatar";
     cabinet_photo: "cabinet_photo";
     export_archive: "export_archive";
     import_csv: "import_csv";
     item_photo: "item_photo";
     item_photo_display: "item_photo_display";
     item_photo_thumb: "item_photo_thumb";
     model_preview: "model_preview";
     model_thumb: "model_thumb";
     reference_source: "reference_source";
     room_cover: "room_cover";
  }>;
  state: ZodLiteral<"committed">;
}, $strip>;
```

上传完成响应（201）：文件已 committed，派生资产可能仍在排队。
