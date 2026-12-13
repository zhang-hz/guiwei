# Class: MediaService

媒体域门面服务。

## Remarks

每个方法直接委托到负责的 service；不在门面层扩展状态或缓存，避免语义分叉。

## Constructors

### Constructor

```ts
new MediaService(options: MediaServiceOptions): MediaService;
```

#### Parameters

##### options

[`MediaServiceOptions`](../interfaces/MediaServiceOptions.md)

上传与访问服务。

#### Returns

`MediaService`

## Methods

### abort()

```ts
abort(
   scope: FamilyScope, 
   uploadId: string, 
   requestId: string
): Promise<void>;
```

中止上传（abort）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

##### uploadId

`string`

##### requestId

`string`

#### Returns

`Promise`\<`void`\>

***

### attach()

```ts
attach(
   tx: SqlExecutor, 
   fileId: string, 
   ownerType: FileOwnerType, 
   ownerId: string
): Promise<void>;
```

在调用方事务内登记文件引用（attach）。

#### Parameters

##### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

##### fileId

`string`

##### ownerType

[`FileOwnerType`](../type-aliases/FileOwnerType.md)

##### ownerId

`string`

#### Returns

`Promise`\<`void`\>

***

### complete()

```ts
complete(
   scope: FamilyScope, 
   uploadId: string, 
   sha256: string, 
   requestId: string
): Promise<{
  derivativeJobId: string | null;
  derivatives: {
     displayFileId: string | null;
     status: "queued" | "failed" | "ready";
     thumbFileId: string | null;
  };
  fileId: string;
  kind:   | "model_thumb"
     | "model_preview"
     | "item_photo"
     | "avatar"
     | "cabinet_photo"
     | "room_cover"
     | "reference_source"
     | "item_photo_display"
     | "item_photo_thumb"
     | "export_archive"
     | "import_csv";
  state: "committed";
}>;
```

完成上传（complete）并排队缩略图任务。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

##### uploadId

`string`

##### sha256

`string`

##### requestId

`string`

#### Returns

`Promise`\<\{
  `derivativeJobId`: `string` \| `null`;
  `derivatives`: \{
     `displayFileId`: `string` \| `null`;
     `status`: `"queued"` \| `"failed"` \| `"ready"`;
     `thumbFileId`: `string` \| `null`;
  \};
  `fileId`: `string`;
  `kind`:   \| `"model_thumb"`
     \| `"model_preview"`
     \| `"item_photo"`
     \| `"avatar"`
     \| `"cabinet_photo"`
     \| `"room_cover"`
     \| `"reference_source"`
     \| `"item_photo_display"`
     \| `"item_photo_thumb"`
     \| `"export_archive"`
     \| `"import_csv"`;
  `state`: `"committed"`;
\}\>

***

### createUpload()

```ts
createUpload(scope: FamilyScope, request: {
  fileName: string;
  kind:   | "item_photo"
     | "avatar"
     | "cabinet_photo"
     | "room_cover"
     | "reference_source";
  mime: "image/jpeg" | "image/png" | "image/webp" | "image/avif";
  referenceContext?: "model_generation";
  sha256?: string;
  sizeBytes: number;
}): Promise<{
  contentUrl: string;
  expiresAt: string;
  maxBytes: number;
  mode: "api_stream";
  uploadId: string;
}>;
```

创建上传会话（begin）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

##### request

###### fileName

`string` = `...`

原始文件名（≤255 字符，仅展示）。

###### kind

  \| `"item_photo"`
  \| `"avatar"`
  \| `"cabinet_photo"`
  \| `"room_cover"`
  \| `"reference_source"` = `...`

文件类型（不含派生图与导出包）。

###### mime

`"image/jpeg"` \| `"image/png"` \| `"image/webp"` \| `"image/avif"` = `...`

声明 MIME 类型（服务端校验魔数）；首版白名单 jpeg/png/webp/avif（ADR-158，HEIC/HEIF 不接收）。

###### referenceContext?

`"model_generation"` = `...`

参考照片用途；`reference_source` 必填 `model_generation`。

###### sha256?

`string` = `...`

期望 sha256（64 位小写十六进制，可选；用于秒传与完成校验）。

###### sizeBytes

`number` = `...`

声明字节数（1–100MB）。

#### Returns

`Promise`\<\{
  `contentUrl`: `string`;
  `expiresAt`: `string`;
  `maxBytes`: `number`;
  `mode`: `"api_stream"`;
  `uploadId`: `string`;
\}\>

***

### getStatus()

```ts
getStatus(scope: FamilyScope, uploadId: string): Promise<{
  expiresAt: string;
  receivedBytes: number;
  status: "expired" | "open" | "completed" | "aborted";
  uploadId: string;
}>;
```

读取上传状态。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

##### uploadId

`string`

#### Returns

`Promise`\<\{
  `expiresAt`: `string`;
  `receivedBytes`: `number`;
  `status`: `"expired"` \| `"open"` \| `"completed"` \| `"aborted"`;
  `uploadId`: `string`;
\}\>

***

### openContent()

```ts
openContent(scope: FamilyScope, fileId: string): Promise<FileContentHandle>;
```

鉴权读取文件内容（openContent）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

##### fileId

`string`

#### Returns

`Promise`\<[`FileContentHandle`](../interfaces/FileContentHandle.md)\>

***

### reconcileReferences()

```ts
reconcileReferences(executor: SqlExecutor, olderThanMs?: number): Promise<ReconcileUnreferencedFilesResult>;
```

对账：软删超宽限期仍无引用的文件（历史脏数据兜底；非终态 Run 资产受保护）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

##### olderThanMs?

`number`

宽限期（毫秒）；缺省 24h。

#### Returns

`Promise`\<[`ReconcileUnreferencedFilesResult`](../interfaces/ReconcileUnreferencedFilesResult.md)\>

软删文件数与被 Run 资产保护的文件数。

***

### release()

```ts
release(
   tx: SqlExecutor, 
   fileId: string, 
   ownerType: FileOwnerType, 
   ownerId: string
): Promise<boolean>;
```

在调用方事务内解除文件引用（release）。

#### Parameters

##### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

##### fileId

`string`

##### ownerType

[`FileOwnerType`](../type-aliases/FileOwnerType.md)

##### ownerId

`string`

#### Returns

`Promise`\<`boolean`\>

***

### writeContent()

```ts
writeContent(
   scope: FamilyScope, 
   uploadId: string, 
   source: AsyncIterable<Uint8Array<ArrayBufferLike>>
): Promise<{
  receivedBytes: number;
  uploadId: string;
}>;
```

写入上传内容（content）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

##### uploadId

`string`

##### source

`AsyncIterable`\<`Uint8Array`\<`ArrayBufferLike`\>\>

#### Returns

`Promise`\<\{
  `receivedBytes`: `number`;
  `uploadId`: `string`;
\}\>
