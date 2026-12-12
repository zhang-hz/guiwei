# Function: releaseConflict()

```ts
function releaseConflict(conflicts: readonly {
  detail: string;
  itemId?: string;
  kind: string;
  modelId?: string;
}[]): ModelLibraryError;
```

发行物导入冲突（整包失败，附冲突清单）。

## Parameters

### conflicts

readonly \{
  `detail`: `string`;
  `itemId?`: `string`;
  `kind`: `string`;
  `modelId?`: `string`;
\}[]

## Returns

[`ModelLibraryError`](../classes/ModelLibraryError.md)
