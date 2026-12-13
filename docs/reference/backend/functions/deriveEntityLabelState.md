# Function: deriveEntityLabelState()

```ts
function deriveEntityLabelState(input: LabelStateInput): "retired" | "unprinted" | "exported" | "stuck" | "noCode";
```

派生实体展示状态（互斥）。

## Parameters

### input

`LabelStateInput`

active 码/码历史/最近导出/最近贴好。

## Returns

`"retired"` \| `"unprinted"` \| `"exported"` \| `"stuck"` \| `"noCode"`

实体展示状态。
