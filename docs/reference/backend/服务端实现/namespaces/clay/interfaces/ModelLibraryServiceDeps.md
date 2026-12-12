# Interface: ModelLibraryServiceDeps

命令服务依赖。

## Properties

### assets

```ts
readonly assets: ModelAssetPort;
```

媒体资产端口（媒体域实现）。

***

### binding

```ts
readonly binding: ModelBindingPort;
```

物品绑定端口（物品域实现）。

***

### clock?

```ts
readonly clock?: () => Date;
```

时钟注入（测试确定性）。

#### Returns

`Date`

***

### generation?

```ts
readonly generation?: ModelGenerationPort;
```

内容生产链端口（P3 适配；未装配时生成命令 fail-closed `NOT_READY`）。

***

### logger?

```ts
readonly logger?: AppLogger;
```

结构化日志器（命令结果观测；不写产品审计）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界。
