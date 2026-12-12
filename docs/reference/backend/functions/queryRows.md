# Function: queryRows()

```ts
function queryRows<Row extends QueryResultRow>(
   executor: SqlExecutor, 
   text: string, 
   values?: readonly unknown[]
): Promise<Row[]>;
```

泛型行查询辅助（仅本模块使用）。

## Type Parameters

### Row

`Row` *extends* `QueryResultRow`

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

执行器。

### text

`string`

SQL 文本。

### values?

readonly `unknown`[] = `[]`

参数。

## Returns

`Promise`\<`Row`[]\>

结果行列表。
