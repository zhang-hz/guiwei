# Function: normalizeLabelCodeInput()

```ts
function normalizeLabelCodeInput(raw: string): string;
```

把手输文本规范化为可解析形态（只读入口，不产生信任）。

## Parameters

### raw

`string`

用户输入。

## Returns

`string`

trim、去空白/连字符、大写、`O→0`、`I/L→1` 后的文本；不补全缺失字符。

## Remarks

规范化后仍需 [parseLabelCode](parseLabelCode.md) 校验；失败提示由调用方给出。
