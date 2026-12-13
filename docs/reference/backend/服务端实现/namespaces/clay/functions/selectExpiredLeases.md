# Function: selectExpiredLeases()

```ts
function selectExpiredLeases(executor: SqlExecutor, input: {
  limit: number;
  now: Date;
}): Promise<readonly ClayRenderTaskRow[]>;
```

读取已过期的领取（租约超时；批量结算）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### limit

`number`

#### now

`Date`

## Returns

`Promise`\<readonly [`ClayRenderTaskRow`](../interfaces/ClayRenderTaskRow.md)[]\>
