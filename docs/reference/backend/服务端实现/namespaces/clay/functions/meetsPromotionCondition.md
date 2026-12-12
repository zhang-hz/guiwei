# Function: meetsPromotionCondition()

```ts
function meetsPromotionCondition(
   executor: ModelLibrarySqlExecutor, 
   deps: ModelLibraryServiceDeps, 
   revision: ModelRevisionRow, 
   familyId: string | null
): Promise<boolean>;
```

提升前置：当前 revision 满足 approved 且 RuntimeProfile 为当前值。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### deps

[`ModelLibraryServiceDeps`](../interfaces/ModelLibraryServiceDeps.md)

服务依赖。

### revision

[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md)

当前 revision。

### familyId

`string` \| `null`

## Returns

`Promise`\<`boolean`\>

满足返回 true。
