# Interface: ClayRenderJobDerivatives

媒体派生端口（生产=MediaDerivativeService；测试=假实现）。

## Methods

### findByDerivativeKey()

```ts
findByDerivativeKey(
   executor: SqlExecutor, 
   familyId: string | null, 
   derivativeKey: string
): Promise<readonly FileRow[]>;
```

按派生键查既有资产（同归属）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

##### familyId

`string` \| `null`

##### derivativeKey

`string`

#### Returns

`Promise`\<readonly [`FileRow`](../../../../interfaces/FileRow.md)[]\>

***

### persist()

```ts
persist(
   tx: SqlExecutor, 
   staged: {
  height: number;
  sha256Hex: string;
  sizeBytes: number;
  storageKey: string;
  width: number;
}, 
   input: {
  familyId: string | null;
  kind: "model_thumb" | "model_preview";
  meta: Readonly<Record<string, unknown>>;
  mime: string;
  source: string;
}
): Promise<FileRow>;
```

事务内建行（同内容复用既有行）。

#### Parameters

##### tx

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

##### staged

###### height

`number`

###### sha256Hex

`string`

###### sizeBytes

`number`

###### storageKey

`string`

###### width

`number`

##### input

###### familyId

`string` \| `null`

###### kind

`"model_thumb"` \| `"model_preview"`

###### meta

`Readonly`\<`Record`\<`string`, `unknown`\>\>

###### mime

`string`

###### source

`string`

#### Returns

`Promise`\<[`FileRow`](../../../../interfaces/FileRow.md)\>

***

### stage()

```ts
stage(buffer: Buffer, dimensions: {
  height: number;
  width: number;
}): Promise<{
  height: number;
  sha256Hex: string;
  sizeBytes: number;
  storageKey: string;
  width: number;
}>;
```

事务外落盘（内容寻址）。

#### Parameters

##### buffer

`Buffer`

##### dimensions

###### height

`number`

###### width

`number`

#### Returns

`Promise`\<\{
  `height`: `number`;
  `sha256Hex`: `string`;
  `sizeBytes`: `number`;
  `storageKey`: `string`;
  `width`: `number`;
\}\>
