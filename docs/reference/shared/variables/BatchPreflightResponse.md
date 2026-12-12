# Variable: BatchPreflightResponse

```ts
const BatchPreflightResponse: ZodObject<{
  counts: ZodObject<{
     needsAdjust: ZodNumber;
     printable: ZodNumber;
     skipped: ZodNumber;
  }, $strip>;
  items: ZodArray<ZodObject<{
     codeId: ZodUUID;
     errors: ZodDefault<ZodArray<ZodObject<{
        code: ZodEnum<{
           CODE_RETIRED: ...;
           CODE_TYPE_MISMATCH: ...;
           LABEL_FIELD_MISSING: ...;
           LABEL_FONT_MISSING_GLYPH: ...;
           LABEL_RENDER_FAILED: ...;
           LABEL_SIZE_UNSUPPORTED: ...;
           LABEL_TEMPLATE_INVALID: ...;
        }>;
        field: ZodOptional<ZodString>;
        message: ZodString;
     }, $strip>>>;
     reason: ZodOptional<ZodEnum<{
        code_retired: "code_retired";
        entity_deleted: "entity_deleted";
     }>>;
     status: ZodEnum<{
        needsAdjust: "needsAdjust";
        printable: "printable";
        skipped: "skipped";
     }>;
     warnings: ZodDefault<ZodArray<ZodObject<{
        code: ZodEnum<{
           LABEL_FAMILY_NAME_VISIBLE: ...;
           LABEL_FONT_TOO_SMALL: ...;
           LABEL_TEXT_HIDDEN: ...;
           LABEL_TEXT_TRUNCATED: ...;
        }>;
        field: ZodOptional<ZodString>;
        message: ZodString;
     }, $strip>>>;
  }, $strip>>;
}, $strip>;
```

批量预检响应：`counts` 三项之和 = 去重后 codeIds 长度。
