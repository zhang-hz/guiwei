# Function: normalizeItemColor()

```ts
function normalizeItemColor(value: string | null | undefined): string | null;
```

归一物品颜色文本。

规则：trim 后空值 → null；`#RGB`/`#RRGGBB` → 大写 `#RRGGBB`；物品命名色表视图的
label/alias 大小写不敏感命中 → 规范 hex（`米色` 归一到常驻 `#D9C6A6`）；其余未知文本 → null。
旧数据 hex `#D8C7A4` 是合法 hex，原样保留并统一大写，不强制改写为常驻米色。
收纳盒柔和色等非物品命名颜色不在该视图的归一范围内。

## Parameters

### value

`string` \| `null` \| `undefined`

用户输入、AI 草稿或历史数据中的颜色文本；null/undefined 表示未设置。

## Returns

`string` \| `null`

规范大写 `#RRGGBB`；空值或未知颜色返回 null。本函数不抛错。
