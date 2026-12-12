# Class: FileAccessService

文件访问与引用服务。

## Constructors

### Constructor

```ts
new FileAccessService(options: FileAccessServiceOptions): FileAccessService;
```

#### Parameters

##### options

[`FileAccessServiceOptions`](../interfaces/FileAccessServiceOptions.md)

事务与存储。

#### Returns

`FileAccessService`

## Methods

### attachRef()

```ts
attachRef(
   tx: SqlExecutor, 
   fileId: string, 
   ownerType: FileOwnerType, 
   ownerId: string
): Promise<void>;
```

在调用方事务内登记文件引用。

#### Parameters

##### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

调用方事务（通常为 items/models 的家庭事务）。

##### fileId

`string`

文件 ID。

##### ownerType

[`FileOwnerType`](../type-aliases/FileOwnerType.md)

引用方类型。

##### ownerId

`string`

引用方 ID。

#### Returns

`Promise`\<`void`\>

#### Remarks

幂等；若文件此前因无引用被软删（GC 宽限期内），登记引用时恢复为 committed，
避免「恢复物品/重新引用」得到 404。

***

### fileUrl()

```ts
fileUrl(fileId: string): string;
```

生成内容访问地址（不透明 fileId；同源鉴权 Cookie）。

#### Parameters

##### fileId

`string`

文件 ID。

#### Returns

`string`

形如 `/api/v1/media/<id>/content` 的相对地址。

***

### openContent()

```ts
openContent(scope: FamilyScope, fileId: string): Promise<FileContentHandle>;
```

打开已鉴权文件内容。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### fileId

`string`

文件 ID。

#### Returns

`Promise`\<[`FileContentHandle`](../interfaces/FileContentHandle.md)\>

文件行 + 内容流 + 弱 ETag。

#### Throws

import('./errors.js').MediaError 文件不存在/跨家庭/物理对象缺失时 404。

***

### openSystemContent()

```ts
openSystemContent(fileId: string): Promise<FileContentHandle>;
```

打开系统资产内容（`files.family_id IS NULL`；系统库生成/评价使用）。

#### Parameters

##### fileId

`string`

文件 ID。

#### Returns

`Promise`\<[`FileContentHandle`](../interfaces/FileContentHandle.md)\>

文件行 + 内容流 + 弱 ETag。

#### Throws

文件不存在/非系统资产/物理对象缺失时 404。

***

### reconcileReferences()

```ts
reconcileReferences(executor: SqlExecutor, olderThanMs?: number): Promise<ReconcileUnreferencedFilesResult>;
```

对账修复：软删超过宽限期仍无引用的 committed 文件（历史脏数据兜底）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

##### olderThanMs?

`number`

宽限期（毫秒）；默认 24h。

#### Returns

`Promise`\<[`ReconcileUnreferencedFilesResult`](../interfaces/ReconcileUnreferencedFilesResult.md)\>

软删文件数与被非终态 Run 资产保护而保留的文件数。

#### Remarks

非终态 Run 的媒体资产（`files.meta.runId` 或检查点五视图）即使暂未登记
`file_refs` 也不软删，见 reconcileUnreferencedFiles。

***

### refCount()

```ts
refCount(executor: SqlExecutor, fileId: string): Promise<number>;
```

读取文件引用数（GC/诊断用）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/连接执行器。

##### fileId

`string`

文件 ID。

#### Returns

`Promise`\<`number`\>

引用行数。

***

### releaseRef()

```ts
releaseRef(
   tx: SqlExecutor, 
   fileId: string, 
   ownerType: FileOwnerType, 
   ownerId: string
): Promise<boolean>;
```

在调用方事务内解除文件引用；**若已无任何引用，立即软删文件**。

#### Parameters

##### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

调用方事务。

##### fileId

`string`

文件 ID。

##### ownerType

[`FileOwnerType`](../type-aliases/FileOwnerType.md)

引用方类型。

##### ownerId

`string`

引用方 ID。

#### Returns

`Promise`\<`boolean`\>

是否因无剩余引用而软删（内容路由随即 404；物理字节由 GC 宽限回收）。
