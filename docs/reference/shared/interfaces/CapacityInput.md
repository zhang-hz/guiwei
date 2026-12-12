# Interface: CapacityInput

容量计算的输入：目标、目标内直接物品与直接子容器。

## Properties

### childContainers

```ts
readonly childContainers: readonly CapacityContainerLike[];
```

直接位于该目标内的容器（格位的顶层容器 / 容器的直接子容器）。

***

### directItems

```ts
readonly directItems: readonly CapacityItemLike[];
```

直接放置在该目标内的物品（不含容器内物品）。

***

### target

```ts
readonly target: CapacityTarget;
```

计算目标（格位或容器）。
