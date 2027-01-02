# Interface: MediaWebpMigrationPlan

历史迁移 dry-run 分类报告。

## Properties

### anomalyMissingDimensions

```ts
readonly anomalyMissingDimensions: number;
```

宽高缺失（需探测）的展示类文件数（可与其它分类重叠）。

***

### anomalyMissingFamily

```ts
readonly anomalyMissingFamily: number;
```

归属家庭为空、无法安全迁移的异常数。

***

### anomalyUnsupportedMime

```ts
readonly anomalyUnsupportedMime: number;
```

MIME 不在白名单、无法迁移的异常数。

***

### applied

```ts
readonly applied: number;
```

已应用映射记录数。

***

### byKind

```ts
readonly byKind: Readonly<Record<string, number>>;
```

按 kind 的候选总数。

***

### excludedBarcode

```ts
readonly excludedBarcode: number;
```

条码来源（新标记或固定导入文件名）排除数。

***

### excludedCompliant

```ts
readonly excludedCompliant: number;
```

已是合规 WebP（长边 ≤2560）排除数。

***

### excludedModelReferenceOnly

```ts
readonly excludedModelReferenceOnly: number;
```

仅剩非展示类 `file_refs`（如模型）而排除的数量。

***

### excludedNoReference

```ts
readonly excludedNoReference: number;
```

无当前展示引用而排除数。

***

### failed

```ts
readonly failed: number;
```

失败记录数（下一轮可重试）。

***

### pending

```ts
readonly pending: number;
```

待转换候选数。

***

### pendingNeedsProbe

```ts
readonly pendingNeedsProbe: number;
```

待转换候选中尺寸缺失、需读取字节后才能判断的数量。

***

### skipped

```ts
readonly skipped: number;
```

跳过记录数。

***

### total

```ts
readonly total: number;
```

展示类已提交原图总数。
