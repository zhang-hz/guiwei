# Class: MediaArchiveService

媒体归档端口实现。

## Implements

- [`MediaArchivePort`](../interfaces/MediaArchivePort.md)

## Constructors

### Constructor

```ts
new MediaArchiveService(store: MediaStore): MediaArchiveService;
```

#### Parameters

##### store

[`MediaStore`](../interfaces/MediaStore.md)

#### Returns

`MediaArchiveService`

## Methods

### putArchive()

```ts
putArchive(tx: SqlExecutor, input: ArchiveInput): Promise<ArchivePutResult>;
```

在调用方事务内登记归档文件（内容寻址 + 引用）。

#### Parameters

##### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

家庭作用域事务执行器。

##### input

[`ArchiveInput`](../interfaces/ArchiveInput.md)

归属、字节、MIME、引用方与元信息。

#### Returns

`Promise`\<[`ArchivePutResult`](../interfaces/ArchivePutResult.md)\>

文件 id 与复用标记。

#### Throws

import('./errors.js').MediaError 跨家庭相同内容 409 `CONFLICT`。

#### Implementation of

[`MediaArchivePort`](../interfaces/MediaArchivePort.md).[`putArchive`](../interfaces/MediaArchivePort.md#putarchive)
