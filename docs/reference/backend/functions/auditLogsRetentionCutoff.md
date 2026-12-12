# Function: auditLogsRetentionCutoff()

```ts
function auditLogsRetentionCutoff(now: Date, days?: number): Date;
```

计算审计清理截止时刻。

## Parameters

### now

`Date`

判定基准时刻（活库清理传当前时间）。

### days?

`number` = `DEFAULT_AUDIT_LOGS_RETENTION_DAYS`

保留期（天）；缺省 365。

## Returns

`Date`

`created_at` 早于该时刻的审计行才删除。
