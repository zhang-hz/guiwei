# Type Alias: CapacityTarget

```ts
type CapacityTarget = 
  | {
  capacityOverride?: number | null;
  cellKind: CellKind;
  kind: "cell";
}
  | {
  capacityOverride?: number | null;
  containerKind: ContainerKind;
  kind: "container";
};
```

容量计算目标；格位按 `CellKind`，容器按 `ContainerKind`，容量覆盖值优先。

## Union Members

### Type Literal

```ts
{
  capacityOverride?: number | null;
  cellKind: CellKind;
  kind: "cell";
}
```

#### capacityOverride?

```ts
readonly capacityOverride?: number | null;
```

行级 `capacity` 覆盖值（件位）；缺省按类型默认值。

#### cellKind

```ts
readonly cellKind: CellKind;
```

格位类型。

#### kind

```ts
readonly kind: "cell";
```

目标为格位。

***

### Type Literal

```ts
{
  capacityOverride?: number | null;
  containerKind: ContainerKind;
  kind: "container";
}
```

#### capacityOverride?

```ts
readonly capacityOverride?: number | null;
```

`containers.capacity_points` 覆盖值（件位）；缺省按类型默认值。

#### containerKind

```ts
readonly containerKind: ContainerKind;
```

容器类型。

#### kind

```ts
readonly kind: "container";
```

目标为容器（顶层或子容器）。
