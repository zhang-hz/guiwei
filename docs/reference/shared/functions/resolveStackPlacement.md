# Function: resolveStackPlacement()

```ts
function resolveStackPlacement(container: StackContainerInput): StackPlacement;
```

解析容器的叠放坐标，兼容旧 `stackIndex` 数据。

## Parameters

### container

[`StackContainerInput`](../interfaces/StackContainerInput.md)

顶层容器（或仅携带 placement 的迁移数据）。

## Returns

[`StackPlacement`](../interfaces/StackPlacement.md)

归一化后的 `{layer, column, units}`；缺失 placement 时按旧 `stackIndex` 映射为单列叠加，
二者都缺失时按 `{layer: 0, column: 0, units: 1}` 处理。

## Remarks

只做数值清洗，不做“层连续/units 越界”合法性判定；合法性用 [validateStackPlacement](validateStackPlacement.md)。
