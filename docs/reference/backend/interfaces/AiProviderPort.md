# Interface: AiProviderPort

Provider 端口（生产为 Harness 网关适配器；测试注入 Mock，无网络）。

## Methods

### complete()

```ts
complete(request: AiProviderRequest): Promise<AiProviderResult>;
```

#### Parameters

##### request

[`AiProviderRequest`](AiProviderRequest.md)

#### Returns

`Promise`\<[`AiProviderResult`](../type-aliases/AiProviderResult.md)\>
