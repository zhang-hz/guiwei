# Interface: ProviderCapabilities

Provider 能力声明；用于路由资格校验。

## Properties

### nativeToolUpdate

```ts
readonly nativeToolUpdate: boolean;
```

是否支持 Provider 原生 `tool-update`（延迟工具激活）。

***

### reasoning

```ts
readonly reasoning: boolean;
```

是否支持思考模式协议（`reasoning_effort`、`thinking` 开关与 `reasoning_content` 回传）。

#### Remarks

未知 Provider（如 MiMo）默认关闭，避免发送 DeepSeek 专属字段；关闭时适配器同时忽略
请求中的思考参数并剥离历史 `reasoningContent`，回退请求保持原 Provider 的普通协议形态。

***

### vision

```ts
readonly vision: boolean;
```

是否支持视觉输入（图片消息）。
