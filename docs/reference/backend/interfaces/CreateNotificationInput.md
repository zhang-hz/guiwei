# Interface: CreateNotificationInput

创建通知入参（内部服务调用；无 HTTP 入口）。

## Properties

### body?

```ts
readonly body?: string | null;
```

正文（可空）。

***

### createdAt?

```ts
readonly createdAt?: Date;
```

创建时刻（扫描任务按注入时钟写入，保证免打扰窗口按任务时间而非数据库时间计算）。

***

### dedupeKey

```ts
readonly dedupeKey: string;
```

去重键（`kind:targetId:windowIndex`）：
同一家庭/成员/窗口内重复创建被唯一索引吞掉（幂等），不重复打扰。

***

### familyId

```ts
readonly familyId: string;
```

家庭 id。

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

通知类型。

***

### memberId

```ts
readonly memberId: string | null;
```

目标成员；`null` 表示家庭广播。

***

### targetId?

```ts
readonly targetId?: string | null;
```

关联对象 id。

***

### targetType?

```ts
readonly targetType?: string | null;
```

关联对象类型（如 `item`/`items`/`model`）。

***

### title

```ts
readonly title: string;
```

标题（短句）。
