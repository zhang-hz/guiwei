# Interface: HomeNotifySummaryPort

首页通知汇总端口：由 notify 模块实现（未读提醒卡与未读数）。

## Remarks

输出形状严格对应 `HomeSummaryResponse.reminders`（≤5）与 `notifications.unreadCount`；
首页不直接读 `notifications` 表，跨模块只经该端口（BIM-4）。

## Methods

### summary()

```ts
summary(scope: {
  familyId: string;
  memberId: string;
  userId: string;
}): Promise<{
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

读取首页通知汇总。

#### Parameters

##### scope

家庭/成员/用户作用域。

###### familyId

`string`

###### memberId

`string`

###### userId

`string`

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

未读提醒卡（≤5）与未读总数。
