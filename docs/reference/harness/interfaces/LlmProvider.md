# Interface: LlmProvider

Provider 适配器接口。

## Remarks

适配器只做协议转换：构造请求、解析响应、归一错误；不重试、不路由、不计量。
全部尝试由网关统一编排，保证审计与成本口径一致。

## Properties

### capabilities

```ts
readonly capabilities: ProviderCapabilities;
```

能力声明；用于 `tool-update` 资格与视觉能力校验。

***

### id

```ts
readonly id: string;
```

Provider 标识（如 `deepseek`、`mimo`）；与部署配置的 Provider 名一致。

## Methods

### call()

```ts
call(invocation: ProviderInvocation): Promise<LlmProviderResponse>;
```

执行一次调用。

#### Parameters

##### invocation

[`ProviderInvocation`](ProviderInvocation.md)

已装配上下文的请求。

#### Returns

`Promise`\<[`LlmProviderResponse`](LlmProviderResponse.md)\>

标准化响应；含用量与结束原因。

#### Throws

import('./errors.js').ProviderError 协议/网络/内容拒绝等失败；不得抛裸错误。
