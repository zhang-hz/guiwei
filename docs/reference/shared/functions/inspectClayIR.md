# Function: inspectClayIR()

```ts
function inspectClayIR(node: ClaySceneNode, depth?: number): ClayIRInspection;
```

遍历 IR 节点树并统计节点/部件/深度。

## Parameters

### node

[`ClaySceneNode`](../type-aliases/ClaySceneNode.md)

任意 IR 节点。

### depth?

`number` = `1`

当前深度（root=1）。

## Returns

[`ClayIRInspection`](../interfaces/ClayIRInspection.md)

统计结果。
