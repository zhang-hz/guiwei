# Interface: CreateAdminOpsServicesOptions

CLI 运维服务装配选项。

## Properties

### clock?

```ts
readonly clock?: () => Date;
```

#### Returns

`Date`

***

### jobs

```ts
readonly jobs: JobsService;
```

***

### quota

```ts
readonly quota: QuotaService;
```

***

### store

```ts
readonly store: MediaStore;
```

***

### uow

```ts
readonly uow: UnitOfWork;
```
