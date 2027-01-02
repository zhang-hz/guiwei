# Function: defaultMediaProfile()

```ts
function defaultMediaProfile(size?: {
  heightDots: number;
  widthDots: number;
}): {
  calibratedAt: string | null;
  material: "thermal" | "synthetic";
  note: string;
  offsetDots: {
     x: number;
     y: number;
  };
  paper: "gap" | "continuous";
  presetId: "media-40x30-gap" | "media-60x40-gap";
  print: {
     heightCorrectionPermille: number;
     heightMm: number;
     widthCorrectionPermille: number;
     widthMm: number;
  };
};
```

按尺寸生成默认介质档案。

## Parameters

### size?

标签画布尺寸（dots）；缺省为 40×30。

#### heightDots

`number`

#### widthDots

`number`

## Returns

对应尺寸的缝标介质档案；`print` 为未校准的标称指引值。

### calibratedAt

```ts
calibratedAt: string | null;
```

最近校准时间（ISO-8601 UTC，可空）。

### material

```ts
material: "thermal" | "synthetic";
```

材质：热敏 / 合成（只影响提示）。

### note

```ts
note: string;
```

校准备注（≤120 字符，可空串）。

### offsetDots

```ts
offsetDots: {
  x: number;
  y: number;
};
```

走纸偏移记录（dots，-24..24）；不参与渲染与 renderKey。

#### offsetDots.x

```ts
x: number;
```

#### offsetDots.y

```ts
y: number;
```

### paper

```ts
paper: "gap" | "continuous";
```

纸张形态：缝标 / 连续纸。

### presetId

```ts
presetId: "media-40x30-gap" | "media-60x40-gap" = LabelMediaPresetId;
```

介质预设 id（40×30 / 60×40 缝标，必须与模板尺寸成对）。

### print

```ts
print: {
  heightCorrectionPermille: number;
  heightMm: number;
  widthCorrectionPermille: number;
  widthMm: number;
} = LabelMediaPrint;
```

打印指引数值与校准修正。

#### print.heightCorrectionPermille

```ts
heightCorrectionPermille: number;
```

高度修正（千分比）：-100..100。

#### print.heightMm

```ts
heightMm: number;
```

指引中在汉码 App 输入的标签高（mm，1 位小数；范围见 LABEL\_PRINT\_GUIDE\_MM\_LIMITS）。

#### print.widthCorrectionPermille

```ts
widthCorrectionPermille: number;
```

宽度修正（千分比）：-100..100（±10%），来自首张测量协议，最多修正 2 次。

#### print.widthMm

```ts
widthMm: number;
```

指引中在汉码 App 输入的标签宽（mm，= 标称 mm × 校准修正，1 位小数；范围见 LABEL\_PRINT\_GUIDE\_MM\_LIMITS）。

## Throws

RangeError 尺寸不在支持预设内。
