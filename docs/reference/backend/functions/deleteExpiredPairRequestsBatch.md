# Function: deleteExpiredPairRequestsBatch()

```ts
function deleteExpiredPairRequestsBatch(
   db: Queryable, 
   now: Date, 
   retentionHours?: number, 
   limit?: number
): Promise<number>;
```

清理过期/终结票据（保留窗口用于审计与排障）。

## Parameters

### db

`Queryable`

执行器。

### now

`Date`

当前时间。

### retentionHours?

`number` = `24`

终结/过期后保留小时数（默认 24）。

### limit?

`number` = `500`

单批上限。

## Returns

`Promise`\<`number`\>

实际删除行数。
