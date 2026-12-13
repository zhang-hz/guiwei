# Type Alias: ClayEvaluationParseOutcome

```ts
type ClayEvaluationParseOutcome = 
  | {
  ok: true;
  output: {
     details: ClayEvaluationDimensions;
     notes: string;
     suggestions: ClayEvaluationSuggestions;
  };
}
  | {
  code: string;
  message: string;
  ok: false;
};
```

解析结果（模型只提供九维 details 与 notes；score/decision 由服务端生成）。
