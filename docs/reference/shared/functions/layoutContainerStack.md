# Function: layoutContainerStack()

```ts
function layoutContainerStack(containers: readonly StackContainerInput[]): StackLayout;
```

归一化同一格位的顶层容器叠放布局。

## Parameters

### containers

readonly [`StackContainerInput`](../interfaces/StackContainerInput.md)[]

同格位的全部顶层容器（顺序不敏感；结果按稳定键排序）。

## Returns

[`StackLayout`](../interfaces/StackLayout.md)

槽位列表与层数；无容器时返回空布局。

## Remarks

算法：按层分组并按层号升序压缩为连续层 → 同层按 `(column, createdAt, id)` 排序并重写列序 →
同层按 units 归一化宽度比例与中心点 → 层高 `0.86 / 层数`。
该函数是确定性的且幂等：对已归一化的 placement 再次调用不改变输出。
