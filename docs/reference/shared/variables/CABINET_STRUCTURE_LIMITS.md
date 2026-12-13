# Variable: CABINET\_STRUCTURE\_LIMITS

```ts
const CABINET_STRUCTURE_LIMITS: {
  depthCm: {
     max: 100;
     min: 15;
  };
  dimensionDecimals: 1;
  heightCm: {
     max: 300;
     min: 30;
  };
  ratioTolerance: 0.001;
  rowCapacityPoints: {
     max: 20;
     min: 1;
  };
  rowsPerSection: {
     max: 12;
     min: 1;
  };
  sections: {
     max: 4;
     min: 1;
  };
  slotsPerRow: {
     max: 4;
     min: 1;
  };
  totalCells: 200;
  totalRows: 20;
  widthCm: {
     max: 300;
     min: 30;
  };
};
```

结构校验边界；服务端校验、编辑器即时校验与测试夹具共用同一组数值。

## Type Declaration

### depthCm

```ts
readonly depthCm: {
  max: 100;
  min: 15;
};
```

柜体深 d 的范围（cm）。

#### depthCm.max

```ts
readonly max: 100 = 100;
```

#### depthCm.min

```ts
readonly min: 15 = 15;
```

### dimensionDecimals

```ts
readonly dimensionDecimals: 1 = 1;
```

尺寸最多保留的小数位。

### heightCm

```ts
readonly heightCm: {
  max: 300;
  min: 30;
};
```

柜体高 h 的范围（cm）。

#### heightCm.max

```ts
readonly max: 300 = 300;
```

#### heightCm.min

```ts
readonly min: 30 = 30;
```

### ratioTolerance

```ts
readonly ratioTolerance: 0.001 = 0.001;
```

比例之和容差。

### rowCapacityPoints

```ts
readonly rowCapacityPoints: {
  max: 20;
  min: 1;
};
```

行级容量覆盖件位范围。

#### rowCapacityPoints.max

```ts
readonly max: 20 = 20;
```

#### rowCapacityPoints.min

```ts
readonly min: 1 = 1;
```

### rowsPerSection

```ts
readonly rowsPerSection: {
  max: 12;
  min: 1;
};
```

每分区行数范围。

#### rowsPerSection.max

```ts
readonly max: 12 = 12;
```

#### rowsPerSection.min

```ts
readonly min: 1 = 1;
```

### sections

```ts
readonly sections: {
  max: 4;
  min: 1;
};
```

分区数量范围。

#### sections.max

```ts
readonly max: 4 = 4;
```

#### sections.min

```ts
readonly min: 1 = 1;
```

### slotsPerRow

```ts
readonly slotsPerRow: {
  max: 4;
  min: 1;
};
```

每行格位数范围。

#### slotsPerRow.max

```ts
readonly max: 4 = 4;
```

#### slotsPerRow.min

```ts
readonly min: 1 = 1;
```

### totalCells

```ts
readonly totalCells: 200 = 200;
```

格位总数上限。

### totalRows

```ts
readonly totalRows: 20 = 20;
```

行总数上限。

### widthCm

```ts
readonly widthCm: {
  max: 300;
  min: 30;
};
```

柜体宽 w 的范围（cm）。

#### widthCm.max

```ts
readonly max: 300 = 300;
```

#### widthCm.min

```ts
readonly min: 30 = 30;
```
