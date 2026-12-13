# Interface: LabelTextSlot

文本槽位：坐标/尺寸为整数 dots，`lines` 为换行后的可见文本。

## Properties

### align

```ts
readonly align: "left" | "center";
```

对齐（居中时渲染层按实测宽度居中）。

***

### displayColumns

```ts
readonly displayColumns: number;
```

文本实际显示宽度（显示列，=displayWidth(原文截断后文本)）。

***

### fontPt

```ts
readonly fontPt: number;
```

字号（pt）。

***

### h

```ts
h: number;
```

高（dots）。

***

### id

```ts
readonly id: LabelTextSlotId;
```

槽位标识。

***

### lineHeightDots

```ts
readonly lineHeightDots: number;
```

行高（dots）。

***

### lines

```ts
readonly lines: readonly string[];
```

换行后的行文本（可能因宽度截断而以 `…` 结束）。

***

### maxLines

```ts
readonly maxLines: number;
```

最大行数。

***

### truncated

```ts
readonly truncated: boolean;
```

是否发生截断。

***

### w

```ts
readonly w: number;
```

宽（dots）。

***

### x

```ts
readonly x: number;
```

左（dots）。

***

### y

```ts
y: number;
```

顶（dots）。
