# Interface: PromptBinding

模型调用参数解析结果：Prompt/Schema 版本由上层版本化资源提供，Harness 只透传并记录。

## Properties

### generationParams

```ts
readonly generationParams: GenerationParams;
```

生成参数；参与调用版本。

***

### outputSchemaVersion

```ts
readonly outputSchemaVersion: string;
```

输出 Schema 版本 ID；参与调用版本。

***

### promptVersion

```ts
readonly promptVersion: string;
```

Prompt 版本 ID；参与调用版本。
