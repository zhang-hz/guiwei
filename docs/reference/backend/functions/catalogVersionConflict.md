# Function: catalogVersionConflict()

```ts
function catalogVersionConflict(currentVersion: number | undefined): CatalogDomainError;
```

版本冲突（If-Match 不一致；携带当前版本供前端重载）。

## Parameters

### currentVersion

`number` \| `undefined`

## Returns

[`CatalogDomainError`](../classes/CatalogDomainError.md)
