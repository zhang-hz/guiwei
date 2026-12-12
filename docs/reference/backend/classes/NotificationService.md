# Class: NotificationService

通知服务。

## Constructors

### Constructor

```ts
new NotificationService(): NotificationService;
```

#### Returns

`NotificationService`

## Methods

### clearAll()

```ts
clearAll(
   executor: SqlExecutor, 
   viewer: NotifyViewer, 
   audit: ClearNotificationsAudit
): Promise<{
  deleted: number;
}>;
```

清空当前成员可见的通知（家庭广播 + 直接发给本人；幂等）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

##### viewer

[`NotifyViewer`](../interfaces/NotifyViewer.md)

查看者作用域。

##### audit

[`ClearNotificationsAudit`](../interfaces/ClearNotificationsAudit.md)

操作者与请求链路（写入 `audit_logs`）。

#### Returns

`Promise`\<\{
  `deleted`: `number`;
\}\>

契约 `ClearNotificationsResponse`；重复清空 `deleted=0`。

#### Remarks

删除而非状态迁移：已读/未读/已忽略一并清除；成员静默类型只影响展示，
不改变清空边界。审计与删除同事务写入，只记录删除数量与结果，不记录通知内容。

***

### create()

```ts
create(executor: SqlExecutor, input: CreateNotificationInput): Promise<NotificationRow | null>;
```

创建通知（幂等；同 `(family_id, member_id, dedupe_key)` 已存在时跳过）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器（与触发它的业务写/任务同事务）。

##### input

[`CreateNotificationInput`](../interfaces/CreateNotificationInput.md)

通知内容与去重键。

#### Returns

`Promise`\<[`NotificationRow`](../interfaces/NotificationRow.md) \| `null`\>

新行或 null（已存在）。

***

### dismiss()

```ts
dismiss(
   executor: SqlExecutor, 
   viewer: NotifyViewer, 
   notificationId: string
): Promise<{
  notification: {
     body: string | null;
     createdAt: string;
     id: string;
     kind:   | "expired"
        | "system"
        | "expiring"
        | "inbox"
        | "low_stock"
        | "borrow_due"
        | "seasonal";
     readAt: string | null;
     state: "read" | "unread" | "dismissed" | "handled";
     target: {
        eventStatus?: string | null;
        id: string | null;
        jobType?: string | null;
        modelId?: string | null;
        objectName?: string | null;
        objectType?: string | null;
        occurrences?: number;
        runId?: string | null;
        type: string | null;
     };
     title: string;
  };
}>;
```

忽略单条通知（进入 dismiss 免打扰窗口；重复提交幂等）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

##### viewer

[`NotifyViewer`](../interfaces/NotifyViewer.md)

查看者作用域。

##### notificationId

`string`

通知 id。

#### Returns

`Promise`\<\{
  `notification`: \{
     `body`: `string` \| `null`;
     `createdAt`: `string`;
     `id`: `string`;
     `kind`:   \| `"expired"`
        \| `"system"`
        \| `"expiring"`
        \| `"inbox"`
        \| `"low_stock"`
        \| `"borrow_due"`
        \| `"seasonal"`;
     `readAt`: `string` \| `null`;
     `state`: `"read"` \| `"unread"` \| `"dismissed"` \| `"handled"`;
     `target`: \{
        `eventStatus?`: `string` \| `null`;
        `id`: `string` \| `null`;
        `jobType?`: `string` \| `null`;
        `modelId?`: `string` \| `null`;
        `objectName?`: `string` \| `null`;
        `objectType?`: `string` \| `null`;
        `occurrences?`: `number`;
        `runId?`: `string` \| `null`;
        `type`: `string` \| `null`;
     \};
     `title`: `string`;
  \};
\}\>

契约 `NotificationResponse`。

#### Throws

[NotifyDomainError](NotifyDomainError.md) 不存在/跨家庭（404）。

***

### homeSummary()

```ts
homeSummary(executor: SqlExecutor, viewer: NotifyViewer): Promise<{
  reminders: readonly {
     body: string | null;
     createdAt: string;
     id: string;
     kind:   | "expired"
        | "system"
        | "expiring"
        | "inbox"
        | "low_stock"
        | "borrow_due"
        | "seasonal";
     readAt: string | null;
     state: "read" | "unread" | "dismissed" | "handled";
     target: {
        eventStatus?: string | null;
        id: string | null;
        jobType?: string | null;
        modelId?: string | null;
        objectName?: string | null;
        objectType?: string | null;
        occurrences?: number;
        runId?: string | null;
        type: string | null;
     };
     title: string;
  }[];
  unreadCount: number;
}>;
```

首页提醒卡与未读数（与 `/notify/notifications` 同口径）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/池执行器。

##### viewer

[`NotifyViewer`](../interfaces/NotifyViewer.md)

查看者作用域。

#### Returns

`Promise`\<\{
  `reminders`: readonly \{
     `body`: `string` \| `null`;
     `createdAt`: `string`;
     `id`: `string`;
     `kind`:   \| `"expired"`
        \| `"system"`
        \| `"expiring"`
        \| `"inbox"`
        \| `"low_stock"`
        \| `"borrow_due"`
        \| `"seasonal"`;
     `readAt`: `string` \| `null`;
     `state`: `"read"` \| `"unread"` \| `"dismissed"` \| `"handled"`;
     `target`: \{
        `eventStatus?`: `string` \| `null`;
        `id`: `string` \| `null`;
        `jobType?`: `string` \| `null`;
        `modelId?`: `string` \| `null`;
        `objectName?`: `string` \| `null`;
        `objectType?`: `string` \| `null`;
        `occurrences?`: `number`;
        `runId?`: `string` \| `null`;
        `type`: `string` \| `null`;
     \};
     `title`: `string`;
  \}[];
  `unreadCount`: `number`;
\}\>

