# Interface: InitialStockLotInput

初始批次入参（`CreateItemRequest.lots` 的规范化形状）。

## Properties

### batchNo?

```ts
readonly batchNo?: string | null;
```

批次号（可空）。

***

### expiresAt?

```ts
readonly expiresAt?: string | null;
```

到期自然日 `YYYY-MM-DD`（可空）。

***

### note?

```ts
readonly note?: string | null;
```

备注（可空）。

***

### quantity

```ts
readonly quantity: number;
```

批次数量（正整数）。
