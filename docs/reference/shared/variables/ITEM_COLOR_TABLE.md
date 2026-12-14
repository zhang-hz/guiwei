# Variable: ITEM\_COLOR\_TABLE

```ts
const ITEM_COLOR_TABLE: readonly ItemColorEntry[];
```

物品规范色表。

前 8 项是设计色板的 curated 色，顺序与既有取色器完全一致；其后 14 项是常用色，
只参与色名归一与中文展示。新增颜色时保持“hex/label/alias 全局唯一”。
