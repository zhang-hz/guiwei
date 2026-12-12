# Variable: ClayIR

```ts
const ClayIR: ZodObject<{
  format: ZodLiteral<"guiwei.clay.scene">;
  kitVersion: ZodString;
  palette: ZodObject<{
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
  root: ZodType<ClayGroupNode, unknown, $ZodTypeInternals<ClayGroupNode, unknown>>;
  units: ZodLiteral<"cm">;
  version: ZodLiteral<2>;
}, $strict>;
```

Clay Scene IR 根文档（`guiwei.clay.scene/2`）。

## Remarks

运行面唯一模型内容：客户端直接据此建 three 对象树，渲染服务据此出图，运行时不重编译。
