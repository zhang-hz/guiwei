# Interface: StackPlacement

顶层容器的叠放坐标：层号、同层列序与横向占位单位。

## Properties

### column

```ts
column: number;
```

同层列序：0..n-1，只决定先后，不决定像素。

***

### layer

```ts
layer: number;
```

层号：0 表示直接落在格位底面，向上递增且必须连续。

***

### preset?

```ts
preset?: 
  | "side_by_side"
  | "one_over_two"
  | "two_over_one"
  | "one_over_four"
  | "two_by_two";
```

预设来源标记；用户手动调整后清除。

***

### units

```ts
units: number;
```

同层横向占位单位（1–4 的整数）；宽度比例由同层 units 之和归一化。
