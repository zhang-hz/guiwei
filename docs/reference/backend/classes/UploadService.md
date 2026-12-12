# Class: UploadService

上传服务。

## Constructors

### Constructor

```ts
new UploadService(options: UploadServiceOptions): UploadService;
```

#### Parameters

##### options

[`UploadServiceOptions`](../interfaces/UploadServiceOptions.md)

事务/存储/编解码/配额/任务端口与配置。

#### Returns

`UploadService`

## Methods

### abort()

```ts
abort(
   scope: FamilyScope, 
   uploadId: string, 
   requestId: string
): Promise<void>;
```

中止上传会话。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域（必须为创建者）。

##### uploadId

`string`

上传会话 ID。

##### requestId

`string`

请求标识（审计）。

#### Returns

`Promise`\<`void`\>

#### Throws

[MediaError](MediaError.md) 会话不存在/已完成/非本人时失败。

***

### complete()

```ts
complete(
   scope: FamilyScope, 
   uploadId: string, 
   sha256Hex: string, 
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

完成上传：校验 → 归档 → 同事务写 files/审计/缩略图任务。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域（必须为创建者）。

##### uploadId

`string`

上传会话 ID。

##### sha256Hex

`string`

请求体声明的整体 sha256。

##### requestId

`string`

请求标识（审计）。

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

完成响应（201）；同家庭秒传返回既有 fileId 与派生状态。

#### Throws

[MediaError](MediaError.md) 会话状态/哈希/格式/配额/跨家庭冲突等失败。

***

### createUpload()

```ts
createUpload(
   scope: FamilyScope, 
   request: {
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
}, 
   requestId?: string
): Promise<{
  contentUrl: string;
  expiresAt: string;
  maxBytes: number;
  mode: "api_stream";
  uploadId: string;
}>;
```

创建上传会话。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域（创建者）。

##### request

共享请求体。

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

声明字节数（1–20MB）。

##### requestId?

`string`

关联请求 ID（拒绝审计使用；缺省按创建者生成）。

#### Returns

`Promise`\<\{
  `contentUrl`: `string`;
  `expiresAt`: `string`;
  `maxBytes`: `number`;
  `mode`: `"api_stream"`;
  `uploadId`: `string`;
\}\>

创建响应（201）。

#### Throws

[MediaError](MediaError.md) 参数/配额/并发/磁盘水位失败。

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

读取上传状态（仅创建者）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### uploadId

`string`

上传会话 ID。

#### Returns

`Promise`\<\{
  `expiresAt`: `string`;
  `receivedBytes`: `number`;
  `status`: `"expired"` \| `"open"` \| `"completed"` \| `"aborted"`;
  `uploadId`: `string`;
\}\>

共享状态 DTO；过期未标记的 open 会话按 expired 展示。

***

### writeContent()

```ts
writeContent(
   scope: FamilyScope, 
   uploadId: string, 
   source: AsyncIterable<Uint8Array<ArrayBufferLike>>, 
   requestId?: string
): Promise<{
  receivedBytes: number;
  uploadId: string;
}>;
```

写入上传内容（幂等覆盖；重试同一会话安全）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域（必须为创建者）。

##### uploadId

`string`

上传会话 ID。

##### source

`AsyncIterable`\<`Uint8Array`\<`ArrayBufferLike`\>\>

请求体字节流。

##### requestId?

`string`

关联请求 ID（拒绝审计使用）。

#### Returns

`Promise`\<\{
  `receivedBytes`: `number`;
  `uploadId`: `string`;
\}\>

已接收字节数。

#### Throws

[MediaError](MediaError.md) 会话不可用/超声明/魔数与声明不符。
