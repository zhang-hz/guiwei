# Function: modelSuggestionResponseSchema()

```ts
function modelSuggestionResponseSchema(): Record<string, unknown>;
```

构造模型建议的真实 JSON Schema（来自内部 Zod 输出契约）。

## Returns

`Record`\<`string`, `unknown`\>

draft 2020-12 JSON Schema（去掉 `$schema`）。

## Throws

Error zod 转换失败时抛出（部署级契约错误）。
