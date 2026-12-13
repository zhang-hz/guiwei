# Variable: STACK\_LAYOUT\_LIMITS

```ts
const STACK_LAYOUT_LIMITS: {
  maxContainersPerLayer: 8;
  maxUnits: 4;
  minUnits: 1;
  usableHeightRatio: 0.86;
};
```

叠放布局硬约束与层高常量。

## Type Declaration

### maxContainersPerLayer

```ts
readonly maxContainersPerLayer: 8 = 8;
```

每层容器数上限；超过只影响可读性，由软约束警告提示。

### maxUnits

```ts
readonly maxUnits: 4 = 4;
```

单个容器横向占位单位上限。

### minUnits

```ts
readonly minUnits: 1 = 1;
```

单个容器横向占位单位下限。

### usableHeightRatio

```ts
readonly usableHeightRatio: 0.86 = 0.86;
```

层高占格位可用高度的比例上限；`layerHeightRatio = 0.86 / layerCount`。
