# Interface: ReminderRow

`reminders` 行（家庭级提醒规则；阈值与窗口不落本表）。

## Properties

### created\_at

```ts
readonly created_at: Date;
```

***

### enabled

```ts
readonly enabled: boolean;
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

### last\_run\_at

```ts
readonly last_run_at: Date | null;
```

***

### next\_run\_at

```ts
readonly next_run_at: Date | null;
```

***

### rule

```ts
readonly rule: Readonly<Record<string, unknown>>;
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

### type

```ts
readonly type: 
  | "expired"
  | "expiring"
  | "inbox"
  | "low_stock"
  | "borrow_due"
  | "seasonal";
```

***

### updated\_at

```ts
readonly updated_at: Date;
```
