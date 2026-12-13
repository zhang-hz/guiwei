# Interface: FefoAllocation

单批次 FEFO 分配结果。

## Properties

### amount

```ts
readonly amount: number;
```

从该批次分配的数量（正整数）。

***

### expiresAt

```ts
readonly expiresAt: string | null;
```

该批次到期日（可空）。

***

### lotId

```ts
readonly lotId: string;
```

批次 id。
