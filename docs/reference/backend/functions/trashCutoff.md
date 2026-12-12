# Function: trashCutoff()

```ts
function trashCutoff(now: Date, retentionDays?: number): Date;
```

计算回收站到期截止时刻：`now - retentionDays` 之前软删的物品视为已到期。

## Parameters

### now

`Date`

当前时刻。

### retentionDays?

`number` = `TRASH_RETENTION_DAYS`

保留期（天，默认 [TRASH\_RETENTION\_DAYS](../variables/TRASH_RETENTION_DAYS.md)）。

## Returns

`Date`

截止时刻（早于该时刻的软删物品已到期）。
