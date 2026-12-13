# Function: roleForbidden()

```ts
function roleForbidden(message?: string): AuthFamilyError;
```

角色不允许该操作（服务层二次校验，与路由标签双保险）。

## Parameters

### message?

`string` = `'当前角色不允许该操作'`

## Returns

[`AuthFamilyError`](../classes/AuthFamilyError.md)
