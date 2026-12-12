# Variable: ModelAssetStageResponse

```ts
const ModelAssetStageResponse: ZodObject<{
  digest: ZodString;
  mime: ZodString;
  sizeBytes: ZodNumber;
}, $strict>;
```

导入资产暂存响应（重复上传同摘要同内容是 no-op）。
