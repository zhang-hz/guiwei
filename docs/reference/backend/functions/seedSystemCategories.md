# Function: seedSystemCategories()

```ts
function seedSystemCategories(executor: SqlExecutor, categories: readonly SystemCategorySeed[]): Promise<number>;
```

写入系统分类（幂等）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/连接执行器。

### categories

readonly [`SystemCategorySeed`](../interfaces/SystemCategorySeed.md)[]

分类种子列表。

## Returns

`Promise`\<`number`\>

实际写入（新建）的分类数。

## Remarks

写入扁平系统分类（无父子层级）；层级关系由分类 JSON 的扩展字段表达，
本函数只负责稳定 ID 与幂等 upsert。空列表时返回 0。
