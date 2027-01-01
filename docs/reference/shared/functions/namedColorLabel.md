# Function: namedColorLabel()

```ts
function namedColorLabel(value: string | null | undefined): string | null;
```

把命名颜色文本解析为共享命名色板中的中文名。

规则：hex 命中全量命名色表（含旧数据兼容标签）→ 中文 label；颜色名/别名命中 → 规范 label；
未知颜色、未命名 hex 或空值 → null。不会回显 hex。

## Parameters

### value

`string` \| `null` \| `undefined`

颜色 hex、中文色名或历史自由文本；null/undefined 表示未设置。

## Returns

`string` \| `null`

已知中文色名；未知、空值返回 null。本函数不抛错。

## Remarks

这是共享命名色板的全量解析；物品/收纳盒标签读取使用各自色表视图的解析器，
  以保留颜色标签的实体边界。
