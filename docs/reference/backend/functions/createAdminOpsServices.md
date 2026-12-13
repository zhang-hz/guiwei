# Function: createAdminOpsServices()

```ts
function createAdminOpsServices(options: CreateAdminOpsServicesOptions): AdminOpsServices;
```

装配 CLI 运维服务（jobs retry/cancel、ops status、audit tail）。

## Parameters

### options

[`CreateAdminOpsServicesOptions`](../interfaces/CreateAdminOpsServicesOptions.md)

事务/任务/媒体配额与存储。

## Returns

[`AdminOpsServices`](../interfaces/AdminOpsServices.md)

管理台与任务管理服务。
