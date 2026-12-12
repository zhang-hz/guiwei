# Function: versionConflict()

```ts
function versionConflict(currentVersion?: number, current?: unknown): AuthFamilyError;
```

乐观锁冲突：If-Match 版本与当前家庭版本不一致（附当前版本与资源摘要，§6.4）。

## Parameters

### currentVersion?

`number`

### current?

`unknown`

## Returns

[`AuthFamilyError`](../classes/AuthFamilyError.md)
