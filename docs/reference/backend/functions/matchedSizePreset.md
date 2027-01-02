# Function: matchedSizePreset()

```ts
function matchedSizePreset(widthDots: number, heightDots: number): string | null;
```

判断尺寸是否命中唯一共享预设 60×40（供 UI/测试展示）。

## Parameters

### widthDots

`number`

宽（dots）。

### heightDots

`number`

高（dots）。

## Returns

`string` \| `null`

预设 id；非 60×40 返回 null。
