# Function: formatLocationPath()

```ts
function formatLocationPath(input: LocationPathInput): string;
```

拼接完整位置路径。

## Parameters

### input

[`LocationPathInput`](../interfaces/LocationPathInput.md)

房间名、柜体名、格位标签、容器链与待归位标记。

## Returns

`string`

以 ` · ` 连接的非空片段；待归位时固定返回「待归位」。

## Example

```ts
`书房 · 抽屉柜 2 · 第 2 层 · 左 · 文件盒`
```
