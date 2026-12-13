# Function: notificationRetentionCutoffs()

```ts
function notificationRetentionCutoffs(now: Date, options?: {
  readDays?: number;
  unreadDays?: number;
}): NotificationRetentionCutoffs;
```

计算通知清理截止时刻。

## Parameters

### now

`Date`

判定基准时刻（活库清理传当前时间）。

### options?

保留期覆盖（天）；缺省取文档默认值 90/180。

#### readDays?

`number`

#### unreadDays?

`number`

## Returns

[`NotificationRetentionCutoffs`](../interfaces/NotificationRetentionCutoffs.md)

已读与未读两组截止时刻。
