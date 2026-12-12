# Class: ThumbnailService

缩略图服务。

## Constructors

### Constructor

```ts
new ThumbnailService(options: ThumbnailServiceOptions): ThumbnailService;
```

#### Parameters

##### options

[`ThumbnailServiceOptions`](../interfaces/ThumbnailServiceOptions.md)

存储与编解码端口。

#### Returns

`ThumbnailService`

## Methods

### process()

```ts
process(
   sourceFileId: string, 
   port: ThumbnailWritePort, 
   progress?: (stage: string) => Promise<void>
): Promise<ThumbnailResult>;
```

为源文件生成派生资产（幂等）。

#### Parameters

##### sourceFileId

`string`

源文件 ID（`item_photo`/`avatar`/`cabinet_photo`/`room_cover`/`reference_source`）。

##### port

[`ThumbnailWritePort`](../interfaces/ThumbnailWritePort.md)

家庭作用域写入端口。

##### progress?

(`stage`: `string`) => `Promise`\<`void`\>

可选进度回调（阶段名）。

#### Returns

`Promise`\<[`ThumbnailResult`](../interfaces/ThumbnailResult.md)\>

派生结果。

#### Throws

[MediaError](MediaError.md) 源文件不存在/非图片/解码失败等（由 Worker 按任务语义结算）。
