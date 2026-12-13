# Interface: MediaModelAssetPort

模型库资产端口实现接口（结构化）。

## Methods

### attachRevision()

```ts
attachRevision(executor: SqlExecutor, input: {
  contentDigest: string;
  modelId: string;
  sha256Hexes: readonly string[];
}): Promise<void>;
```

在调用方事务内登记 revision 资产引用（幂等）。

#### Parameters

##### executor

[`SqlExecutor`](SqlExecutor.md)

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
registerStaging(executor: SqlExecutor, input: {
  mime: string;
  sha256Hex: string;
  sizeBytes: number;
  storageKey: string;
}): Promise<void>;
```

在调用方事务内登记暂存文件行与暂存引用（幂等）。

#### Parameters

##### executor

[`SqlExecutor`](SqlExecutor.md)

##### input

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

***

### releaseStaging()

```ts
releaseStaging(executor: SqlExecutor, sha256Hexes: readonly string[]): Promise<void>;
```

在调用方事务内清理由摘要派生 owner 的暂存引用。

#### Parameters

##### executor

[`SqlExecutor`](SqlExecutor.md)

##### sha256Hexes

readonly `string`[]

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

事务外把导入暂存字节写入内容寻址存储；摘要不一致抛 422。

#### Parameters

##### bytes

`Buffer`

##### expectedSha256Hex

`string`

#### Returns

`Promise`\<\{
  `sha256Hex`: `string`;
  `sizeBytes`: `number`;
  `storageKey`: `string`;
\}\>

***

### stat()

```ts
stat(
   executor: SqlExecutor, 
   sha256Hex: string, 
   familyId: string | null
): Promise<ModelAssetStat | null>;
```

按摘要读取已提交文件元数据（按归属家庭过滤）；缺失返回 null。

#### Parameters

##### executor

[`SqlExecutor`](SqlExecutor.md)

##### sha256Hex

`string`

##### familyId

`string` \| `null`

#### Returns

`Promise`\<[`ModelAssetStat`](ModelAssetStat.md) \| `null`\>

***

### statAny()

```ts
statAny(executor: SqlExecutor, sha256Hex: string): Promise<ModelAssetStat | null>;
```

按摘要读取已提交文件元数据（不区分归属家庭；发行物导出/导入校验使用）。

#### Parameters

##### executor

[`SqlExecutor`](SqlExecutor.md)

##### sha256Hex

`string`

#### Returns

`Promise`\<[`ModelAssetStat`](ModelAssetStat.md) \| `null`\>
