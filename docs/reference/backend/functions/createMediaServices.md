# Function: createMediaServices()

```ts
function createMediaServices(options: CreateMediaServicesOptions): MediaServices;
```

装配媒体服务集合。

## Parameters

### options

[`CreateMediaServicesOptions`](../interfaces/CreateMediaServicesOptions.md)

事务、配置、任务服务与可选覆盖端口。

## Returns

[`MediaServices`](../interfaces/MediaServices.md)

媒体服务集合；调用方可按需使用（API 用 upload/access，Worker 用 thumbnail/gc）。
