# Class: QuotaService

家庭媒体配额服务。

## Constructors

### Constructor

```ts
new QuotaService(options: QuotaServiceOptions): QuotaService;
```

#### Parameters

##### options

[`QuotaServiceOptions`](../interfaces/QuotaServiceOptions.md)

配额、存储与可选日志。

#### Returns

`QuotaService`

## Methods

### assertCompleteAllowed()

```ts
assertCompleteAllowed(
   executor: SqlExecutor, 
   familyId: string, 
   finalBytes: number, 
   ownDeclaredBytes: number, 
   now: Date
): Promise<void>;
```

校验完成上传：把本会话从前述预占中剔除后再判断最终占用。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

##### familyId

`string`

家庭 ID。

##### finalBytes

`number`

本次文件最终字节数。

##### ownDeclaredBytes

`number`

本会话声明字节数（从预占中剔除）。

##### now

`Date`

当前时间。

#### Returns

`Promise`\<`void`\>

#### Throws

import('./errors.js').MediaError 超配额 429。

***

### assertCreateAllowed()

```ts
assertCreateAllowed(
   executor: SqlExecutor, 
   familyId: string, 
   incomingBytes: number, 
   now: Date
): Promise<QuotaSnapshot>;
```

校验创建上传：并发会话上限 + 配额预占 + 磁盘水位。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/池执行器。

##### familyId

`string`

家庭 ID。

##### incomingBytes

`number`

声明字节数。

##### now

`Date`

当前时间（注入测试时钟）。

#### Returns

`Promise`\<[`QuotaSnapshot`](../interfaces/QuotaSnapshot.md)\>

#### Throws

import('./errors.js').MediaError 超并发 429 RATE_LIMITED；超配额 429 QUOTA_EXCEEDED；
  磁盘水位达阈值 507 STORAGE_FULL。

***

### assertDiskWritable()

```ts
assertDiskWritable(): Promise<void>;
```

校验磁盘水位：≥90% 拒绝、≥80% 告警。

#### Returns

`Promise`\<`void`\>

***

### snapshot()

```ts
snapshot(
   executor: SqlExecutor, 
   familyId: string, 
   now: Date
): Promise<QuotaSnapshot>;
```

读取配额快照。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

##### familyId

`string`

##### now

`Date`

#### Returns

`Promise`\<[`QuotaSnapshot`](../interfaces/QuotaSnapshot.md)\>
