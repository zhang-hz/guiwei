# Function: clayRevisionDuplicate()

```ts
function clayRevisionDuplicate(current: {
  modelId: string;
  revision: number;
  revisionHash: string;
}): ClayDomainError;
```

同内容 revision 已存在（revisionHash 去重）。

## Parameters

### current

#### modelId

`string`

#### revision

`number`

#### revisionHash

`string`

## Returns

[`ClayDomainError`](../classes/ClayDomainError.md)
