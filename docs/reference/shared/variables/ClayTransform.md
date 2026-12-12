# Variable: ClayTransform

```ts
const ClayTransform: ZodObject<{
  position: ZodDefault<ZodTuple<[ZodNumber, ZodNumber, ZodNumber], null>>;
  rotation: ZodDefault<ZodTuple<[ZodNumber, ZodNumber, ZodNumber], null>>;
  scale: ZodDefault<ZodTuple<[ZodNumber, ZodNumber, ZodNumber], null>>;
}, $strict>;
```

节点变换：局部矩阵 = T(position)·R(rotation)·S(scale)；rotation 为 three Euler XYZ 弧度。
