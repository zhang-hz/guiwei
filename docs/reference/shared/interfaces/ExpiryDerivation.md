# Interface: ExpiryDerivation

到期派生结果。

## Properties

### daysUntilExpiry

```ts
readonly daysUntilExpiry: number | null;
```

距「今天」的自然日天数：负数为已过期天数；无有效期时为 `null`。

***

### expiresAt

```ts
readonly expiresAt: string | null;
```

参与判定的最近到期日（`YYYY-MM-DD`）；无有效期时为 `null`。

***

### source

```ts
readonly source: "item" | "none" | "lots";
```

判定来源：批次、物品级有效期或都没有。

***

### state

```ts
readonly state: ExpiryState;
```

最严重状态。
