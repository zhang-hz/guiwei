# Interface: ModelAssetPort

媒体资产端口（媒体域实现）：按内容摘要读取文件元数据并登记 revision 引用。

约束：资产字节不可回滚；事务内只登记引用与清单；缺失资产 fail-closed。

## Methods

### attachRevision()

```ts
attachRevision(executor: ModelLibrarySqlExecutor, input: {
  contentDigest: string;
  modelId: string;
  sha256Hexes: readonly string[];
}): Promise<void>;
```

在调用方事务内登记 revision 资产引用。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

##### input

###### contentDigest

`string`

###### modelId

`string`

###### sha256Hexes

readonly `string`[]

#### Returns

`Promise`\<`void`\>

***

### registerStaging()

```ts
registerStaging(executor: ModelLibrarySqlExecutor, input: {
  mime: string;
  sha256Hex: string;
  sizeBytes: number;
  storageKey: string;
}): Promise<void>;
```

在调用方事务内登记导入暂存文件行与暂存引用（幂等）。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

调用方事务执行器。

##### input

暂存资产的存储键/摘要/大小/媒体类型。

###### mime

`string`

###### sha256Hex

`string`

###### sizeBytes

`number`

###### storageKey

`string`

#### Returns

`Promise`\<`void`\>

#### Throws

同摘要内容大小不一致时 `MODEL_ASSET_INVALID`。

***

### releaseStaging()

```ts
releaseStaging(executor: ModelLibrarySqlExecutor, sha256Hexes: readonly string[]): Promise<void>;
```

在调用方事务内清理由导入流程登记的暂存引用（apply 成功后调用；文件行由媒体 GC 回收）。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

调用方事务执行器。

##### sha256Hexes

readonly `string`[]

摘要集合。

#### Returns

`Promise`\<`void`\>

***

### stage()

```ts
stage(bytes: Buffer, expectedSha256Hex: string): Promise<{
  sha256Hex: string;
  sizeBytes: number;
  storageKey: string;
}>;
```

事务外把导入暂存字节写入内容寻址存储（导入资产预暂存；事务内禁止字节流 IO）。

#### Parameters

##### bytes

`Buffer`

资产字节。

##### expectedSha256Hex

`string`

期望摘要（来自发行物/上传路径）；不一致时抛 `MODEL_ASSET_INVALID`。

#### Returns

`Promise`\<\{
  `sha256Hex`: `string`;
  `sizeBytes`: `number`;
  `storageKey`: `string`;
\}\>

内容寻址存储键、摘要与大小。

#### Throws

摘要不一致或存储不可用时抛 import('./errors.js').ModelLibraryError。

***

### stat()

```ts
stat(
   executor: ModelLibrarySqlExecutor, 
   sha256Hex: string, 
   familyId: string | null
): Promise<ModelAssetStat | null>;
```

按摘要读取已提交文件元数据；缺失返回 null。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

##### sha256Hex

`string`

##### familyId

`string` \| `null`

#### Returns

`Promise`\<[`ModelAssetStat`](ModelAssetStat.md) \| `null`\>

***

### statAny()

```ts
statAny(executor: ModelLibrarySqlExecutor, sha256Hex: string): Promise<ModelAssetStat | null>;
```

按摘要读取已提交文件元数据，不区分归属家庭（发行物导出/校验跨环境内容身份）。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

调用方事务执行器。

##### sha256Hex

`string`

64 位小写十六进制摘要。

#### Returns

`Promise`\<[`ModelAssetStat`](ModelAssetStat.md) \| `null`\>

元数据；缺失返回 null。
