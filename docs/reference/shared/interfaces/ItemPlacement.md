# Interface: ItemPlacement

物品放置派生结果；只读投影，不写回 `items`。

## Properties

### anchor

```ts
readonly anchor: "cell" | "root_container" | null;
```

有效祖先类型：格位、容器链根（落在格位上的容器）或 `null`（待归位）。

***

### containerDepth

```ts
readonly containerDepth: 0 | 1 | null;
```

物品所在容器的嵌套深度：0 = 顶层容器，1 = 子容器，`null` = 不在容器内。

***

### resolvedCellKey

```ts
readonly resolvedCellKey: string | null;
```

推导出的格位 key；直接位于格位时等于输入 `cellKey`，容器内时由容器链根给出。

***

### state

```ts
readonly state: PlacementState;
```

`placed` = 存在有效放置祖先；`inbox` = 待归位。
