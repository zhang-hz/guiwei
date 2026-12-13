# Function: deriveCodePrintState()

```ts
function deriveCodePrintState(input: LabelStateInput & {
  retired: boolean;
}): "retired" | "unprinted" | "exported" | "stuck";
```

派生码口径展示状态（`CodeView.printSummary.state`；无 noCode）。

## Parameters

### input

`LabelStateInput` & \{
  `retired`: `boolean`;
\}

码是否退役/最近导出/最近贴好。

## Returns

`"retired"` \| `"unprinted"` \| `"exported"` \| `"stuck"`

`unprinted`/`exported`/`stuck`/`retired`。
