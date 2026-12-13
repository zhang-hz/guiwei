# Function: createFamilyScope()

```ts
function createFamilyScope(input: FamilyScope): FamilyScope;
```

构造不可变家庭作用域。

## Parameters

### input

[`FamilyScope`](../interfaces/FamilyScope.md)

作用域字段；所有 id 必须为非空字符串。

## Returns

[`FamilyScope`](../interfaces/FamilyScope.md)

冻结后的 FamilyScope。

## Throws

任一 id 为空或角色不在允许集合内时抛出（启动/请求期快速失败）。
