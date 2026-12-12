# Function: computePreviewKey()

```ts
function computePreviewKey(input: LabelPreviewKeyInput): string;
```

计算预览缓存键（不含 `media`）。

## Parameters

### input

`LabelPreviewKeyInput`

spec/fields/rendererVersion/fontSha256。

## Returns

`string`

64 位小写十六进制 previewKey。

## Remarks

字段快照包含短码，故不同实体（不同码）不会互相串名；同一实体内容不变则键稳定，
客户端按 `previewKey` 缓存 10 分钟。
