# Interface: NotificationRow

`notifications` 行（只追加语义：状态迁移只改 state/read_at）。

## Properties

### body

```ts
readonly body: string | null;
```

***

### created\_at

```ts
readonly created_at: Date;
```

***

### dedupe\_key

```ts
readonly dedupe_key: string;
```

***

### family\_id

```ts
readonly family_id: string;
```

***

### id

```ts
readonly id: string;
```

***

### kind

```ts
readonly kind: 
  | "expired"
  | "system"
  | "expiring"
  | "inbox"
  | "low_stock"
  | "borrow_due"
  | "seasonal";
```

***

### member\_id

```ts
readonly member_id: string | null;
```

***

### read\_at

```ts
readonly read_at: Date | null;
```

***

### state

```ts
readonly state: "read" | "unread" | "dismissed" | "handled";
```

***

### target\_id

```ts
readonly target_id: string | null;
```

***

### target\_type

```ts
readonly target_type: string | null;
```

***

### title

```ts
readonly title: string;
```
