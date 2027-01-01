# Function: itemColorLabel()

```ts
function itemColorLabel(value: string | null | undefined): string;
```

颜色值 → 中文展示名。

规则：hex 命中物品命名色表视图（含旧数据兼容标签）→ 中文 label；颜色名命中
（含大小写/单字/英文别名）→ 规范 label；未知非空文本（含非物品命名颜色）→ 原样 trim 返回；
空值 → 空串。

## Parameters

### value

`string` \| `null` \| `undefined`

颜色 hex、中文色名或历史自由文本；null/undefined 表示未设置。

## Returns

`string`

可展示文本；不抛错，未知自定义值原样返回。
