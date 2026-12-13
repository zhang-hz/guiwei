# Interface: InventoryItemRiskState

物品风险快照。

## Properties

### daysUntilExpiry

```ts
readonly daysUntilExpiry: number | null;
```

距家庭本地「今天」的自然日数（可空）。

***

### expired

```ts
readonly expired: boolean;
```

***

### expiresAt

```ts
readonly expiresAt: string | null;
```

最近到期日（`YYYY-MM-DD`，可空）。

***

### expiring

```ts
readonly expiring: boolean;
```

***

### expiryState

```ts
readonly expiryState: string;
```

到期派生状态（expired/expiring/ok/no_expiry）。

***

### itemId

```ts
readonly itemId: string;
```

***

### low

```ts
readonly low: boolean;
```

***

### remaining

```ts
readonly remaining: number;
```

当前剩余量。

***

### threshold

```ts
readonly threshold: number;
```

生效低库存阈值。
