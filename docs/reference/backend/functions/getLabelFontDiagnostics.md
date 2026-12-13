# Function: getLabelFontDiagnostics()

```ts
function getLabelFontDiagnostics(options?: LabelFontContextOptions): {
  cjkBytes: number;
  families: readonly string[];
  fontSha256: string;
  monoBytes: number;
};
```

诊断信息：字体资产与 canvas 注册状态（不打印字体字节/路径以外敏感内容）。

## Parameters

### options?

[`LabelFontContextOptions`](../interfaces/LabelFontContextOptions.md) = `{}`

## Returns

```ts
{
  cjkBytes: number;
  families: readonly string[];
  fontSha256: string;
  monoBytes: number;
}
```

版本/SHA/覆盖/注册状态。

### cjkBytes

```ts
readonly cjkBytes: number;
```

### families

```ts
readonly families: readonly string[];
```

### fontSha256

```ts
readonly fontSha256: string;
```

### monoBytes

```ts
readonly monoBytes: number;
```
