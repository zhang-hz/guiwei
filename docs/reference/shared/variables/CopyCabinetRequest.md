# Variable: CopyCabinetRequest

```ts
const CopyCabinetRequest: ZodObject<{
  name: ZodOptional<ZodString>;
}, $strict>;
```

复制柜体请求（只复制结构与柜体属性，不复制容器与物品；名称缺省加「副本」）。
