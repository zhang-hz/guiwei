# Function: loadConfig()

```ts
function loadConfig(rawEnv?: ProcessEnv, context?: ConfigContext): Config;
```

从环境变量加载并校验部署配置。

## Parameters

### rawEnv?

`ProcessEnv` = `process.env`

环境变量来源，默认 `process.env`；测试可注入显式对象。

### context?

[`ConfigContext`](../type-aliases/ConfigContext.md) = `'api'`

进程角色：`api`/`worker` 校验 Web 与媒体必填项；`cli` 只要求数据库连接与 operator 身份。

## Returns

[`Config`](../interfaces/Config.md)

不可变的分组配置对象。

## Throws

[ConfigError](../classes/ConfigError.md) 任一必填项缺失、类型非法或跨字段约束不满足。
