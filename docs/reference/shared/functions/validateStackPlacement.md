# Function: validateStackPlacement()

```ts
function validateStackPlacement(containers: readonly StackContainerInput[]): StackValidation;
```

校验同格位顶层容器集合的叠放合法性（硬约束）。

## Parameters

### containers

readonly [`StackContainerInput`](../interfaces/StackContainerInput.md)[]

同格位的全部顶层容器。

## Returns

[`StackValidation`](../interfaces/StackValidation.md)

`ok` 与逐项违规；规则来自 placement-and-capacity §5.4：
层号连续无空洞、每层 ≤8 个、units 为 1–4 的整数、column 为同层唯一非负整数。
