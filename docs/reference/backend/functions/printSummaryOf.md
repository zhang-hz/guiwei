# Function: printSummaryOf()

```ts
function printSummaryOf(input: {
  exportCount: number;
  lastExportedAt: Date | null;
  stuckAt: Date | null;
}): {
  exportCount: number;
  lastExportedAt: string | null;
  stuckAt: string | null;
};
```

由时间与计数构造打印摘要。

## Parameters

### input

导出次数/最近导出/最近贴好。

#### exportCount

`number`

#### lastExportedAt

`Date` \| `null`

#### stuckAt

`Date` \| `null`

## Returns

共享 DTO 结构（ISO-8601 字符串）。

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
