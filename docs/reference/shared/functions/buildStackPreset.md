# Function: buildStackPreset()

```ts
function buildStackPreset(containers: readonly StackContainerInput[], preset: 
  | "side_by_side"
  | "one_over_two"
  | "two_over_one"
  | "one_over_four"
  | "two_by_two"): StackPresetResult;
```

按预设生成容器叠放坐标。

## Parameters

### containers

readonly [`StackContainerInput`](../interfaces/StackContainerInput.md)[]

参与重排的顶层容器（顺序决定同层列序）。

### preset

  \| `"side_by_side"`
  \| `"one_over_two"`
  \| `"two_over_one"`
  \| `"one_over_four"`
  \| `"two_by_two"`

预设：并排、1 托 2、2 托 1、1 托 4、2 × 2。

## Returns

[`StackPresetResult`](../interfaces/StackPresetResult.md)

每个容器的新 placement 与软提示；不改变容器数量、内部物品与容量。

## Remarks

数量不足时按现有容器尽量生成；数量超出时把多余容器按单层并排放置；
两种情况都返回 `STACK_STABILITY` 警告而不是静默丢弃。
