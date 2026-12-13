# Function: capacityOf()

```ts
function capacityOf(input: CapacityInput): {
  capacityPoints: number;
  displayOnly: true;
  over: number;
  usedPoints: number;
};
```

生成容量展示对象。

## Parameters

### input

[`CapacityInput`](../interfaces/CapacityInput.md)

目标、直接物品与直接子容器。

## Returns

`Capacity`：`usedPoints`（已用件位）、`capacityPoints`（配置容量）、
`over`（`max(0, usedPoints - capacityPoints)`，仅展示）与 `displayOnly: true`。

### capacityPoints

```ts
capacityPoints: number;
```

配置容量（件位；来自格位/容器/行配置或类型默认值）。

### displayOnly

```ts
displayOnly: true;
```

固定标记：容量值只用于展示，不构成写入限制。

### over

```ts
over: number;
```

超出件位（`max(0, usedPoints - capacityPoints)`，仅展示）。

### usedPoints

```ts
usedPoints: number;
```

已用件位（派生值，不落库；最多 1 位小数）。

## Remarks

`over > 0` 只表示展示占用超出配置容量，不构成写入限制（ADR-131）。
