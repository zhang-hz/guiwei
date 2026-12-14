# Function: normalizeItemColor()

```ts
function normalizeItemColor(value: string | null | undefined): string | null;
```

归一物品颜色文本。

规则：trim 后空值 → null；`#RGB`/`#RRGGBB` → 大写 `#RRGGBB`；颜色表 label/alias
大小写不敏感命中 → 表内 hex；其余未知文本 → null（由调用方决定保留原值还是回退）。

## Parameters

### value

`string` \| `null` \| `undefined`

用户输入、AI 草稿或历史数据中的颜色文本；null/undefined 表示未设置。

## Returns

`string` \| `null`

规范大写 `#RRGGBB`；空值或未知颜色返回 null。本函数不抛错。
