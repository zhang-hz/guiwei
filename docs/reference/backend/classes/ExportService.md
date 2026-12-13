# Class: ExportService

导出服务。

## Constructors

### Constructor

```ts
new ExportService(options: ExportServiceOptions): ExportService;
```

#### Parameters

##### options

[`ExportServiceOptions`](../interfaces/ExportServiceOptions.md)

事务、任务、媒体存储/门面/访问与时钟。

#### Returns

`ExportService`

## Methods

### createAdminItemsExport()

```ts
createAdminItemsExport(
   tx: Tx, 
   input: CreateAdminItemsExportInput, 
   actor: {
  requestId: string | null;
  userId: string;
}
): Promise<{
  downloadUrl: string | null;
  error:   | {
     code: string;
     message: string;
   }
     | null;
  expiresAt: string | null;
  exportJobId: string;
  format: "json_zip" | "csv";
  progress: number;
  rowCount: number | null;
  stage: string | null;
  status: "queued" | "failed" | "expired" | "processing" | "ready";
  taskJobId: string;
}>;
```

创建管理台物品导出任务（家庭作用域；导出成功后可经下载地址取回）。

#### Parameters

##### tx

[`Tx`](../interfaces/Tx.md)

家庭作用域事务。

##### input

[`CreateAdminItemsExportInput`](../interfaces/CreateAdminItemsExportInput.md)

格式与筛选。

##### actor

操作者用户 id。

###### requestId

`string` \| `null`

###### userId

`string`

#### Returns

`Promise`\<\{
  `downloadUrl`: `string` \| `null`;
  `error`:   \| \{
     `code`: `string`;
     `message`: `string`;
   \}
     \| `null`;
  `expiresAt`: `string` \| `null`;
  `exportJobId`: `string`;
  `format`: `"json_zip"` \| `"csv"`;
  `progress`: `number`;
  `rowCount`: `number` \| `null`;
  `stage`: `string` \| `null`;
  `status`: `"queued"` \| `"failed"` \| `"expired"` \| `"processing"` \| `"ready"`;
  `taskJobId`: `string`;
\}\>

契约 `ExportJobResponse`。

***

### createFamilyExport()

```ts
createFamilyExport(
   tx: Tx, 
   input: CreateFamilyExportInput, 
   actor: {
  requestId: string | null;
  userId: string;
}
): Promise<{
  downloadUrl: string | null;
  error:   | {
     code: string;
     message: string;
   }
     | null;
  expiresAt: string | null;
  exportJobId: string;
  format: "json_zip" | "csv";
  progress: number;
  rowCount: number | null;
  stage: string | null;
  status: "queued" | "failed" | "expired" | "processing" | "ready";
  taskJobId: string;
}>;
```

创建家庭导出任务（家庭作用域；`export_jobs` 与 job 同事务）。

#### Parameters

##### tx

[`Tx`](../interfaces/Tx.md)

家庭作用域事务。

##### input

[`CreateFamilyExportInput`](../interfaces/CreateFamilyExportInput.md)

格式与是否包含照片。

##### actor

操作者用户 id。

###### requestId

`string` \| `null`

###### userId

`string`

#### Returns

`Promise`\<\{
  `downloadUrl`: `string` \| `null`;
  `error`:   \| \{
     `code`: `string`;
     `message`: `string`;
   \}
     \| `null`;
  `expiresAt`: `string` \| `null`;
  `exportJobId`: `string`;
  `format`: `"json_zip"` \| `"csv"`;
  `progress`: `number`;
  `rowCount`: `number` \| `null`;
  `stage`: `string` \| `null`;
  `status`: `"queued"` \| `"failed"` \| `"expired"` \| `"processing"` \| `"ready"`;
  `taskJobId`: `string`;
\}\>

契约 `ExportJobResponse`。

***

### getStatus()

```ts
getStatus(familyId: string, exportJobId: string): Promise<{
  downloadUrl: string | null;
  error:   | {
     code: string;
     message: string;
   }
     | null;
  expiresAt: string | null;
  exportJobId: string;
  format: "json_zip" | "csv";
  progress: number;
  rowCount: number | null;
  stage: string | null;
  status: "queued" | "failed" | "expired" | "processing" | "ready";
  taskJobId: string;
}>;
```

读取导出任务状态。

#### Parameters

##### familyId

`string`

家庭 id。

##### exportJobId

`string`

导出任务 id。

#### Returns

`Promise`\<\{
  `downloadUrl`: `string` \| `null`;
  `error`:   \| \{
     `code`: `string`;
     `message`: `string`;
   \}
     \| `null`;
  `expiresAt`: `string` \| `null`;
  `exportJobId`: `string`;
  `format`: `"json_zip"` \| `"csv"`;
  `progress`: `number`;
  `rowCount`: `number` \| `null`;
  `stage`: `string` \| `null`;
  `status`: `"queued"` \| `"failed"` \| `"expired"` \| `"processing"` \| `"ready"`;
  `taskJobId`: `string`;
\}\>

契约 `ExportJobResponse`。

#### Throws

import('./errors.js').AdminDomainError 不存在/跨家庭（404）。

***

### process()

```ts
process(context: ExportRunContext, payload: ExportJobPayload): Promise<void>;
```

Worker 执行切片：生成导出归档并更新任务状态。

#### Parameters

##### context

[`ExportRunContext`](../interfaces/ExportRunContext.md)

执行上下文（家庭作用域事务与进度）。

##### payload

[`ExportJobPayload`](../interfaces/ExportJobPayload.md)

任务载荷。

#### Returns

`Promise`\<`void`\>

#### Throws

[JobExecutionError](JobExecutionError.md) 导出失败（更新 `export_jobs.status='failed'` 后抛出）。
