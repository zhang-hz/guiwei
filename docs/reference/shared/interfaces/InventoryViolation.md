# Interface: InventoryViolation

库存不变量违规项；服务端映射 409/422。

## Properties

### code

```ts
readonly code: "STOCK_CONFLICT" | "UNIT_CHAIN_INVALID" | "LOT_STATE_INVALID";
```

稳定错误码：金额/数量冲突用 `STOCK_CONFLICT`，批次非法用 `LOT_STATE_INVALID`，单位链问题用 `UNIT_CHAIN_INVALID`。

***

### message

```ts
readonly message: string;
```

中文说明。
