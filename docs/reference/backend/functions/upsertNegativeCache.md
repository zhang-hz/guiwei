# Function: upsertNegativeCache()

```ts
function upsertNegativeCache(executor: SqlExecutor, input: {
  barcode: string;
  expiresAt: Date;
  fetchedAt: Date;
  payload: Readonly<Record<string, unknown>>;
  source: string;
}): Promise<void>;
```

写入或覆盖未收录负缓存。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

系统事务执行器。

### input

条码、来源、最小 payload、取得时间与到期时间（应用层固定 7 天）。

#### barcode

`string`

#### expiresAt

`Date`

#### fetchedAt

`Date`

#### payload

`Readonly`\<`Record`\<`string`, `unknown`\>\>

#### source

`string`

## Returns

`Promise`\<`void`\>
