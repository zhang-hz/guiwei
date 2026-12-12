# Function: checkReadiness()

```ts
function checkReadiness(deps: ApiDependencies): Promise<ReadinessResult>;
```

执行就绪检查（API 启动与 `/readyz` 共用）。

## Parameters

### deps

[`ApiDependencies`](../../../deps/interfaces/ApiDependencies.md)

API 依赖。

## Returns

`Promise`\<`ReadinessResult`\>

检查结果；失败时 reasons 为可读原因列表。
