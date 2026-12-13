# Interface: ImageCodec

图片处理端口；测试可替换为确定性假实现。

## Methods

### derive()

```ts
derive(buffer: Buffer, declaredMime: string): Promise<readonly DerivedImage[]>;
```

生成展示图与缩略图（自动 EXIF 方向、去元数据、不放大、固定 quality）。

#### Parameters

##### buffer

`Buffer`

完整源图片字节。

##### declaredMime

`string`

声明 MIME。

#### Returns

`Promise`\<readonly [`DerivedImage`](DerivedImage.md)[]\>

两个变体。

#### Throws

import('./errors.js').MediaError 解码失败时抛出。

***

### probe()

```ts
probe(buffer: Buffer, declaredMime: string): Promise<ImageProbe>;
```

读取图片元数据并校验可解码/尺寸上限。

#### Parameters

##### buffer

`Buffer`

完整图片字节。

##### declaredMime

`string`

声明 MIME（先做魔数一致性校验）。

#### Returns

`Promise`\<[`ImageProbe`](ImageProbe.md)\>

图片元数据。

#### Throws

import('./errors.js').MediaError 格式不支持/损坏/超尺寸/像素超限。
