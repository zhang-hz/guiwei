# Function: fallbackKeywords()

```ts
function fallbackKeywords(q: string): string[];
```

查询切分：把自然语言查询拆成候选检索词（仅用于检索建议与多候选召回，不是降级出口）。

## Parameters

### q

`string`

用户查询。

## Returns

`string`[]

最多 8 个非空片段；全部为空时返回原查询。
