# Function: clayValidationFailed()

```ts
function clayValidationFailed(detail: string, issues?: readonly ClayIssue[]): ClayDomainError;
```

入参/业务引用非法（schema 之外的状态/引用校验）。

## Parameters

### detail

`string`

### issues?

readonly [`ClayIssue`](../interfaces/ClayIssue.md)[] = `[]`

## Returns

[`ClayDomainError`](../classes/ClayDomainError.md)
