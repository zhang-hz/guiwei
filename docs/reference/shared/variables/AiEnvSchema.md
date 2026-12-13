# Variable: AiEnvSchema

```ts
const AiEnvSchema: ZodObject<{
  AI_API_KEY: ZodOptional<ZodString>;
  AI_AUTHOR_MAX_OUTPUT_TOKENS: ZodOptional<ZodCoercedNumber<unknown>>;
  AI_AUTHOR_PLAN_REASONING_EFFORT: ZodOptional<ZodEnum<{
     high: "high";
     low: "low";
     max: "max";
  }>>;
  AI_AUTHOR_REASONING_EFFORT: ZodOptional<ZodEnum<{
     high: "high";
     low: "low";
     max: "max";
  }>>;
  AI_AUTHOR_TOOL_REASONING_EFFORT: ZodOptional<ZodEnum<{
     high: "high";
     low: "low";
     max: "max";
  }>>;
  AI_BASE_URL: ZodOptional<ZodURL>;
  AI_ENABLED: ZodOptional<ZodPipe<ZodEnum<{
     0: "0";
     1: "1";
     false: "false";
     no: "no";
     off: "off";
     on: "on";
     true: "true";
     yes: "yes";
  }>, ZodTransform<boolean, "0" | "1" | "true" | "false" | "on" | "off" | "yes" | "no">>>;
  AI_EVALUATION_MAX_OUTPUT_TOKENS: ZodOptional<ZodCoercedNumber<unknown>>;
  AI_FALLBACK_API_KEY: ZodOptional<ZodString>;
  AI_FALLBACK_BASE_URL: ZodOptional<ZodURL>;
  AI_MODEL_AUTHOR: ZodOptional<ZodString>;
  AI_MODEL_CHAT: ZodOptional<ZodString>;
  AI_MODEL_EMBED: ZodOptional<ZodString>;
  AI_MODEL_PRICE_IMAGE_MICROS: ZodOptional<ZodCoercedNumber<unknown>>;
  AI_MODEL_PRICE_INPUT_MICROS_PER_MILLION_TOKENS: ZodOptional<ZodCoercedNumber<unknown>>;
  AI_MODEL_PRICE_OUTPUT_MICROS_PER_MILLION_TOKENS: ZodOptional<ZodCoercedNumber<unknown>>;
  AI_MODEL_VISION: ZodOptional<ZodString>;
  AI_PRIMARY_API_KEY: ZodOptional<ZodString>;
  AI_PROVIDER_FALLBACK: ZodOptional<ZodString>;
  AI_PROVIDER_PRIMARY: ZodOptional<ZodString>;
}, $strict>;
```

AI 环境配置段 schema（对已选出的 `AI_*` 键做形状校验；键均可选）。
