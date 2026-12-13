# Variable: ITEM\_TRANSITIONS

```ts
const ITEM_TRANSITIONS: TransitionMap<ItemStatus>;
```

物品状态迁移；位置与状态正交——借出/丢失不改变位置，`discarded/donated` 保留历史并软删。
`lent` 只能由借出接口写入，归还置回 `stored`。
