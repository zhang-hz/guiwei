# Variable: ClayRevisionDocument

```ts
const ClayRevisionDocument: ZodObject<{
  ir: ZodObject<{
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
  paletteRemap: ZodArray<ZodObject<{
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
  }, $strict>>;
  stats: ZodObject<{
     irBytes: ZodOptional<ZodNumber>;
     nodes: ZodNumber;
     parts: ZodNumber;
     sourceBytes: ZodOptional<ZodNumber>;
     triangles: ZodNumber;
  }, $strict>;
  versions: ZodObject<{
     clayIrVersion: ZodNumber;
     compilerVersion: ZodString;
     kitVersion: ZodString;
     qualityProfile: ZodDefault<ZodLiteral<"standard">>;
     sandboxVersion: ZodString;
  }, $strict>;
}, $strict>;
```

revision 渲染文档（`GET …/revisions/:rev/document`；不含 source）。
