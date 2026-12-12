# Function: readClayRenderLeaseConfig()

```ts
function readClayRenderLeaseConfig(env?: ProcessEnv): ClayRenderLeaseConfig;
```

从环境变量读取租约配置（只读；不写 env）。

## Parameters

### env?

`ProcessEnv` = `process.env`

环境变量（缺省 `process.env`，测试注入）。

## Returns

[`ClayRenderLeaseConfig`](../interfaces/ClayRenderLeaseConfig.md)

校验后的配置。
