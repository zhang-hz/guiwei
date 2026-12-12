# Function: assertTagsAssignable()

```ts
function assertTagsAssignable(
   executor: SqlExecutor, 
   familyId: string, 
   tagIds: readonly string[]
): Promise<void>;
```

校验标签 id 列表全部属于当前家庭（去重后严格校验，不静默丢弃）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/池执行器（调用方事务内）。

### familyId

`string`

家庭作用域。

### tagIds

readonly `string`[]

标签 id 列表（≤20，可重复）。

## Returns

`Promise`\<`void`\>

## Throws

[ItemDomainError](../classes/ItemDomainError.md) 422 `VALIDATION_FAILED`（存在非法/跨家庭/不存在标签）。
