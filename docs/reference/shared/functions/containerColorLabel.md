# Function: containerColorLabel()

```ts
function containerColorLabel(value: string | null | undefined): string | null;
```

把收纳盒颜色值映射为中文名。

规则：hex 命中收纳盒命名色表视图（含旧数据兼容标签）→ 中文色名；颜色名/别名大小写不敏感
命中 → 规范色名；未知、空值或非收纳盒命名颜色 → `null`。绝不回显 hex。

## Parameters

### value

`string` \| `null` \| `undefined`

颜色值：共享命名色板的 hex（大小写不敏感，可带首尾空白）或已知中文色名/别名。

## Returns

`string` \| `null`

已知中文色名；未知、空值或非色板颜色返回 `null`。

## Remarks

只解析收纳盒色表视图；物品设计色等非收纳盒可选颜色返回 `null`，保持颜色标签的实体边界。
