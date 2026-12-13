# Function: describeFamilyScope()

```ts
function describeFamilyScope(scope: FamilyScope): string;
```

生成用于日志/审计的作用域摘要。

## Parameters

### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

## Returns

`string`

## Remarks

只包含内部 ID 与角色，不包含昵称、邮箱等个人信息（backend.md §11.1）。
