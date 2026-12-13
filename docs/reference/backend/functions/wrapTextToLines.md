# Function: wrapTextToLines()

```ts
function wrapTextToLines(
   text: string, 
   maxWidthDots: number, 
   maxLines: number, 
   sizePt: number, 
   family: "cjk" | "mono", 
   measure: LabelTextMeasure
): {
  lines: string[];
  truncated: boolean;
};
```

按可用宽度换行，并在超过最大行数时截断最后一行补 `…`。

## Parameters

### text

`string`

文本（可能为空）。

### maxWidthDots

`number`

单行可用宽（dots）。

### maxLines

`number`

最大行数（≥1）。

### sizePt

`number`

字号（pt）。

### family

`"cjk"` \| `"mono"`

字体族：cjk / mono。

### measure

[`LabelTextMeasure`](../type-aliases/LabelTextMeasure.md)

文本测量。

## Returns

```ts
{
  lines: string[];
  truncated: boolean;
}
```

行文本、是否截断。

### lines

```ts
lines: string[];
```

### truncated

```ts
truncated: boolean;
```

## Remarks

逐字符贪心；显式 `\n` 视为强制换行；截断按测量宽度回退字符直到能放下 `…`；
单个字符宽于整行时不渲染该字符（行留空）以避免越界，由调用方按空文本处理。
