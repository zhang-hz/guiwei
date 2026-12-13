# Function: normalizeModelName()

```ts
function normalizeModelName(value: string): string;
```

规范化模型名称：NFKC（全角/半角归一）、小写、去首尾空白并折叠内部空白。

## Parameters

### value

`string`

原始名称。

## Returns

`string`

用于同名去重与名称检索的规范化文本。
