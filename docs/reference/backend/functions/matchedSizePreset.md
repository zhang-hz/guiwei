# Function: matchedSizePreset()

```ts
function matchedSizePreset(widthDots: number, heightDots: number): string | null;
```

判断尺寸是否命中共享预设（供 UI/测试展示；不阻断自定义尺寸）。

## Parameters

### widthDots

`number`

宽（dots）。

### heightDots

`number`

高（dots）。

## Returns

`string` \| `null`

预设 id；自定义尺寸返回 null。
