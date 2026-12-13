# Class: FamilyDeletionCleanup

家庭注销冷静期到期执行器（`ops.cleanup` 的 `family-deletion` 目标）。

## Constructors

### Constructor

```ts
new FamilyDeletionCleanup(options: FamilyDeletionCleanupOptions): FamilyDeletionCleanup;
```

#### Parameters

##### options

[`FamilyDeletionCleanupOptions`](../interfaces/FamilyDeletionCleanupOptions.md)

事务边界/时钟/单批家庭数/事务预算/执行开关。

#### Returns

`FamilyDeletionCleanup`

## Methods

### deleteBatch()

```ts
deleteBatch(limit?: number): Promise<FamilyDeletionBatchResult>;
```

删除一批到期注销家庭（独立系统事务；幂等、可重试）。

#### Parameters

##### limit?

`number` = `...`

单批家庭数（缺省构造时批量）。

#### Returns

`Promise`\<[`FamilyDeletionBatchResult`](../interfaces/FamilyDeletionBatchResult.md)\>

删除计数、需物理删除的媒体键与是否还有后续批次。

***

### isEnabled()

```ts
isEnabled(): boolean;
```

执行开关是否已开启（开关 + 备份门同时满足）。

#### Returns

`boolean`
