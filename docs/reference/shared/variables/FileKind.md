# Variable: FileKind

```ts
const FileKind: ZodEnum<{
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
```

文件类型；`files.kind`。原图与派生图都是 `files` 行，列表只消费内容寻址 URL。
