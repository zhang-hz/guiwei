# Variable: ClayColorRemapEntry

```ts
const ClayColorRemapEntry: ZodObject<{
  amount: ZodOptional<ZodNumber>;
  compiledColor: ZodString;
  key: ZodOptional<ZodEnum<{
     dark: "dark";
     glow: "glow";
     ink: "ink";
     light: "light";
     paper: "paper";
     rubber: "rubber";
  }>>;
  kind: ZodEnum<{
     primary: "primary";
     semantic: "semantic";
  }>;
}, $strict>;
```

颜色重映射条目（§4.4 `paletteRemap`；派生元数据，不进 IR/哈希）。
