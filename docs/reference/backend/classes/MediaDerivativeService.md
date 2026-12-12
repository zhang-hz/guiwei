# Class: MediaDerivativeService

媒体派生资产服务。

## Constructors

### Constructor

```ts
new MediaDerivativeService(store: MediaStore): MediaDerivativeService;
```

#### Parameters

##### store

[`MediaStore`](../interfaces/MediaStore.md)

存储端口（内容寻址写入）。

#### Returns

`MediaDerivativeService`

## Methods

### findByDerivativeKey()

```ts
findByDerivativeKey(
   executor: SqlExecutor, 
   familyId: string | null, 
   derivativeKey: string
): Promise<readonly FileRow[]>;
```

按派生键查找已生成资产（同归属）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/池执行器。

##### familyId

`string` \| `null`

归属家庭；null 表示系统资产。

##### derivativeKey

`string`

派生键（sha256 十六进制）。

#### Returns

`Promise`\<readonly [`FileRow`](../interfaces/FileRow.md)[]\>

命中文件行（可能为空数组）。

***

### persist()

```ts
persist(
   tx: SqlExecutor, 
   staged: StagedDerivative, 
   input: PersistDerivativeInput
): Promise<FileRow>;
```

事务内写入文件行（同内容/同归属复用既有行）。

#### Parameters

##### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

调用方事务。

##### staged

[`StagedDerivative`](../interfaces/StagedDerivative.md)

stage 结果。

##### input

[`PersistDerivativeInput`](../interfaces/PersistDerivativeInput.md)

归属、用途与元数据。

#### Returns

`Promise`\<[`FileRow`](../interfaces/FileRow.md)\>

文件行（新建或既有）。

#### Throws

[MediaError](MediaError.md) 跨归属相同内容 409 `CONFLICT`（不含 fileId）。

***

### stage()

```ts
stage(buffer: Buffer, dimensions: {
  height: number;
  width: number;
}): Promise<StagedDerivative>;
```

事务外落盘一张派生图片。

#### Parameters

##### buffer

`Buffer`

编码后的图片字节（WebP）。

##### dimensions

输出尺寸。

###### height

`number`

###### width

`number`

#### Returns

`Promise`\<[`StagedDerivative`](../interfaces/StagedDerivative.md)\>

内容寻址归档结果。
