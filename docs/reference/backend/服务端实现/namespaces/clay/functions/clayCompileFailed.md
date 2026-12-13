# Function: clayCompileFailed()

```ts
function clayCompileFailed(stage: string, issues: readonly ClayIssue[]): ClayDomainError;
```

编译失败（AST/求值/规范化；issues 为 05 章细码）。

## Parameters

### stage

`string`

### issues

readonly [`ClayIssue`](../interfaces/ClayIssue.md)[]

## Returns

[`ClayDomainError`](../classes/ClayDomainError.md)
