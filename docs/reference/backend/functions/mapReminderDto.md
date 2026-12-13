# Function: mapReminderDto()

```ts
function mapReminderDto(row: ReminderRow): {
  enabled: boolean;
  id: string;
  lastRunAt: string | null;
  nextRunAt: string | null;
  type:   | "expired"
     | "expiring"
     | "inbox"
     | "low_stock"
     | "borrow_due"
     | "seasonal";
  updatedAt: string;
};
```

行 → 共享 `Reminder` DTO。

## Parameters

### row

[`ReminderRow`](../interfaces/ReminderRow.md)

## Returns

### enabled

```ts
enabled: boolean;
```

唯一开关（家庭级是否生成该类提醒）。

### id

```ts
id: string;
```

提醒 id。

### lastRunAt

```ts
lastRunAt: string | null;
```

上次扫描时间（UTC，可空）。

### nextRunAt

```ts
nextRunAt: string | null;
```

下次扫描时间（UTC，可空）。

### type

```ts
type: 
  | "expired"
  | "expiring"
  | "inbox"
  | "low_stock"
  | "borrow_due"
  | "seasonal" = ReminderType;
```

提醒类型。

### updatedAt

```ts
updatedAt: string = Timestamp;
```

更新时间（UTC）。
