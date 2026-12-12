# Interface: PlacementContainerNode

容器链节点；用于由物品的 `container_id` 推导有效放置祖先。

## Properties

### cellKey

```ts
readonly cellKey: string | null;
```

容器所在格位 key；容器本身待归位时为 `null`。

***

### id

```ts
readonly id: string;
```

容器 id。

***

### parentContainerId

```ts
readonly parentContainerId: string | null;
```

父容器 id；顶层容器为 `null`（容器嵌套深度 ≤1）。
