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

事务、存储与可选 CDN 基址。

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

生成对外内容访问地址。

#### Parameters

##### fileId

`string`

文件 ID（UUID）。

#### Returns

`string`

配置 CDN 基址时为公开能力 URL
`https://cdn.example/api/v1/cdn/media/<id>/content`；未配置时为同源私有路径
`/api/v1/media/<id>/content`。

#### Remarks

公开能力 URL 不携带 Cookie 要求；导出归档等私有下载必须使用 [privateFileUrl](#privatefileurl)。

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

### openPublicContent()

```ts
openPublicContent(fileId: string): Promise<FileContentHandle>;
```

打开公开媒体能力 URL 的文件内容（无会话；URL 本身即读取权限）。

#### Parameters

##### fileId

`string`

文件 ID（UUID；不可枚举）。

#### Returns

`Promise`\<[`FileContentHandle`](../interfaces/FileContentHandle.md)\>

文件行 + 内容流 + 弱 ETag。

#### Throws

文件不存在/未提交/已删除/类型不在公开图片白名单/物理对象缺失时 404。

#### Remarks

使用系统事务读取 `files` 行，不复用家庭作用域；导出归档等敏感 kind 显式拒绝。

***

### openPublicModelAsset()

```ts
openPublicModelAsset(sha256Hex: string): Promise<FileContentHandle>;
```

打开公开模型资产能力 URL 的内容（按 64 位 sha256 内容摘要；无会话）。

#### Parameters

##### sha256Hex

`string`

内容 sha256（64 位小写十六进制；URL 中不带 `sha256:` 前缀）。

#### Returns

`Promise`\<[`FileContentHandle`](../interfaces/FileContentHandle.md)\>

文件行 + 内容流 + 弱 ETag。

#### Throws

摘要非法/文件不存在/未提交/为导出归档或导入暂存/物理对象缺失时 404。

#### Remarks

系统事务不按家庭过滤：系统模型与家庭模型资产都可由内容摘要解析；能力 URL 的
不可猜测性来自 sha256，而不是家庭会话；导出归档等敏感下载显式拒绝。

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

### privateFileUrl()

```ts
privateFileUrl(fileId: string): string;
```

生成同源私有内容访问地址（始终要求鉴权）。

#### Parameters

##### fileId

`string`

文件 ID（UUID）。

#### Returns

`string`

`/api/v1/media/<id>/content`。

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
