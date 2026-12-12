# Variable: AI\_OUTPUT\_SCHEMA\_VERSION

```ts
const AI_OUTPUT_SCHEMA_VERSION: "schema.v2" = 'schema.v2';
```

输出 schema 版本（同样不得含空白、`#`；`/` 允许，见 [AI\_PROMPT\_VERSIONS](AI_PROMPT_VERSIONS.md)）。

## Remarks

提升到 `schema.v2`：识别输出从无字段约束的 `{type:'object'}` 改为共享
`RecognizedDraft` 的真实 JSON Schema，并强制英文键名；旧版本的输出从未通过校验，
不存在需要兼容的历史成功草稿。
