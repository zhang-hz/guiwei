# Function: parseAiEnv()

```ts
function parseAiEnv(env: Readonly<Record<string, string | undefined>>): ResolvedAiEnv;
```

解析 AI 部署配置。

## Parameters

### env

`Readonly`\<`Record`\<`string`, `string` \| `undefined`\>\>

环境变量表（通常为 `process.env`）。

## Returns

[`ResolvedAiEnv`](../interfaces/ResolvedAiEnv.md)

类型化配置；密钥保持字符串（仅服务端内存使用）。

## Throws

Error 形状非法时抛出，错误信息只列键名与校验原因，不回显任何值。
