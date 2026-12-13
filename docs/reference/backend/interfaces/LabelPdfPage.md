# Interface: LabelPdfPage

PDF 单页输入：版式计划 + 该页 QR 矩阵（PNG/PDF 共用同一矩阵，保证几何一致）。

## Properties

### matrix

```ts
readonly matrix: {
  moduleCount: number;
  modules: Uint8Array;
};
```

QR 矩阵（v5-M 37×37；与 PNG 渲染使用同一矩阵）。

#### moduleCount

```ts
readonly moduleCount: number;
```

#### modules

```ts
readonly modules: Uint8Array;
```

***

### plan

```ts
readonly plan: LabelLayoutPlan;
```

版式计划（坐标 1× dots）。
