# Interface: CallVersionDescriptor

调用版本构成：Provider + 模型 + Prompt 版本 + 输出 Schema 版本 + 生成参数。

## Properties

### generationParams

```ts
readonly generationParams: GenerationParams;
```

生成参数；序列化时按键名排序，保证同一版本得到同一字符串。

***

### model

```ts
readonly model: string;
```

模型名（如 `deepseek-chat`）；不得为空，且不含空白、`#`、`/`。

***

### outputSchemaVersion

```ts
readonly outputSchemaVersion: string;
```

输出 Schema 版本 ID；与 Prompt 版本一起参与缓存键与评测绑定，允许字符同 `promptVersion`。

***

### promptVersion

```ts
readonly promptVersion: string;
```

Prompt 版本 ID；版本化资源由 `ai` 模块维护，Harness 只记录原始值。

#### Remarks

允许 `/`（如 `clay-author/5`）；不得含空白与 `#`。序列化不做字符替换，
保证 `ai_usage.call_version` 与版本注册表、评测证据引用同一个版本 ID。

***

### provider

```ts
readonly provider: string;
```

Provider 标识（如 `deepseek`、`mimo`）；不得为空，且不含空白、`#`、`/`。
