# Interface: ClayEvaluationImageLoader

评价图片加载器端口（生产接 media 服务；测试注入 fake）。

## Methods

### loadImage()

```ts
loadImage(input: {
  fileId: string;
  index?: number;
  kind: "hero" | "reference" | "technical";
  view: "hero" | "front" | "right" | "back" | "left" | "reference";
}): Promise<ClayEvaluationLoadedImage | null>;
```

读取一张渲染产物/参考照片并转 base64。

#### Parameters

##### input

fileId、视图与用途。

###### fileId

`string`

###### index?

`number`

###### kind

`"hero"` \| `"reference"` \| `"technical"`

###### view

`"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"` \| `"reference"`

#### Returns

`Promise`\<[`ClayEvaluationLoadedImage`](ClayEvaluationLoadedImage.md) \| `null`\>

图片数据；不可读/非法/超限返回 null（由评价降级为 unavailable）。
