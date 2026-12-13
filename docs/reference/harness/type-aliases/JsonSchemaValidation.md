# Type Alias: JsonSchemaValidation

```ts
type JsonSchemaValidation = 
  | {
  ok: true;
  value: JsonValue;
}
  | {
  issues: readonly JsonSchemaIssue[];
  ok: false;
};
```

JSON Schema 数据校验结果。
