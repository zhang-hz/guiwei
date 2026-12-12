# Variable: ClayIRPalette

```ts
const ClayIRPalette: ZodObject<{
  accent: ZodString;
  dark: ZodString;
  glow: ZodString;
  ink: ZodString;
  light: ZodString;
  paper: ZodString;
  primary: ZodString;
  rubber: ZodString;
  secondary: ZodString;
}, $strict>;
```

IR 调色板：全部 9 个槽位（primary/secondary/accent 由物品色派生；其余为固定语义色）。
