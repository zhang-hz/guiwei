# Interface: ListNotificationsInput

通知列表筛选与游标。

## Properties

### cursor?

```ts
readonly cursor?: 
  | {
  createdAt: string;
  id: string;
}
  | null;
```

上一页最后一条的 `(created_at, id)`；首页不传。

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

每页条数（1–100）。

***

### state?

```ts
readonly state?: "read" | "unread" | "dismissed" | "handled";
```

状态筛选。
