# Function: lineHeightDotsFor()

```ts
function lineHeightDotsFor(sizePt: number): number;
```

字号对应的行高（dots）。

## Parameters

### sizePt

`number`

字号（pt）；越界时按公式 round(1.25×pt×203/72) 兜底（校验层会先拦截越界）。

## Returns

`number`

行高（整数 dots）。
