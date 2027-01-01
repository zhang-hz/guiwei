# Function: normalizeNamedColor()

```ts
function normalizeNamedColor(value: string | null | undefined): string | null;
```

归一共享命名色板中的颜色文本。

规则：trim 后空值 → null；`#RGB`/`#RRGGBB` → 大写 `#RRGGBB`（保持未知 hex 原值，供旧数据保留）；
颜色名/别名大小写不敏感命中 → 规范可选 hex（`米色`/`beige`/`cream` 归一到常驻 `#D9C6A6`）；
其余未知文本 → null。对任何输入都不抛错。

## Parameters

### value

`string` \| `null` \| `undefined`

用户输入、AI 草稿或历史数据中的颜色文本；null/undefined 表示未设置。

## Returns

`string` \| `null`

规范大写 `#RRGGBB`；空值或未知颜色名返回 null。

## Remarks

这是共享命名色板的全量解析；入库写路径使用物品视图的 `normalizeItemColor`，
  取色器用全量值匹配当前选项。
