# Variable: CreateLabelPrintRequest

```ts
const CreateLabelPrintRequest: ZodObject<{
  action: ZodEnum<{
     exported: "exported";
     shared: "shared";
     stuck: "stuck";
  }>;
  codeIds: ZodOptional<ZodArray<ZodUUID>>;
  items: ZodOptional<ZodArray<ZodObject<{
     codeId: ZodUUID;
     renderKey: ZodOptional<ZodString>;
  }, $strict>>>;
  locationPrint: ZodOptional<ZodEnum<{
     auto: "auto";
     full: "full";
     off: "off";
     relative: "relative";
  }>>;
  renderKey: ZodOptional<ZodString>;
  templateId: ZodOptional<ZodUUID>;
  variant: ZodOptional<ZodEnum<{
     batch_pdf: "batch_pdf";
     label_pdf: "label_pdf";
     png_1x: "png_1x";
     png_2x: "png_2x";
  }>>;
}, $strict>;
```

写打印记录请求（唯一写入口；三类动作与载荷矩阵）。

## Remarks

`exported`/`shared` 可逐码 `items[{codeId,renderKey}]` 或批量 `codeIds[]+renderKey`；
`stuck` 只接受 `items:[{codeId}]`，服务端克隆最近导出/分享记录。动作→变体矩阵：`exported`
逐码接受 `png_1x`/`png_2x`/`label_pdf`、批量接受 `batch_pdf`；`shared` 逐码接受
`png_2x`/`label_pdf`、批量接受 `batch_pdf`；`stuck` 禁止变体。混用/变体不匹配 422
`VALIDATION_FAILED`。
