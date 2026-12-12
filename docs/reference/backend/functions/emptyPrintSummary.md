# Function: emptyPrintSummary()

```ts
function emptyPrintSummary(): {
  exportCount: number;
  lastExportedAt: string | null;
  stuckAt: string | null;
};
```

空打印摘要。

## Returns

零值摘要（无任何记录）。

### exportCount

```ts
exportCount: number;
```

导出/分享次数（不含 stuck）。

### lastExportedAt

```ts
lastExportedAt: string | null;
```

最近一次导出/分享时间。

### stuckAt

```ts
stuckAt: string | null;
```

最近一次“已贴好”确认时间。
