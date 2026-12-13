# Function: isStuckNewer()

```ts
function isStuckNewer(lastExportedAt: Date | null, stuckAt: Date | null): boolean;
```

判断 stuck 记录是否晚于最近一次导出/分享。

## Parameters

### lastExportedAt

`Date` \| `null`

最近导出/分享时间。

### stuckAt

`Date` \| `null`

最近贴好时间。

## Returns

`boolean`

无贴好记录返回 false；无导出记录（异常数据）返回 true。
