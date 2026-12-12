# Class: ReminderScanService

提醒扫描服务。

## Constructors

### Constructor

```ts
new ReminderScanService(options: ReminderScanServiceOptions): ReminderScanService;
```

#### Parameters

##### options

[`ReminderScanServiceOptions`](../interfaces/ReminderScanServiceOptions.md)

通知服务、计数端口与时钟。

#### Returns

`ReminderScanService`

## Methods

### listDueFamilies()

```ts
listDueFamilies(
   executor: SqlExecutor, 
   now?: Date, 
   limit?: number
): Promise<string[]>;
```

列出到期待扫描的家庭。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

系统事务/池执行器。

##### now?

`Date` = `...`

当前时刻。

##### limit?

`number` = `MAX_FAMILIES_PER_SCAN`

家庭数量上限（默认 [MAX\_FAMILIES\_PER\_SCAN](../variables/MAX_FAMILIES_PER_SCAN.md)）。

#### Returns

`Promise`\<`string`[]\>

家庭 id 列表。

***

### scanFamily()

```ts
scanFamily(
   executor: SqlExecutor, 
   familyId: string, 
   now?: Date
): Promise<ScanFamilyResult>;
```

扫描单个家庭（在家庭作用域事务内调用；幂等）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

家庭作用域事务执行器。

##### familyId

`string`

家庭 id。

##### now?

`Date` = `...`

当前时刻（测试注入）。

#### Returns

`Promise`\<[`ScanFamilyResult`](../interfaces/ScanFamilyResult.md)\>

扫描结果（新建/跳过数量）。
