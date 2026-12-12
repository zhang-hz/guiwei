# Class: MockProvider

脚本化 Mock Provider。

## Remarks

每次 `call` 消费一条脚本；第 N 次调用对应 `steps[N-1]`。调用记录保存在
[MockProvider.invocations](#invocations)，供测试断言路由、超时与上下文剪枝结果。

## Implements

- [`LlmProvider`](../interfaces/LlmProvider.md)

## Constructors

### Constructor

```ts
new MockProvider(options: MockProviderOptions): MockProvider;
```

#### Parameters

##### options

[`MockProviderOptions`](../interfaces/MockProviderOptions.md)

脚本与能力配置；`steps` 必须显式提供。

#### Returns

`MockProvider`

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

## Accessors

### callCount

#### Get Signature

```ts
get callCount(): number;
```

已发生的调用次数。

##### Returns

`number`

***

### invocations

#### Get Signature

```ts
get invocations(): readonly ProviderInvocation[];
```

已发生的调用请求（只读快照）；测试用于断言上下文与工具声明。

##### Returns

readonly [`ProviderInvocation`](../interfaces/ProviderInvocation.md)[]

## Methods

### call()

```ts
call(invocation: ProviderInvocation): Promise<LlmProviderResponse>;
```

按脚本返回响应或错误。

#### Parameters

##### invocation

[`ProviderInvocation`](../interfaces/ProviderInvocation.md)

网关构造的调用请求。

#### Returns

`Promise`\<[`LlmProviderResponse`](../interfaces/LlmProviderResponse.md)\>

标准化响应。

#### Throws

[ProviderError](ProviderError.md) 脚本指定错误、脚本耗尽或调用被取消。

#### Implementation of

[`LlmProvider`](../interfaces/LlmProvider.md).[`call`](../interfaces/LlmProvider.md#call)
