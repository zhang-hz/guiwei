# Function: matchedSizePreset()

```ts
function matchedSizePreset(widthDots: number, heightDots: number): string | null;
```

判断尺寸是否命中支持的共享尺寸预设（40×30 / 60×40；供 UI/测试展示）。

## Parameters

### widthDots

`number`

宽（dots）。

### heightDots

`number`

高（dots）。

## Returns

`string` \| `null`

预设 id；不支持的尺寸返回 null。
