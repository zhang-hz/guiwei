# Function: containerColorLabel()

```ts
function containerColorLabel(value: string | null | undefined): string | null;
```

把收纳盒颜色值映射为中文名。

## Parameters

### value

`string` \| `null` \| `undefined`

颜色值：六色色板的 hex（大小写不敏感，可带首尾空白）或已知中文色名。

## Returns

`string` \| `null`

已知中文色名；未知、空值或非色板 hex 返回 `null`（不回显 hex）。

## Remarks

只查本模块六色表；不读取物品色表，不把未知颜色原名当展示名。
