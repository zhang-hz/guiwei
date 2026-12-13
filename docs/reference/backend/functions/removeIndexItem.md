# Function: removeIndexItem()

```ts
function removeIndexItem(
   executor: SqlExecutor, 
   familyId: string, 
   itemId: string, 
   itemVersion: number
): Promise<void>;
```

移除索引项（软删/彻底删除；幂等）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### familyId

`string`

家庭作用域。

### itemId

`string`

物品 id。

### itemVersion

`number`

触发删除的版本（幂等守卫）。

## Returns

`Promise`\<`void`\>