最近未读提醒卡（≤5）与未读总数。

***

### list()

```ts
list(
   executor: SqlExecutor, 
   viewer: NotifyViewer, 
   query: ListNotificationsQuery
): Promise<{
  hasMore: boolean;
  items: {
     body: string | null;
     createdAt: string;
     id: string;
     kind:   | "expired"
        | "system"
        | "expiring"
        | "inbox"
        | "low_stock"
        | "borrow_due"
        | "seasonal";
     readAt: string | null;
     state: "read" | "unread" | "dismissed" | "handled";
     target: {
        eventStatus?: string | null;
        id: string | null;
        jobType?: string | null;
        modelId?: string | null;
        objectName?: string | null;
        objectType?: string | null;
        occurrences?: number;
        runId?: string | null;
        type: string | null;
     };
     title: string;
  }[];
  nextCursor: string | null;
  unreadCount: number;
}>;
```

通知列表（游标分页，新到旧）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/池执行器。

##### viewer

[`NotifyViewer`](../interfaces/NotifyViewer.md)

查看者作用域。

##### query

[`ListNotificationsQuery`](../interfaces/ListNotificationsQuery.md)

状态/类型筛选与游标。

#### Returns

`Promise`\<\{
  `hasMore`: `boolean`;
  `items`: \{
     `body`: `string` \| `null`;
     `createdAt`: `string`;
     `id`: `string`;
     `kind`:   \| `"expired"`
        \| `"system"`
        \| `"expiring"`
        \| `"inbox"`
        \| `"low_stock"`
        \| `"borrow_due"`
        \| `"seasonal"`;
     `readAt`: `string` \| `null`;
     `state`: `"read"` \| `"unread"` \| `"dismissed"` \| `"handled"`;
     `target`: \{
        `eventStatus?`: `string` \| `null`;
        `id`: `string` \| `null`;
        `jobType?`: `string` \| `null`;
        `modelId?`: `string` \| `null`;
        `objectName?`: `string` \| `null`;
        `objectType?`: `string` \| `null`;
        `occurrences?`: `number`;
        `runId?`: `string` \| `null`;
        `type`: `string` \| `null`;
     \};
     `title`: `string`;
  \}[];
  `nextCursor`: `string` \| `null`;
  `unreadCount`: `number`;
\}\>

契约 `NotificationListResponse`。

#### Throws

[NotifyDomainError](NotifyDomainError.md) 游标非法（400 INVALID_CURSOR）。

***

### markRead()

```ts
markRead(
   executor: SqlExecutor, 
   viewer: NotifyViewer, 
   notificationId: string, 
   now: Date
): Promise<{
  notification: {
     body: string | null;
     createdAt: string;
     id: string;
     kind:   | "expired"
        | "system"
        | "expiring"
        | "inbox"
        | "low_stock"
        | "borrow_due"
        | "seasonal";
     readAt: string | null;
     state: "read" | "unread" | "dismissed" | "handled";
     target: {
        eventStatus?: string | null;
        id: string | null;
        jobType?: string | null;
        modelId?: string | null;
        objectName?: string | null;
        objectType?: string | null;
        occurrences?: number;
        runId?: string | null;
        type: string | null;
     };
     title: string;
  };
}>;
```

标记单条已读（重复提交幂等）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

##### viewer

[`NotifyViewer`](../interfaces/NotifyViewer.md)

查看者作用域。

##### notificationId

`string`

通知 id。

##### now

`Date`

当前时刻（测试注入）。

#### Returns

`Promise`\<\{
  `notification`: \{
     `body`: `string` \| `null`;
     `createdAt`: `string`;
     `id`: `string`;
     `kind`:   \| `"expired"`
        \| `"system"`
        \| `"expiring"`
        \| `"inbox"`
        \| `"low_stock"`
        \| `"borrow_due"`
        \| `"seasonal"`;
     `readAt`: `string` \| `null`;
     `state`: `"read"` \| `"unread"` \| `"dismissed"` \| `"handled"`;
     `target`: \{
        `eventStatus?`: `string` \| `null`;
        `id`: `string` \| `null`;
        `jobType?`: `string` \| `null`;
        `modelId?`: `string` \| `null`;
        `objectName?`: `string` \| `null`;
        `objectType?`: `string` \| `null`;
        `occurrences?`: `number`;
        `runId?`: `string` \| `null`;
        `type`: `string` \| `null`;
     \};
     `title`: `string`;
  \};
\}\>

契约 `NotificationResponse`。

#### Throws

[NotifyDomainError](NotifyDomainError.md) 不存在/跨家庭（404）。

***

### readAll()

```ts
readAll(
   executor: SqlExecutor, 
   viewer: NotifyViewer, 
   now: Date
): Promise<number>;
```

全部标记已读（成员静默类型保持未读，不被批量改写）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

##### viewer

[`NotifyViewer`](../interfaces/NotifyViewer.md)

查看者作用域。

##### now

`Date`

已读时间。

#### Returns

`Promise`\<`number`\>

更新行数。

***

### unreadCount()

```ts
unreadCount(executor: SqlExecutor, viewer: NotifyViewer): Promise<number>;
```

未读总数（与列表 `unreadCount` 同口径）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/池执行器。

##### viewer

[`NotifyViewer`](../interfaces/NotifyViewer.md)

查看者作用域。

#### Returns

`Promise`\<`number`\>

未读通知数。
