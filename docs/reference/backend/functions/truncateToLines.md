# Function: truncateToLines()

```ts
function truncateToLines(
   text: string, 
   columnsPerLine: number, 
   maxLines: number
): {
  text: string;
  truncated: boolean;
};
```

按显示列截断文本。

## Parameters

### text

`string`

原文。

### columnsPerLine

`number`

单行容量（显示列）。

### maxLines

`number`

最大行数（1–3）。

## Returns

```ts
{
  text: string;
  truncated: boolean;
}
```

截断后的文本与是否截断；截断时把省略号计入最后一行的可用列。

### text

```ts
text: string;
```

### truncated

```ts
truncated: boolean;
```

## Remarks

仅截断不折行：返回值保持单行文本，折行由渲染实现按同一 `columnsPerLine` 处理；
截断保证「按列折行后不会超过 maxLines」。
