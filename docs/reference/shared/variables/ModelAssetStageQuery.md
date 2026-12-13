# Variable: ModelAssetStageQuery

```ts
const ModelAssetStageQuery: ZodObject<{
  mime: ZodOptional<ZodString>;
}, $strict>;
```

导入资产暂存：`PUT /model-assets/:sha256?mime=` 的查询参数。

摘要来自路径参数；`mime` 由调用方声明，缺省按 `application/octet-stream` 登记。
