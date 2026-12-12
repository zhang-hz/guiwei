# Function: selectClayRevisionsByKeys()

```ts
function selectClayRevisionsByKeys(executor: SqlExecutor, keys: readonly {
  modelId: string;
  revision: number;
}[]): Promise<ClayRevisionRow[]>;
```

批量读取 revision（`(model_id, revision)` 键）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

### keys

readonly \{
  `modelId`: `string`;
  `revision`: `number`;
\}[]

模型 id 与 revision 号组合。

## Returns

`Promise`\<[`ClayRevisionRow`](../interfaces/ClayRevisionRow.md)[]\>

revision 行；空输入返回空数组。
