# Class: MediaWebpMigrationService

历史展示图片 WebP 迁移服务。

## Constructors

### Constructor

```ts
new MediaWebpMigrationService(options: MediaWebpMigrationServiceOptions): MediaWebpMigrationService;
```

#### Parameters

##### options

[`MediaWebpMigrationServiceOptions`](../interfaces/MediaWebpMigrationServiceOptions.md)

事务、存储、编解码与任务端口。

#### Returns

`MediaWebpMigrationService`

## Methods

### applyBatch()

```ts
applyBatch(input: {
  limit: number;
  requestId: string;
  runStartedAt: Date;
}): Promise<MediaWebpMigrationBatchResult>;
```

执行一批迁移。

#### Parameters

##### input

单批上限、本轮开始时间与请求标识。

###### limit

`number`

###### requestId

`string`

###### runStartedAt

`Date`

#### Returns

`Promise`\<[`MediaWebpMigrationBatchResult`](../interfaces/MediaWebpMigrationBatchResult.md)\>

本批处理/成功/失败/跳过计数；失败记录在下一轮可重试。

***

### plan()

```ts
plan(requestId: string): Promise<MediaWebpMigrationPlan>;
```

只读分类当前展示类原图。

#### Parameters

##### requestId

`string`

请求标识（系统事务）。

#### Returns

`Promise`\<[`MediaWebpMigrationPlan`](../interfaces/MediaWebpMigrationPlan.md)\>

分类计数报告；不写数据库、不读对象字节。
