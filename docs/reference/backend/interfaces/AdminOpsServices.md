# Interface: AdminOpsServices

CLI 运维服务（离线：任务管理与审计/存储只读）。

## Properties

### admin

```ts
readonly admin: AdminService;
```

管理台统计/审计/存储。

***

### jobsAdmin

```ts
readonly jobsAdmin: JobsAdminService;
```

任务管理（列表/详情/重试/取消）。
