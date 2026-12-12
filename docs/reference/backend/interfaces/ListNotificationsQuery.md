# Interface: ListNotificationsQuery

列表查询入参。

## Properties

### cursor?

```ts
readonly cursor?: string;
```

游标。

***

### kind?

```ts
readonly kind?: 
  | "expired"
  | "system"
  | "expiring"
  | "inbox"
  | "low_stock"
  | "borrow_due"
  | "seasonal";
```

类型筛选。

***

### limit

```ts
readonly limit: number;
```

每页条数。

***

### state?

```ts
readonly state?: "read" | "unread" | "dismissed" | "handled";
```

状态筛选。
