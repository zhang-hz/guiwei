# Class: LocalMediaStore

本地磁盘实现。

## Implements

- [`MediaStore`](../interfaces/MediaStore.md)

## Constructors

### Constructor

```ts
new LocalMediaStore(options: LocalMediaStoreOptions): LocalMediaStore;
```

#### Parameters

##### options

[`LocalMediaStoreOptions`](../interfaces/LocalMediaStoreOptions.md)

根目录与可选日志/时钟。

#### Returns

`LocalMediaStore`

## Properties

### root

```ts
readonly root: string;
```

根目录绝对路径。

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`root`](../interfaces/MediaStore.md#root)

## Methods

### assertWritable()

```ts
assertWritable(): Promise<MediaStoreHealth>;
```

检查磁盘水位并记录告警。

#### Returns

`Promise`\<[`MediaStoreHealth`](../interfaces/MediaStoreHealth.md)\>

#### Throws

import('./errors.js').MediaError 已用比例 ≥ [DISK\_REJECT\_RATIO](../variables/DISK_REJECT_RATIO.md) 时 507。

***

### cleanupUploadTemp()

```ts
cleanupUploadTemp(uploadId: string): Promise<void>;
```

清理上传临时目录。

#### Parameters

##### uploadId

`string`

#### Returns

`Promise`\<`void`\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`cleanupUploadTemp`](../interfaces/MediaStore.md#cleanupuploadtemp)

***

### deleteObject()

```ts
deleteObject(storageKey: string): Promise<void>;
```

删除对象（幂等）。

#### Parameters

##### storageKey

`string`

#### Returns

`Promise`\<`void`\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`deleteObject`](../interfaces/MediaStore.md#deleteobject)

***

### ensureReady()

```ts
ensureReady(): Promise<void>;
```

确保根目录可用。

#### Returns

`Promise`\<`void`\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`ensureReady`](../interfaces/MediaStore.md#ensureready)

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

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`getStream`](../interfaces/MediaStore.md#getstream)

***

### hashUploadTemp()

```ts
hashUploadTemp(uploadId: string): Promise<string | null>;
```

计算上传临时文件 sha256。

#### Parameters

##### uploadId

`string`

#### Returns

`Promise`\<`string` \| `null`\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`hashUploadTemp`](../interfaces/MediaStore.md#hashuploadtemp)

***

### health()

```ts
health(): Promise<MediaStoreHealth>;
```

读取磁盘健康信息。

#### Returns

`Promise`\<[`MediaStoreHealth`](../interfaces/MediaStoreHealth.md)\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`health`](../interfaces/MediaStore.md#health)

***

### listObjectKeys()

```ts
listObjectKeys(): Promise<readonly string[]>;
```

枚举全部内容寻址对象键。

#### Returns

`Promise`\<readonly `string`[]\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`listObjectKeys`](../interfaces/MediaStore.md#listobjectkeys)

***

### listStaleUploadIds()

```ts
listStaleUploadIds(olderThanMs: number): Promise<readonly string[]>;
```

列出陈旧临时上传目录。

#### Parameters

##### olderThanMs

`number`

#### Returns

`Promise`\<readonly `string`[]\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`listStaleUploadIds`](../interfaces/MediaStore.md#liststaleuploadids)

***

### objectMtime()

```ts
objectMtime(storageKey: string): Promise<Date | null>;
```

读取对象 mtime。

#### Parameters

##### storageKey

`string`

#### Returns

`Promise`\<`Date` \| `null`\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`objectMtime`](../interfaces/MediaStore.md#objectmtime)

***

### promoteUpload()

```ts
promoteUpload(uploadId: string, sha256Hex: string): Promise<PromotedObject>;
```

把临时文件归档为内容寻址对象。

#### Parameters

##### uploadId

`string`

##### sha256Hex

`string`

#### Returns

`Promise`\<[`PromotedObject`](../interfaces/PromotedObject.md)\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`promoteUpload`](../interfaces/MediaStore.md#promoteupload)

***

### putBuffer()

```ts
putBuffer(data: Buffer): Promise<PromotedObject>;
```

写入内存缓冲（派生资产）。

#### Parameters

##### data

`Buffer`

#### Returns

`Promise`\<[`PromotedObject`](../interfaces/PromotedObject.md)\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`putBuffer`](../interfaces/MediaStore.md#putbuffer)

***

### readUploadHead()

```ts
readUploadHead(uploadId: string, length?: number): Promise<Buffer<ArrayBufferLike> | null>;
```

读取上传临时文件头。

#### Parameters

##### uploadId

`string`

##### length?

`number` = `64`

#### Returns

`Promise`\<`Buffer`\<`ArrayBufferLike`\> \| `null`\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`readUploadHead`](../interfaces/MediaStore.md#readuploadhead)

***

### readUploadTemp()

```ts
readUploadTemp(uploadId: string): Promise<Buffer<ArrayBufferLike> | null>;
```

读取上传临时文件全部字节。

#### Parameters

##### uploadId

`string`

#### Returns

`Promise`\<`Buffer`\<`ArrayBufferLike`\> \| `null`\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`readUploadTemp`](../interfaces/MediaStore.md#readuploadtemp)

***

### statObject()

```ts
statObject(storageKey: string): Promise<
  | {
  sizeBytes: number;
}
| null>;
```

读取对象大小。

#### Parameters

##### storageKey

`string`

#### Returns

`Promise`\<
  \| \{
  `sizeBytes`: `number`;
\}
  \| `null`\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`statObject`](../interfaces/MediaStore.md#statobject)

***

### statUploadTemp()

```ts
statUploadTemp(uploadId: string): Promise<
  | {
  sizeBytes: number;
}
| null>;
```

读取上传临时文件信息。

#### Parameters

##### uploadId

`string`

#### Returns

`Promise`\<
  \| \{
  `sizeBytes`: `number`;
\}
  \| `null`\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`statUploadTemp`](../interfaces/MediaStore.md#statuploadtemp)

***

### writeUploadTemp()

```ts
writeUploadTemp(
   uploadId: string, 
   source: AsyncIterable<Uint8Array<ArrayBufferLike>>, 
   maxBytes: number
): Promise<UploadTempResult>;
```

流式写入上传临时文件（边写边算 sha256/大小）。

#### Parameters

##### uploadId

`string`

##### source

`AsyncIterable`\<`Uint8Array`\<`ArrayBufferLike`\>\>

##### maxBytes

`number`

#### Returns

`Promise`\<[`UploadTempResult`](../interfaces/UploadTempResult.md)\>

#### Implementation of

[`MediaStore`](../interfaces/MediaStore.md).[`writeUploadTemp`](../interfaces/MediaStore.md#writeuploadtemp)
