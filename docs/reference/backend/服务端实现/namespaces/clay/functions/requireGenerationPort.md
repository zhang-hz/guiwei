# Function: requireGenerationPort()

```ts
function requireGenerationPort(deps: ModelLibraryServiceDeps): ModelGenerationPort;
```

读取内容生产链端口；未装配时 fail-closed。

## Parameters

### deps

[`ModelLibraryServiceDeps`](../interfaces/ModelLibraryServiceDeps.md)

服务依赖。

## Returns

[`ModelGenerationPort`](../interfaces/ModelGenerationPort.md)

内容生产链端口。

## Throws

import('./errors.js').ModelLibraryError 未装配时 503 `NOT_READY`。
