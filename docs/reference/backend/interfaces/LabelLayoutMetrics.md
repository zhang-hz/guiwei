# Interface: LabelLayoutMetrics

按标签尺寸解析的版式几何。

## Remarks

由共享尺寸/介质预设与 QR profile 派生；未支持尺寸解析为 `null`，由调用方阻断。

## Properties

### heightDots

```ts
readonly heightDots: number;
```

画布高（dots）。

***

### presetId

```ts
readonly presetId: "size-40x30" | "size-60x40";
```

尺寸预设 id（`size-40x30` / `size-60x40`）。

***

### qrBoxDots

```ts
readonly qrBoxDots: number;
```

QR 含静区盒边长 dots（40×30=123，60×40=205）。

***

### qrModuleDots

```ts
readonly qrModuleDots: number;
```

QR 单模块 dots（40×30=3，60×40=5）。

***

### qrOriginDots

```ts
readonly qrOriginDots: number;
```

QR 盒左上 x/y（dots，恒为 12）。

***

### qrQuietZoneDots

```ts
readonly qrQuietZoneDots: number;
```

QR 每边静区 dots（2 模块）。

***

### qrSymbolOriginDots

```ts
readonly qrSymbolOriginDots: number;
```

QR 可见符号左上偏移（盒原点 + 静区）；standard 名称顶部与 minimal 名称区顶部。

***

### rightColumnOffset

```ts
readonly rightColumnOffset: number;
```

右列宽 = 宽 − rightColumnOffset（x + 16 右安全边）。

***

### rightColumnX

```ts
readonly rightColumnX: number;
```

右侧文本列 x（QR 盒右沿 + 8）。

***

### standardLayout

```ts
readonly standardLayout: LabelStandardLayoutStrategy;
```

standard 字段落位策略。

***

### widthDots

```ts
readonly widthDots: number;
```

画布宽（dots）。
