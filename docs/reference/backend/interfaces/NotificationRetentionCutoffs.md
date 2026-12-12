# Interface: NotificationRetentionCutoffs

通知清理截止时刻（按状态分组）。

## Properties

### readBefore

```ts
readonly readBefore: Date;
```

已读/忽略/已处理状态的保留截止时刻：`COALESCE(read_at, created_at)` 早于该时刻才删除。

***

### unreadBefore

```ts
readonly unreadBefore: Date;
```

未读状态的保留截止时刻：`created_at` 早于该时刻才删除。
