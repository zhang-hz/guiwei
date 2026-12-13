# Variable: Capacity

```ts
const Capacity: ZodObject<{
  capacityPoints: ZodNumber;
  displayOnly: ZodLiteral<true>;
  over: ZodNumber;
  usedPoints: ZodNumber;
}, $strip>;
```

容量展示值（单位：件位）。

约束：`displayOnly` 恒为 `true`——容量只展示、不裁决，任何写入都不因容量被拒绝，
也不存在容量错误码（ADR-131）。`usedPoints` 与 `over` 最多 1 位小数。
