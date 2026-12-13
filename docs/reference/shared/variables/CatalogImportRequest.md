# Variable: CatalogImportRequest

```ts
const CatalogImportRequest: ZodObject<{
  dryRun: ZodDefault<ZodBoolean>;
  fileId: ZodString;
}, $strict>;
```

商品目录批量导入请求（P1 边界；文件暂存后校验，先 dry-run 差异报告）。
