# Function: runModelSuggestion()

```ts
function runModelSuggestion(
   deps: ModelSuggestionDeps, 
   scope: FamilyScope, 
   availability: AiAvailability, 
   input: {
  category?: string | null;
  name: string;
  tags: readonly string[];
}
): Promise<{
  reason:   | "tool_not_used"
     | "no_candidate"
     | "low_confidence"
     | "invalid_model"
     | null;
  suggestion:   | {
     confidence: number;
     modelId: string;
     modelName: string;
     reason: string;
     revisionDigest: string;
     scope: "family" | "system";
   }
     | null;
}>;
```

执行一次模型建议。

## Parameters

### deps

[`ModelSuggestionDeps`](../interfaces/ModelSuggestionDeps.md)

Provider/索引/记账依赖。

### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

### availability

[`AiAvailability`](../interfaces/AiAvailability.md)

三层可用性。

### input

合并后的草稿名称、分类与标签。

#### category?

`string` \| `null`

#### name

`string`

#### tags

readonly `string`[]

## Returns

`Promise`\<\{
  `reason`:   \| `"tool_not_used"`
     \| `"no_candidate"`
     \| `"low_confidence"`
     \| `"invalid_model"`
     \| `null`;
  `suggestion`:   \| \{
     `confidence`: `number`;
     `modelId`: `string`;
     `modelName`: `string`;
     `reason`: `string`;
     `revisionDigest`: `string`;
     `scope`: `"family"` \| `"system"`;
   \}
     \| `null`;
\}\>

建议或合法空结果。

## Throws

import('./errors.js').AiDomainError 403 未授予、503 AI 不可用/Provider 失败/输出非法/索引超限。
