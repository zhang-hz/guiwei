# Interface: StackValidation

叠放坐标校验结果；`ok=false` 时不得写入或以该布局渲染。

## Properties

### errors

```ts
readonly errors: readonly PlacementViolation[];
```

违规项；合法时为空数组。

***

### ok

```ts
readonly ok: boolean;
```

是否满足全部硬约束。
