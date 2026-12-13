# Type Alias: ClayVersionVector

```ts
type ClayVersionVector = ZodObject<{
  clayIrVersion: ZodNumber;
  compilerVersion: ZodString;
  kitVersion: ZodString;
  qualityProfile: ZodDefault<ZodLiteral<"standard">>;
  sandboxVersion: ZodString;
}, $strict>;
```

Clay 版本向量 schema：记录 kit/IR/编译器/沙箱/质量档，用于模型修订的可复现身份。
