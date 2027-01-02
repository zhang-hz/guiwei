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

### normalizeUpload()

```ts
normalizeUpload(
   buffer: Buffer, 
   declaredMime: string, 
   options?: NormalizeUploadImageOptions
): Promise<NormalizedUploadImage>;
```

把新上传用户图片规范化为 WebP（质量 82、长边 ≤2560、不裁切、去元数据/按 EXIF 方向纠正）。

#### Parameters

##### buffer

`Buffer`

完整源图片字节。

##### declaredMime

`string`

声明 MIME（先做魔数/解码校验）。

##### options?

[`NormalizeUploadImageOptions`](NormalizeUploadImageOptions.md)

可选编码 effort（冲突退避用）。

#### Returns

`Promise`\<[`NormalizedUploadImage`](NormalizedUploadImage.md)\>

最终内容、摘要与尺寸；源已是合规 WebP 时 `converted=false` 且字节原样返回。

#### Throws

import('./errors.js').MediaError 格式不支持/损坏/超尺寸/像素超限。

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
