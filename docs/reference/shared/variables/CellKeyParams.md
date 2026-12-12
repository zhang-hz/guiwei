# Variable: CellKeyParams

```ts
const CellKeyParams: ZodObject<{
  cellKey: ZodString;
}, $strict>;
```

格位 key 路径参数（URL 只携带单个 cellKey，服务端按前缀解析柜体并校验家庭作用域）。
