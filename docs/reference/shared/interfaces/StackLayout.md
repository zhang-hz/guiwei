# Interface: StackLayout

叠放布局结果；`slots` 按 `(layer, column)` 升序，`layerCount` 为归一化后的层数。

## Properties

### layerCount

```ts
readonly layerCount: number;
```

层数（无容器时为 0）。

***

### slots

```ts
readonly slots: readonly ContainerSlot[];
```

布局槽位（升序）。
