# Interface: CreateAdminExportServiceOptions

导出服务单独装配选项（Worker 宿主只需导出能力）。

## Properties

### access

```ts
readonly access: FileAccessService;
```

***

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

### media

```ts
readonly media: MediaService;
```

***

### pool

```ts
readonly pool: Pool;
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
