# Class: OpenAiCompatibleProvider

OpenAI 兼容 Provider 适配器。

## Remarks

同一实现可承载 DeepSeek 主路由与 MiMo 回退，差异只在 Provider 标识、基地址、
模型名与能力声明；路由器据能力声明决定能否使用原生 `tool-update`。

## Implements

- [`LlmProvider`](../interfaces/LlmProvider.md)

## Constructors

### Constructor

```ts
new OpenAiCompatibleProvider(options: OpenAiCompatibleOptions): OpenAiCompatibleProvider;
```

#### Parameters

##### options

[`OpenAiCompatibleOptions`](../interfaces/OpenAiCompatibleOptions.md)

基地址、密钥、传输与能力配置。

#### Returns

`OpenAiCompatibleProvider`

## Properties

### capabilities

```ts
readonly capabilities: ProviderCapabilities;
```

能力声明。

#### Implementation of

[`LlmProvider`](../interfaces/LlmProvider.md).[`capabilities`](../interfaces/LlmProvider.md#capabilities)

***

### id

```ts
readonly id: string;
```

Provider 标识。

#### Implementation of

[`LlmProvider`](../interfaces/LlmProvider.md).[`id`](../interfaces/LlmProvider.md#id)

## Methods

### call()

```ts
call(invocation: ProviderInvocation): Promise<LlmProviderResponse>;
```

执行一次 OpenAI 兼容调用。

#### Parameters

##### invocation

[`ProviderInvocation`](../interfaces/ProviderInvocation.md)

网关构造的调用请求。

#### Returns

`Promise`\<[`LlmProviderResponse`](../interfaces/LlmProviderResponse.md)\>

标准响应。

#### Throws

[ProviderError](ProviderError.md) 网络/HTTP/协议失败；不抛裸错误。

#### Implementation of

[`LlmProvider`](../interfaces/LlmProvider.md).[`call`](../interfaces/LlmProvider.md#call)
