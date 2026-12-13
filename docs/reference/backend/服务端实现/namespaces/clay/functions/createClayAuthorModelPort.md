# Function: createClayAuthorModelPort()

```ts
function createClayAuthorModelPort(deps: ClayAuthorModelPortDeps): ClayAuthorModelPort;
```

创建生产模型回合端口。

## Parameters

### deps

[`ClayAuthorModelPortDeps`](../interfaces/ClayAuthorModelPortDeps.md)

网关、Run/家庭作用域、生成参数、取消与日志。

## Returns

`ClayAuthorModelPort`

`ClayAuthorModelPort`；每次 `turn` 恰好一次网关调用。

## Throws

[ClayAuthoringError](../classes/ClayAuthoringError.md) 未配置网关、Provider 失败/超时/截断/拒绝时抛出。
