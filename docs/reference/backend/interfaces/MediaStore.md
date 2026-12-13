# Interface: MediaStore

存储抽象端口；测试与未来对象存储适配器实现同一契约。

## Properties

### root

```ts
readonly root: string;
```

根目录（服务端配置；不对外暴露给客户端）。

## Methods

### cleanupUploadTemp()

```ts
cleanupUploadTemp(uploadId: string): Promise<void>;
```

清理某上传会话的临时目录（幂等）。

#### Parameters

##### uploadId

`string`

#### Returns

`Promise`\<`void`\>

***

### deleteObject()

```ts
deleteObject(storageKey: string): Promise<void>;
```

删除对象（不存在时幂等成功）。

#### Parameters

##### storageKey

`string`

#### Returns

`Promise`\<`void`\>

***

### ensureReady()

```ts
ensureReady(): Promise<void>;
```

确保根目录与子目录存在且可写（启动/健康检查调用）。

#### Returns

`Promise`\<`void`\>

***

### getStream()

```ts
getStream(storageKey: string): ReadableStream;
```

读取对象流。

#### Parameters

##### storageKey

`string`

#### Returns

`ReadableStream`

***

### hashUploadTemp()

```ts
hashUploadTemp(uploadId: string): Promise<string | null>;
```

计算上传临时文件 sha256；不存在返回 null。

#### Parameters

##### uploadId

`string`

#### Returns

`Promise`\<`string` \| `null`\>

***

### health()

```ts
health(): Promise<MediaStoreHealth>;
```

磁盘健康信息；根目录不可用时抛错。

#### Returns

`Promise`\<[`MediaStoreHealth`](MediaStoreHealth.md)\>

***

### listObjectKeys()

```ts
listObjectKeys(): Promise<readonly string[]>;
```

枚举全部内容寻址对象键（GC 孤儿检测用）。

#### Returns

`Promise`\<readonly `string`[]\>

***

### listStaleUploadIds()

```ts
listStaleUploadIds(olderThanMs: number): Promise<readonly string[]>;
```

列出超过保留时长的临时上传目录 ID（GC 用）。

#### Parameters

##### olderThanMs

`number`

#### Returns

`Promise`\<readonly `string`[]\>

***

### objectMtime()

```ts
objectMtime(storageKey: string): Promise<Date | null>;
```

读取对象修改时间；不存在返回 null。

#### Parameters

##### storageKey

`string`

#### Returns

`Promise`\<`Date` \| `null`\>

***

### promoteUpload()

```ts
promoteUpload(uploadId: string, sha256Hex: string): Promise<PromotedObject>;
```

把上传临时文件归档为内容寻址对象（幂等；已存在同内容对象时丢弃临时文件）。

#### Parameters

##### uploadId

`string`

上传会话 ID。

##### sha256Hex

`string`

已校验的内容 sha256。

#### Returns

`Promise`\<[`PromotedObject`](PromotedObject.md)\>

归档结果。

***

### putBuffer()

```ts
putBuffer(data: Buffer): Promise<PromotedObject>;
```

写入内存缓冲为内容寻址对象（派生资产）。

#### Parameters

##### data

`Buffer`

字节内容。

#### Returns

`Promise`\<[`PromotedObject`](PromotedObject.md)\>

归档结果。

***

### readUploadHead()

```ts
readUploadHead(uploadId: string, length?: number): Promise<Buffer<ArrayBufferLike> | null>;
```

读取上传临时文件头（魔数嗅探用）；不存在返回 null。

#### Parameters

##### uploadId

`string`

##### length?

`number`

#### Returns

`Promise`\<`Buffer`\<`ArrayBufferLike`\> \| `null`\>

***

### readUploadTemp()

```ts
readUploadTemp(uploadId: string): Promise<Buffer<ArrayBufferLike> | null>;
```

读取上传临时文件全部字节（完成校验用；上限受声明大小约束）。

#### Parameters

##### uploadId

`string`

#### Returns

`Promise`\<`Buffer`\<`ArrayBufferLike`\> \| `null`\>

***

### statObject()

```ts
statObject(storageKey: string): Promise<
  | {
  sizeBytes: number;
}
| null>;
```

读取对象字节数；不存在返回 null。

#### Parameters

##### storageKey

`string`

#### Returns

`Promise`\<
  \| \{
  `sizeBytes`: `number`;
\}
  \| `null`\>

***

### statUploadTemp()

```ts
statUploadTemp(uploadId: string): Promise<
  | {
  sizeBytes: number;
}
| null>;
```

读取上传临时文件信息；不存在返回 null。

#### Parameters

##### uploadId

`string`

#### Returns

`Promise`\<
  \| \{
  `sizeBytes`: `number`;
\}
  \| `null`\>

***

### writeUploadTemp()

```ts
writeUploadTemp(
   uploadId: string, 
   source: AsyncIterable<Uint8Array<ArrayBufferLike>>, 
   maxBytes: number
): Promise<UploadTempResult>;
```

流式写入上传临时文件。

#### Parameters

##### uploadId

`string`

上传会话 ID（UUID）。

##### source

`AsyncIterable`\<`Uint8Array`\<`ArrayBufferLike`\>\>

字节流（HTTP 请求体）。

##### maxBytes

`number`

本次允许的最大字节数。

#### Returns

`Promise`\<[`UploadTempResult`](UploadTempResult.md)\>

临时路径、字节数与内容 sha256。

#### Throws

import('./errors.js').MediaError 超限时 413 并清理临时文件。
