# Interface: ModelSuggestionDeps

模型建议编排依赖（由 `AiCapabilityService` 注入，避免复制 Provider/用量实现）。

## Properties

### callProvider

```ts
readonly callProvider: (scope: FamilyScope, capability: RuntimeAiCapability, prompt: {
  system: string;
  user: string;
}, options: AiProviderCallOptions) => Promise<AiProviderResult>;
```

能力服务的 Provider 调用入口（共用 Prompt/工具循环实现）。

#### Parameters

##### scope

[`FamilyScope`](FamilyScope.md)

##### capability

[`RuntimeAiCapability`](../type-aliases/RuntimeAiCapability.md)

##### prompt

###### system

`string`

###### user

`string`

##### options

[`AiProviderCallOptions`](AiProviderCallOptions.md)

#### Returns

`Promise`\<[`AiProviderResult`](../type-aliases/AiProviderResult.md)\>

***

### logger

```ts
readonly logger: AppLogger | undefined;
```

结构化日志。

***

### logOutputRejected

```ts
readonly logOutputRejected: (capability: RuntimeAiCapability, result: AiProviderSuccess, reason: "json" | "schema", issuePaths?: readonly string[], outputBudget?: number) => void;
```

能力服务的结构化输出拒绝诊断入口。

#### Parameters

##### capability

[`RuntimeAiCapability`](../type-aliases/RuntimeAiCapability.md)

##### result

[`AiProviderSuccess`](AiProviderSuccess.md)

##### reason

`"json"` \| `"schema"`

##### issuePaths?

readonly `string`[]

##### outputBudget?

`number`

#### Returns

`void`

***

### modelSnapshot

```ts
readonly modelSnapshot: AiModelSnapshotPort | undefined;
```

请求内模型索引端口；undefined 表示未装配（503）。

***

### provider

```ts
readonly provider: AiProviderPort | null;
```

Provider 端口；null 表示未装配（503）。

***

### recordProviderOutcome

```ts
readonly recordProviderOutcome: (scope: FamilyScope, capability: RuntimeAiCapability, result: AiProviderResult, requestId: string, forcedStatus?: "error" | "ok", expectedImageCount?: number) => Promise<void>;
```

能力服务的用量记账入口。

#### Parameters

##### scope

[`FamilyScope`](FamilyScope.md)

##### capability

[`RuntimeAiCapability`](../type-aliases/RuntimeAiCapability.md)

##### result

[`AiProviderResult`](../type-aliases/AiProviderResult.md)

##### requestId

`string`

##### forcedStatus?

`"error"` \| `"ok"`

##### expectedImageCount?

`number`

#### Returns

`Promise`\<`void`\>
