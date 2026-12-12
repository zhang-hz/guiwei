# Interface: FefoAllocationResult

FEFO 分配结果；`unallocated > 0` 表示库存不足（服务端映射 409 `STOCK_INSUFFICIENT`）。

## Properties

### allocations

```ts
readonly allocations: readonly FefoAllocation[];
```

按 FEFO 顺序的批次分配明细。

***

### ok

```ts
readonly ok: boolean;
```

是否完全满足请求量。

***

### unallocated

```ts
readonly unallocated: number;
```

未能分配的数量（0 表示库存充足）。
