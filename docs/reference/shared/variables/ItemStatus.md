# Variable: ItemStatus

```ts
const ItemStatus: ZodEnum<{
  discarded: "discarded";
  donated: "donated";
  lent: "lent";
  lost: "lost";
  stored: "stored";
  wishlist: "wishlist";
}>;
```

物品状态；`items.status`。状态与位置正交：借出/丢失不改变位置，待归位不是状态。
