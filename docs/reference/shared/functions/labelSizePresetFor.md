# Function: labelSizePresetFor()

```ts
function labelSizePresetFor(widthDots: number, heightDots: number): 
  | {
  heightDots: 240;
  presetId: "size-40x30";
  widthDots: 320;
}
  | {
  heightDots: 320;
  presetId: "size-60x40";
  widthDots: 480;
}
  | undefined;
```

按标签尺寸查找支持的尺寸预设。

## Parameters

### widthDots

`number`

标签宽（dots）。

### heightDots

`number`

标签高（dots）。

## Returns

  \| \{
  `heightDots`: `240`;
  `presetId`: `"size-40x30"`;
  `widthDots`: `320`;
\}
  \| \{
  `heightDots`: `320`;
  `presetId`: `"size-60x40"`;
  `widthDots`: `480`;
\}
  \| `undefined`

命中的尺寸预设；不支持返回 `undefined`。
