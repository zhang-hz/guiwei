# Function: listQuotas()

```ts
function listQuotas(
   executor: SqlExecutor, 
   familyId: string, 
   period: string
): Promise<ReadonlyMap<string, {
  limit: number;
  used: number;
}>>;
```

读取周期内已有额度行（含 used/limit）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### familyId

`string`

### period

`string`

## Returns

`Promise`\<`ReadonlyMap`\<`string`, \{
  `limit`: `number`;
  `used`: `number`;
\}\>\>
