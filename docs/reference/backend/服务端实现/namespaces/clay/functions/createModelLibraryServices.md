# Function: createModelLibraryServices()

```ts
function createModelLibraryServices(deps: ModelLibraryServiceDeps): ModelLibraryServices;
```

装配模型库服务集合（无状态；同一依赖容器可复用）。

## Parameters

### deps

[`ModelLibraryServiceDeps`](../interfaces/ModelLibraryServiceDeps.md)

事务边界、端口与时钟。

## Returns

[`ModelLibraryServices`](../interfaces/ModelLibraryServices.md)

服务集合。
