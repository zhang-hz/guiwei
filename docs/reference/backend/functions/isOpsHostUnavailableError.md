# Function: isOpsHostUnavailableError()

```ts
function isOpsHostUnavailableError(value: unknown): value is OpsHostUnavailableError;
```

判断代理不可用错误。

同时接受 `instanceof` 与稳定 `name`：API 进程可能从构建产物加载实现，而测试替身从源码
加载，跨包/跨构建的类身份不能作为唯一判据。

## Parameters

### value

`unknown`

## Returns

`value is OpsHostUnavailableError`
