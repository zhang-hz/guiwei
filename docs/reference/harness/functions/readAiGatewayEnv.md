# Function: readAiGatewayEnv()

```ts
function readAiGatewayEnv(env: Readonly<Record<string, string | undefined>>): AiGatewayEnvConfig;
```

读取 `AI_*` 环境配置。

## Parameters

### env

`Readonly`\<`Record`\<`string`, `string` \| `undefined`\>\>

环境变量表（通常为 `process.env`）。

## Returns

[`AiGatewayEnvConfig`](../interfaces/AiGatewayEnvConfig.md)

类型化配置；密钥为 [Secret](../classes/Secret.md)，不可被打印或序列化。

## Throws

Error 布尔键取值非法时抛出。
