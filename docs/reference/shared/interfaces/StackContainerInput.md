# Interface: StackContainerInput

布局计算的输入容器：只依赖标识、placement（或旧 stackIndex）与创建时间排序键。

## Properties

### createdAt?

```ts
readonly createdAt?: string | null;
```

创建时间（ISO-8601）；同层 column 相同时的稳定排序键。

***

### id

```ts
readonly id: string;
```

容器 id。

***

### placement?

```ts
readonly placement?: StackPlacement | null;
```

叠放坐标；迁移数据可能缺失。

***

### stackIndex?

```ts
readonly stackIndex?: number | null;
```

旧数据单列叠放序号；仅读取兼容，等价于 `{layer: stackIndex, column: 0, units: 1}`。
