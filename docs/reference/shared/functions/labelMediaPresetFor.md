# Function: labelMediaPresetFor()

```ts
function labelMediaPresetFor(widthDots: number, heightDots: number): 
  | {
  heightMm: 30;
  paper: "gap";
  presetId: "media-40x30-gap";
  widthMm: 40;
}
  | {
  heightMm: 40;
  paper: "gap";
  presetId: "media-60x40-gap";
  widthMm: 60;
}
  | undefined;
```

按标签尺寸查找配对介质预设。

## Parameters

### widthDots

`number`

标签宽（dots）。

### heightDots

`number`

标签高（dots）。

## Returns

  \| \{
  `heightMm`: `30`;
  `paper`: `"gap"`;
  `presetId`: `"media-40x30-gap"`;
  `widthMm`: `40`;
\}
  \| \{
  `heightMm`: `40`;
  `paper`: `"gap"`;
  `presetId`: `"media-60x40-gap"`;
  `widthMm`: `60`;
\}
  \| `undefined`

命中尺寸对应的介质预设；不支持返回 `undefined`。

## Remarks

40×30 → media-40x30-gap；60×40 → media-60x40-gap。
