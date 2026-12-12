# Function: requireOperatorId()

```ts
function requireOperatorId(config: Config): string;
```

读取离线 CLI 必填的操作者身份。

## Parameters

### config

[`Config`](../interfaces/Config.md)

## Returns

`string`

## Remarks

所有运维命令写审计时必须带 operator；缺失时显式失败，不允许匿名执行。
与 API 启动校验分离，因为服务进程本身不需要该键。

## Throws

[ConfigError](../classes/ConfigError.md) 未配置 `OPS_OPERATOR_ID` 时抛出。
