# Function: assertCategoryAssignable()

```ts
function assertCategoryAssignable(
   executor: SqlExecutor, 
   familyId: string, 
   categoryId: string
): Promise<void>;
```

校验分类可被当前家庭物品引用（系统分类或本家庭分类）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/池执行器（调用方事务内）。

### familyId

`string`

家庭作用域。

### categoryId

`string`

分类 id。

## Returns

`Promise`\<`void`\>

## Throws

[ItemDomainError](../classes/ItemDomainError.md) 422 `VALIDATION_FAILED`（非法 uuid 或不存在/跨家庭）。
