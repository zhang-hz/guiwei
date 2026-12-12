# Function: clayGateFailed()

```ts
function clayGateFailed(issues: readonly ClayIssue[]): ClayDomainError;
```

硬门禁失败（几何/接触/颜色/尺寸/cue；issues 为 05 章细码）。

## Parameters

### issues

readonly [`ClayIssue`](../interfaces/ClayIssue.md)[]

## Returns

[`ClayDomainError`](../classes/ClayDomainError.md)
