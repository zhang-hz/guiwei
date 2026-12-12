# Function: assertSupportedJsonSchema()

```ts
function assertSupportedJsonSchema(schema: unknown): asserts schema is JsonSchema;
```

校验 JSON Schema 结构是否受支持。

## Parameters

### schema

`unknown`

工具输入/输出 schema。

## Returns

`asserts schema is JsonSchema`

## Throws

[JsonSchemaError](../classes/JsonSchemaError.md) schema 不是对象、含未支持关键字或关键字取值非法。
