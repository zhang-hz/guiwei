# Variable: ClayRevisionSummary

```ts
const ClayRevisionSummary: ZodObject<{
  compileColor: ZodString;
  compileDimsCm: ZodTuple<[ZodNumber, ZodNumber, ZodNumber], null>;
  createdAt: ZodISODateTime;
  generator: ZodNullable<ZodString>;
  irHash: ZodString;
  irUrl: ZodString;
  origin: ZodEnum<{
     ai_generated: "ai_generated";
     human_edited: "human_edited";
     system: "system";
  }>;
  previewUrls: ZodArray<ZodString>;
  revision: ZodNumber;
  revisionHash: ZodString;
  sourceHash: ZodString;
  stats: ZodObject<{
     irBytes: ZodOptional<ZodNumber>;
     nodes: ZodNumber;
     parts: ZodNumber;
     sourceBytes: ZodOptional<ZodNumber>;
     triangles: ZodNumber;
  }, $strict>;
  status: ZodEnum<{
     archived: "archived";
     available: "available";
     deprecated: "deprecated";
     processing: "processing";
  }>;
  thumbUrl: ZodNullable<ZodString>;
  versions: ZodObject<{
     clayIrVersion: ZodNumber;
     compilerVersion: ZodString;
     kitVersion: ZodString;
     qualityProfile: ZodDefault<ZodLiteral<"standard">>;
     sandboxVersion: ZodString;
  }, $strict>;
}, $strict>;
```

revision 摘要（列表/详情共用；不含 source 全文）。
