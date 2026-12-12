# Function: validateJsonSchema()

```ts
function validateJsonSchema(schema: JsonSchema, value: unknown): JsonSchemaValidation;
```

按 JSON Schema 子集校验 JSON 数据。

## Parameters

### schema

[`JsonSchema`](../interfaces/JsonSchema.md)

已通过 [assertSupportedJsonSchema](assertSupportedJsonSchema.md) 的 schema。

### value

`unknown`

待校验数据（通常来自模型 JSON 解析或工具 canonical value）。

## Returns

[`JsonSchemaValidation`](../type-aliases/JsonSchemaValidation.md)

通过时返回原值的 JSON 类型视图；失败时返回带路径的问题列表（最多 50 条）。
