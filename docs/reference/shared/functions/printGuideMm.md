# Function: printGuideMm()

```ts
function printGuideMm(size: {
  heightDots: number;
  widthDots: number;
}, print: {
  heightCorrectionPermille: number;
  widthCorrectionPermille: number;
}): {
  heightMm: number;
  widthMm: number;
};
```

模板尺寸与打印修正 → 打印指引宽高（毫米，1 位小数）。

## Parameters

### size

布局尺寸 dots。

#### heightDots

`number`

#### widthDots

`number`

### print

打印修正（只读取 permille 字段）。

#### heightCorrectionPermille

`number`

#### widthCorrectionPermille

`number`

## Returns

```ts
{
  heightMm: number;
  widthMm: number;
}
```

指引宽高。

### heightMm

```ts
heightMm: number;
```

### widthMm

```ts
widthMm: number;
```
