# Function: insertAuditLog()

```ts
function insertAuditLog(
   db: Queryable, 
   input: AuditInput, 
   now: Date
): Promise<void>;
```

写入审计日志（认证/家庭域高敏操作；同事务写入）。

## Parameters

### db

`Queryable`

### input

[`AuditInput`](../interfaces/AuditInput.md)

### now

`Date`

## Returns

`Promise`\<`void`\>
