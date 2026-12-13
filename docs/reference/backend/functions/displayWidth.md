# Function: displayWidth()

```ts
function displayWidth(text: string): number;
```

计算文本显示列数：CJK/全角=2 列，ASCII/半角=1 列。

## Parameters

### text

`string`

文本。

## Returns

`number`

显示列数；空串为 0。

## Remarks

用码点判定全角范围（CJK 统一表意、全角标点、韩文、假名、emoji 视作 2 列）；
字体覆盖与不可渲染字符由渲染实现预检，本函数只做宽度折算。
