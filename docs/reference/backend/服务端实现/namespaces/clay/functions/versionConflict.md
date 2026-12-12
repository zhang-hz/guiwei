# Function: versionConflict()

```ts
function versionConflict(currentVersion: number): ModelLibraryError;
```

实体版本前置失败（`If-Match` 不匹配），携带当前版本。

## Parameters

### currentVersion

`number`

## Returns

[`ModelLibraryError`](../classes/ModelLibraryError.md)
