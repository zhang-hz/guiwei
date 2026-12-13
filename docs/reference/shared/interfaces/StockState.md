# Interface: StockState

库存派生状态；供提醒扫描、首页聚合与物品卡片消费。

## Properties

### daysUntilExpiry

```ts
readonly daysUntilExpiry: number | null;
```

距今天的自然日天数（负数表示已过期）；无有效期时为 `null`。

***

### expired

```ts
readonly expired: boolean;
```

是否已过期（`expiry === 'expired'` 的便捷字段）。

***

### expiresAt

```ts
readonly expiresAt: string | null;
```

最近到期日；无有效期时为 `null`。

***

### expiring

```ts
readonly expiring: boolean;
```

是否临期（`expiry === 'expiring'` 的便捷字段）。

***

### expiry

```ts
readonly expiry: ExpiryState;
```

到期状态（最严重项）。

***

### expirySource

```ts
readonly expirySource: "item" | "none" | "lots";
```

到期判定来源。

***

### low

```ts
readonly low: boolean;
```

是否低库存；无库存记录时恒为 `false`。

***

### remaining

```ts
readonly remaining: number | null;
```

当前剩余量；无库存记录时为 `null`。

***

### threshold

```ts
readonly threshold: number | null;
```

生效的低库存阈值；无库存记录时为 `null`。
