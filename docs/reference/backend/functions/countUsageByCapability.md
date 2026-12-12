# Function: countUsageByCapability()

```ts
function countUsageByCapability(
   executor: SqlExecutor, 
   familyId: string, 
   start: Date
): Promise<ReadonlyMap<string, number>>;
```

周期内按能力计数。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### familyId

`string`

### start

`Date`

## Returns

`Promise`\<`ReadonlyMap`\<`string`, `number`\>\>
