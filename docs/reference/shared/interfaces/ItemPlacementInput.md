# Interface: ItemPlacementInput

物品位置派生输入：位置三元组中与派生相关的字段 + 容器链。

## Properties

### cellKey

```ts
readonly cellKey: string | null;
```

物品直接所在格位 key；位于容器内时为 `null`。

***

### containerChain

```ts
readonly containerChain: readonly PlacementContainerNode[];
```

从直接容器到根的容器链（最多两层）；缺失节点表示无法证明有效祖先。

***

### containerId

```ts
readonly containerId: string | null;
```

物品所在容器 id；不属于任何容器时为 `null`。
