# Variable: CabinetDoors

```ts
const CabinetDoors: ZodObject<{
  count: ZodNumber;
  handle: ZodDefault<ZodEnum<{
     bar: "bar";
     edge: "edge";
     knob: "knob";
     none: "none";
  }>>;
  openAngleDeg: ZodOptional<ZodNumber>;
  type: ZodEnum<{
     hinged: "hinged";
     none: "none";
     sliding: "sliding";
  }>;
}, $strip>;
```

门型 schema：类型、扇数、把手样式与开启角度。
