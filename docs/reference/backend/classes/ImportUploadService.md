# Class: ImportUploadService

管理台 CSV 导入上传服务。

## Constructors

### Constructor

```ts
new ImportUploadService(options: ImportUploadServiceOptions): ImportUploadService;
```

#### Parameters

##### options

[`ImportUploadServiceOptions`](../interfaces/ImportUploadServiceOptions.md)

事务边界/存储/时钟/id 生成器。

#### Returns

`ImportUploadService`

## Methods

### abort()

```ts
abort(
   scope: FamilyScope, 
   uploadId: string, 
   meta: ImportUploadMeta
): Promise<{
  status: "aborted";
  uploadId: string;
}>;
```

取消上传（幂等；清理临时文件；已完成/已消费会话不可取消）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### uploadId

`string`

上传会话 id。

##### meta

[`ImportUploadMeta`](../interfaces/ImportUploadMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `status`: `"aborted"`;
  `uploadId`: `string`;
\}\>

最终状态。

#### Throws

不存在（404）或会话已完成/已消费（409）。

***

### create()

```ts
create(
   scope: FamilyScope, 
   input: {
  filename: string;
  sha256?: string;
  sizeBytes: number;
}, 
   meta: ImportUploadMeta
): Promise<{
  contentUrl: string;
  expiresAt: string;
  maxBytes: number;
  mime: "text/csv";
  uploadId: string;
}>;
```

创建上传会话（声明文件名/大小/可选哈希）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### input

声明信息（合法性与上限由共享 schema 已校验）。

###### filename

`string` = `...`

原始文件名（1–255；只展示，不参与存储路径）。

###### sha256?

`string` = `...`

声明内容 SHA-256（64 位小写十六进制；可选，服务端写入后仍以实际值裁决）。

###### sizeBytes

`number` = `...`

声明字节数（1–100 MiB）。

##### meta

[`ImportUploadMeta`](../interfaces/ImportUploadMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `contentUrl`: `string`;
  `expiresAt`: `string`;
  `maxBytes`: `number`;
  `mime`: `"text/csv"`;
  `uploadId`: `string`;
\}\>

会话 id、上限、MIME、内容端点与过期时间。

#### Throws

声明大小超限/并发会话过多（422/409）。

***

### findByFileId()

```ts
findByFileId(scope: FamilyScope, fileId: string): Promise<string | null>;
```

按文件 id 查询上传会话（应用成功后标记消费用）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### fileId

`string`

文件 id。

#### Returns

`Promise`\<`string` \| `null`\>

上传会话 id；无匹配返回 null。

***

### getStatus()

```ts
getStatus(scope: FamilyScope, uploadId: string): Promise<{
  completedAt: string | null;
  contentHash: string | null;
  declaredSizeBytes: number;
  expiresAt: string;
  fileId: string | null;
  filename: string;
  receivedBytes: number;
  status: "expired" | "open" | "consumed" | "completed" | "aborted";
  uploadId: string;
}>;
```

上传状态（前端进度/失败恢复）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### uploadId

`string`

上传会话 id。

#### Returns

`Promise`\<\{
  `completedAt`: `string` \| `null`;
  `contentHash`: `string` \| `null`;
  `declaredSizeBytes`: `number`;
  `expiresAt`: `string`;
  `fileId`: `string` \| `null`;
  `filename`: `string`;
  `receivedBytes`: `number`;
  `status`: `"expired"` \| `"open"` \| `"consumed"` \| `"completed"` \| `"aborted"`;
  `uploadId`: `string`;
\}\>

状态、声明/实际大小、哈希与文件 id。

#### Throws

不存在/跨家庭（404）。

***

### markConsumed()

```ts
markConsumed(scope: FamilyScope, uploadId: string): Promise<boolean>;
```

标记会话已消费（应用导入成功后调用；幂等）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### uploadId

`string`

上传会话 id（可由 fileId 反查）。

#### Returns

`Promise`\<`boolean`\>

是否更新。

***

### writeContent()

```ts
writeContent(
   scope: FamilyScope, 
   uploadId: string, 
   source: AsyncIterable<Uint8Array<ArrayBufferLike>>, 
   meta: ImportUploadMeta
): Promise<{
  contentHash: string;
  fileId: string;
  filename: string;
  sizeBytes: number;
  uploadId: string;
}>;
```

写入 CSV 字节流并完成校验（只在 open 且未过期时接受）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### uploadId

`string`

上传会话 id。

##### source

`AsyncIterable`\<`Uint8Array`\<`ArrayBufferLike`\>\>

请求体字节流。

##### meta

[`ImportUploadMeta`](../interfaces/ImportUploadMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `contentHash`: `string`;
  `fileId`: `string`;
  `filename`: `string`;
  `sizeBytes`: `number`;
  `uploadId`: `string`;
\}\>

文件 id / 内容哈希 / 实际字节数。

#### Throws

会话不存在（404）、状态不允许（409）、大小/类型/哈希不符（422）。
