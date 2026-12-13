# Variable: StorageStatsResponse

```ts
const StorageStatsResponse: ZodObject<{
  diskUsedRatio: ZodNumber;
  exportBytes: ZodNumber;
  fileCount: ZodNumber;
  mediaBytes: ZodNumber;
  mediaQuotaBytes: ZodNumber;
}, $strip>;
```

存储统计响应（媒体配额与磁盘水位）。
