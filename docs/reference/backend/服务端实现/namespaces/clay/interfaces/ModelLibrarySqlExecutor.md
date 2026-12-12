# Interface: ModelLibrarySqlExecutor

模型库 SQL 执行器（与 `db/query` 的 `SqlExecutor` 同形；此处用结构化别名避免领域类型外泄）。

## Methods

### query()

```ts
query<R extends Record<string, unknown> = Record<string, unknown>>(text: string, values?: readonly unknown[]): Promise<{
  rowCount: number | null;
  rows: readonly R[];
}>;
```

执行参数化 SQL。

#### Type Parameters

##### R

`R` *extends* `Record`\<`string`, `unknown`\> = `Record`\<`string`, `unknown`\>

#### Parameters

##### text

`string`

SQL 文本（单语句）。

##### values?

readonly `unknown`[]

位置参数。

#### Returns

`Promise`\<\{
  `rowCount`: `number` \| `null`;
  `rows`: readonly `R`[];
\}\>

行集合与行数。
