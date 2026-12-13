# Interface: InventoryLot

批次（剩余量口径）：只关心数量与到期日。

## Properties

### createdAt?

```ts
readonly createdAt?: string | null;
```

创建时间（ISO-8601 UTC）；FEFO 同到期日的次序键，可空。

***

### expiresAt?

```ts
readonly expiresAt?: string | null;
```

到期日（`YYYY-MM-DD`，家庭时区自然日）；可空。

***

### id

```ts
readonly id: string;
```

批次 id。

***

### quantity

```ts
readonly quantity: number;
```

批次剩余数量（正整数，以库存计量单位计）；归零即删除批次行。
