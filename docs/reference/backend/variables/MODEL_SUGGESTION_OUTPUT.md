# Variable: MODEL\_SUGGESTION\_OUTPUT

```ts
const MODEL_SUGGESTION_OUTPUT: ZodObject<{
  code: ZodString;
  confidence: ZodNumber;
  reason: ZodString;
}, $strip>;
```

模型建议的内部输出（不对外暴露 DTO）。

## Remarks

`code` 允许空串：模型判断没有合适模型时显式表达“不选”，由服务端映射为稳定空建议原因；
其余字段必须存在，避免把“模型没输出理由”误判为成功建议。
