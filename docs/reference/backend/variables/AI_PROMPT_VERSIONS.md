# Variable: AI\_PROMPT\_VERSIONS

```ts
const AI_PROMPT_VERSIONS: {
  answer: "find-answer.v1";
  modelSuggestion: "model-suggestion.v1";
  parse: "find-parse.v1";
  recognize: "recognize.v2";
};
```

Prompt/Schema 版本常量（参与缓存键与 callVersion；变更需提升）。

## Type Declaration

### answer

```ts
readonly answer: "find-answer.v1" = 'find-answer.v1';
```

### modelSuggestion

```ts
readonly modelSuggestion: "model-suggestion.v1" = 'model-suggestion.v1';
```

### parse

```ts
readonly parse: "find-parse.v1" = 'find-parse.v1';
```

### recognize

```ts
readonly recognize: "recognize.v2" = 'recognize.v2';
```

## Remarks

版本号会进入 Harness 调用版本字符串，必须遵守其字面量约束：非空且不含空白、`#`。
版本段以 `#` 终止，`/` 允许出现（`clay-author/5` 这类原始版本 ID 可直接使用）；只有
provider/model 身份段禁止 `/`。不满足约束时网关会在发起 Provider 请求前拒绝，运行时 AI 调用
被异常短路并错误计为 unknown/0。
