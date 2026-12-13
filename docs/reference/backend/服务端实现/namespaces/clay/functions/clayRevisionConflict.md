# Function: clayRevisionConflict()

```ts
function clayRevisionConflict(current: {
  activeJobId: string | null;
  latestRevision: number | null;
  modelId: string;
}): ClayDomainError;
```

修订基线 revision 已过期。

## Parameters

### current

#### activeJobId

`string` \| `null`

#### latestRevision

`number` \| `null`

#### modelId

`string`

## Returns

[`ClayDomainError`](../classes/ClayDomainError.md)
