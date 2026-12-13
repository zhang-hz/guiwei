# Interface: InventoryStateValidation

库存不变量校验结果。

## Properties

### ok

```ts
readonly ok: boolean;
```

全部不变量是否成立。

***

### violations

```ts
readonly violations: readonly InventoryViolation[];
```

违规项；成立时为空数组。
