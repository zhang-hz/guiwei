# Class: HomeService

首页聚合服务。

## Constructors

### Constructor

```ts
new HomeService(options: HomeServiceOptions): HomeService;
```

#### Parameters

##### options

[`HomeServiceOptions`](../interfaces/HomeServiceOptions.md)

配置、事务边界与模块 service。

#### Returns

`HomeService`

## Methods

### summary()

```ts
summary(scope: HomeScope): Promise<{
  ai: {
     enabled: boolean;
     memberAvailable: boolean;
     quota: number;
     usedThisMonth: number;
  };
  counts: {
     cabinets: number;
     expiring: number;
     inboxContainers: number;
     inboxItems: number;
     items: number;
     lowStock: number;
     rooms: number;
  };
  notifications: {
     unreadCount: number;
  };
  recentItems: {
     addedAt: string;
     id: string;
     locationText: string;
     name: string;
     thumbUrl: string | null;
  }[];
  reminders: {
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
}>;
```

读取首页聚合。

#### Parameters

##### scope

[`HomeScope`](../interfaces/HomeScope.md)

家庭作用域。

#### Returns

`Promise`\<\{
  `ai`: \{
     `enabled`: `boolean`;
     `memberAvailable`: `boolean`;
     `quota`: `number`;
     `usedThisMonth`: `number`;
  \};
  `counts`: \{
     `cabinets`: `number`;
     `expiring`: `number`;
     `inboxContainers`: `number`;
     `inboxItems`: `number`;
     `items`: `number`;
     `lowStock`: `number`;
     `rooms`: `number`;
  \};
  `notifications`: \{
     `unreadCount`: `number`;
  \};
  `recentItems`: \{
     `addedAt`: `string`;
     `id`: `string`;
     `locationText`: `string`;
     `name`: `string`;
     `thumbUrl`: `string` \| `null`;
  \}[];
  `reminders`: \{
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
\}\>

契约 `HomeSummaryResponse`。
