# Function: createHomeNotifySummaryPort()

```ts
function createHomeNotifySummaryPort(notifications: NotificationService, uow: UnitOfWork): HomeNotifySummaryPort;
```

把通知服务适配为首页通知汇总端口（`HomeSummaryResponse.reminders/unreadCount`）。

## Parameters

### notifications

[`NotificationService`](../classes/NotificationService.md)

通知服务。

### uow

[`UnitOfWork`](../interfaces/UnitOfWork.md)

事务边界（首页使用连接池只读查询）。

## Returns

[`HomeNotifySummaryPort`](../interfaces/HomeNotifySummaryPort.md)

首页通知汇总端口。
