# Interface: MediaGcServiceOptions

GC 服务构造选项。

## Properties

### logger?

```ts
readonly logger?: AppLogger;
```

日志器。

***

### now?

```ts
readonly now?: () => Date;
```

时钟注入。

#### Returns

`Date`

***

### store

```ts
readonly store: MediaStore;
```

存储端口。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界。
