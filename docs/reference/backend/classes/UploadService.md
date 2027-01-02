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
   requestId: string, 
   options?: CompleteUploadOptions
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

##### options?

[`CompleteUploadOptions`](../interfaces/CompleteUploadOptions.md) = `{}`

服务端来源语义；条码商品图导入必须传 `catalog_barcode` 以跳过 WebP 规范化。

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
  mime: "image/webp" | "image/jpeg" | "image/png" | "image/avif";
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

`"image/webp"` \| `"image/jpeg"` \| `"image/png"` \| `"image/avif"` = `...`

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

### importImage()

```ts
importImage(scope: FamilyScope, input: ImportImageInput): Promise<ImportedImage>;
```

服务端导入图片：复用上传三段式归档为 `item_photo`，返回文件 ID 与像素尺寸。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域（文件归属与内容寻址去重范围）。

##### input

[`ImportImageInput`](../interfaces/ImportImageInput.md)

已校验的字节、MIME、文件名、来源标记与请求 ID。

#### Returns

`Promise`\<[`ImportedImage`](../interfaces/ImportedImage.md)\>

已提交文件 ID 与像素宽高；同家庭相同内容复用既有文件。

#### Throws

[MediaError](MediaError.md) 配额/格式/大小/存储失败；失败时尽力中止上传会话释放临时文件。

#### Remarks

供商品图准备等「服务端来源」复用上传协议，不经过 HTTP 上传端点；
文件流与解码仍在数据库事务外执行，完成事务只写 `files`、审计与缩略图任务。
`source='catalog_barcode'` 时强制跳过 WebP 规范化，原样归档并写入条码来源标记。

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
